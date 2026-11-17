/**
 * JSON scene to IR. The scene is converted with the TS builders (node(),
 * stagger(), sequence(), nest(), tween(), ...), so it compiles to exactly the
 * IR the same TS would; then core validates the result. Every problem is
 * collected, never stopping at the first, and reported at its JSON path with
 * an OMNI_SCENE_* code and a fix hint. Problems core finds in IR terms
 * (nodes.<id>.props.x) are mapped back to JSON paths (children[2].x).
 */

import { validateGraph } from '@omni/audio';
import {
  type Anchor,
  type AnchorRef,
  type AssetRef,
  type Composition,
  type CompositionInput,
  composition,
  defaultRegistry,
  type JsonObject,
  type NodeTypeRegistry,
  OmniError,
  validateComposition,
} from '@omni/core';
import { checkInlineTheme, getTheme } from '@omni/themes';
import { convertAudio } from './audio.ts';
import { at, checkKeys, didYouMean, Issues, isObject, show } from './issues.ts';
import { type BuilderContext, getNarrationKit } from './kit.ts';
import { convertNodeTree, type TreeState } from './nodes.ts';
import type { PropContext } from './props.ts';
import { pruneIssues } from './prune.ts';

export type CompileOptions = {
  /** Node types and expression languages. Default: core's default registry. */
  registry?: NodeTypeRegistry;
  /** Narration data by name, for scenes with "narrations" (loadScene in @omni/scene/node reads the files). */
  narrations?: Readonly<Record<string, unknown>>;
};

export type CompileSuccess = {
  ok: true;
  ir: Composition;
  /** Nodes and anchors in the compiled composition. */
  nodes: number;
  anchors: number;
  errors: [];
};

export type CompileFailure = { ok: false; errors: OmniError[] };

export type CompileResult = CompileSuccess | CompileFailure;

const TOP_KEYS = [
  '$schema',
  'id',
  'width',
  'height',
  'fps',
  'duration',
  'durationFrames',
  'seed',
  'theme',
  'anchors',
  'assets',
  'audio',
  'narrations',
  'root',
  'children',
];
const ANCHOR_KEYS = ['kind', 'ref', 'time', 'end', 'scope', 'id'];
const ANCHOR_KINDS = ['word', 'beat', 'marker', 'event'];
const ASSET_KEYS = ['kind', 'src', 'width', 'height', 'duration', 'sha256'];

const positiveInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v > 0;
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

type Converted = {
  input: CompositionInput;
  /** JSON path of every IR node id, after composition() names them. */
  paths: (ir: Composition) => Map<string, string>;
  audioPaths: Map<string, string>;
  narrationAnchors: Map<string, string>;
  /** False when a problem was found; the input then holds what converted, with placeholders. */
  ok: boolean;
  /** Ids of nodes and anchors left out because they had problems. */
  dropped: ReadonlySet<string>;
};

type Shared = {
  issues: Issues;
  registry: NodeTypeRegistry;
  options: CompileOptions;
  exprAnchors: { id: string; path: string }[];
  exprNodes: { id: string; path: string }[];
};

/** Convert a scene (or a nested scene at `path`) to composition() input, recording problems. */
export function convertScene(shared: Shared, raw: unknown, path: string): Converted | undefined {
  const { issues } = shared;
  if (!isObject(raw)) {
    issues.add('OMNI_SCENE_BAD_FIELD', `A scene must be an object, got ${show(raw)}.`, path);
    return undefined;
  }
  checkKeys(issues, raw, TOP_KEYS, path, 'A scene');
  let ok = true;
  const bad = (
    key: string,
    message: string,
    code: 'OMNI_SCENE_BAD_FIELD' | 'OMNI_SCENE_MISSING_FIELD' = 'OMNI_SCENE_BAD_FIELD',
  ) => {
    issues.add(code, message, at(path, key));
    ok = false;
  };
  if (raw.id === undefined) bad('id', 'A scene needs "id", a name such as "intro".', 'OMNI_SCENE_MISSING_FIELD');
  else if (typeof raw.id !== 'string' || raw.id === '') bad('id', `id must be non-empty text, got ${show(raw.id)}.`);
  for (const key of ['width', 'height'] as const) {
    if (raw[key] === undefined)
      bad(key, `A scene needs "${key}" in pixels, for example 1920.`, 'OMNI_SCENE_MISSING_FIELD');
    else if (!positiveInt(raw[key]))
      bad(key, `${key} must be a whole number of pixels above 0, got ${show(raw[key])}.`);
  }
  const fps = raw.fps;
  if (fps === undefined) bad('fps', 'A scene needs "fps", for example 30.', 'OMNI_SCENE_MISSING_FIELD');
  else if (!positiveInt(fps) && !(isObject(fps) && positiveInt(fps.num) && positiveInt(fps.den))) {
    bad('fps', `fps must be a whole number such as 30, or { "num": 30000, "den": 1001 }, got ${show(fps)}.`);
  }
  if (raw.duration === undefined && raw.durationFrames === undefined) {
    bad('duration', 'A scene needs "duration" in seconds (or "durationFrames").', 'OMNI_SCENE_MISSING_FIELD');
  } else if (raw.duration !== undefined && raw.durationFrames !== undefined) {
    bad('durationFrames', 'Give "duration" or "durationFrames", not both.');
  } else if (raw.duration !== undefined && (!finite(raw.duration) || raw.duration <= 0)) {
    bad('duration', `duration must be seconds above 0, got ${show(raw.duration)}.`);
  } else if (raw.durationFrames !== undefined && !positiveInt(raw.durationFrames)) {
    bad('durationFrames', `durationFrames must be a whole number above 0, got ${show(raw.durationFrames)}.`);
  }
  if (
    raw.seed !== undefined &&
    !(Number.isInteger(raw.seed) && (raw.seed as number) >= 0 && (raw.seed as number) <= 0xffffffff)
  ) {
    bad('seed', `seed must be a whole number from 0 to 4294967295, got ${show(raw.seed)}.`);
  }
  if (raw.theme !== undefined && !(isObject(raw.theme) && typeof raw.theme.id === 'string')) {
    bad('theme', `theme must be { "id": "name" } or { "id": "name", "tokens": { ... } }, got ${show(raw.theme)}.`);
  } else if (isObject(raw.theme) && typeof raw.theme.id === 'string') {
    const themePath = at(path, 'theme');
    if (raw.theme.tokens !== undefined) {
      // An inline theme: checked as a theme definition, and used instead of the registry lookup.
      const tokensPath = at(themePath, 'tokens');
      if (!isObject(raw.theme.tokens)) {
        bad('theme', `theme.tokens must be a theme definition object, got ${show(raw.theme.tokens)}.`);
      } else {
        const checked = checkInlineTheme(raw.theme.id, raw.theme.tokens);
        if (!checked.ok) {
          for (const issue of checked.issues) {
            const inner = (issue.path ?? 'theme').replace(/^theme(\.tokens)?/, '');
            issues.foreign(issue, `${tokensPath}${inner}`);
          }
          ok = false;
        }
      }
    } else {
      try {
        getTheme(raw.theme.id);
      } catch (error) {
        issues.foreign(error, at(themePath, 'id'));
        ok = false;
      }
    }
  }
  if (raw.$schema !== undefined && typeof raw.$schema !== 'string') bad('$schema', '$schema must be a URL.');

  // Narrations first: their anchors and cues can be used by any node.
  const kit = getNarrationKit();
  const narrationData = new Map<string, { data: unknown; start: number; prefix: string }>();
  const anchors: Record<string, Anchor> = {};
  const narrationAnchors = new Map<string, string>();
  const droppedAnchors = new Set<string>();
  if (raw.narrations !== undefined) {
    if (!isObject(raw.narrations)) bad('narrations', 'narrations must map names to { "src": "vo.json" }.');
    else {
      for (const [name, spec] of Object.entries(raw.narrations)) {
        const p = at(at(path, 'narrations'), name);
        if (!isObject(spec) || typeof spec.src !== 'string') {
          issues.add('OMNI_SCENE_BAD_FIELD', 'A narration is { "src": "vo.json", "start": 0, "prefix": "" }.', p);
          ok = false;
          continue;
        }
        checkKeys(issues, spec, ['src', 'start', 'prefix'], p, 'A narration');
        const start = spec.start ?? 0;
        const prefix = spec.prefix ?? '';
        if (!finite(start) || typeof prefix !== 'string') {
          issues.add('OMNI_SCENE_BAD_FIELD', 'start must be seconds and prefix text.', p);
          ok = false;
          continue;
        }
        if (kit === undefined) {
          issues.add(
            'OMNI_SCENE_NARRATION',
            'Narrations need @omni/scene/speech; import it (omni scene check does).',
            p,
          );
          ok = false;
          continue;
        }
        const given = shared.options.narrations?.[name];
        if (given === undefined) {
          issues.add('OMNI_SCENE_NARRATION', `Narration "${name}" (${spec.src}) is not loaded.`, at(p, 'src'), {
            hint: 'Compile with loadScene() from @omni/scene/node, or omni scene check, which read narration files; or pass options.narrations.',
          });
          ok = false;
          continue;
        }
        try {
          const data = kit.check(given);
          narrationData.set(name, { data, start, prefix });
          for (const [id, anchor] of Object.entries(kit.anchors(data, { start, prefix }))) {
            if (id in anchors) {
              issues.add(
                'OMNI_SCENE_NARRATION',
                `Anchor "${id}" comes from two narrations; give one a prefix.`,
                at(p, 'prefix'),
              );
              ok = false;
            }
            anchors[id] = anchor;
            narrationAnchors.set(id, p);
          }
        } catch (error) {
          issues.foreign(error, at(p, 'src'));
          ok = false;
        }
      }
    }
  }
  const narrationFor = (
    name: string | undefined,
    p: string,
  ): { data: unknown; prefix: string; start: number } | undefined => {
    if (name === undefined) {
      if (narrationData.size === 1) return [...narrationData.values()][0];
      issues.add(
        'OMNI_SCENE_NARRATION',
        narrationData.size === 0
          ? 'A cue needs a narration, and the scene declares none under "narrations".'
          : 'Name the narration: { "cue": "...", "narration": "name" }.',
        p,
      );
      return undefined;
    }
    const found = narrationData.get(name);
    if (found === undefined) {
      issues.add(
        'OMNI_SCENE_NARRATION',
        `No narration "${name}" is loaded.${didYouMean(name, narrationData.keys())}`,
        p,
      );
    }
    return found;
  };

  if (raw.anchors !== undefined) {
    if (!isObject(raw.anchors))
      bad('anchors', 'anchors must map ids to { "kind": "marker", "ref": "...", "time": 1 }.');
    else {
      for (const [id, a] of Object.entries(raw.anchors)) {
        const p = at(at(path, 'anchors'), id);
        if (!isObject(a)) {
          issues.add(
            'OMNI_SCENE_BAD_FIELD',
            `An anchor is { "kind": "marker", "ref": "...", "time": 1 }, got ${show(a)}.`,
            p,
          );
          ok = false;
          droppedAnchors.add(id);
          continue;
        }
        checkKeys(issues, a, ANCHOR_KEYS, p, 'An anchor');
        const problems: string[] = [];
        if (!ANCHOR_KINDS.includes(a.kind as string)) problems.push(`kind must be one of ${ANCHOR_KINDS.join(', ')}`);
        if (typeof a.ref !== 'string') problems.push('ref must be text');
        if (a.time !== undefined && !finite(a.time)) problems.push('time must be seconds');
        if (a.end !== undefined && !finite(a.end)) problems.push('end must be seconds');
        if (a.scope !== undefined && typeof a.scope !== 'string') problems.push('scope must be a node id');
        if (a.id !== undefined && a.id !== id) problems.push(`id must equal the key "${id}" or be left out`);
        if (id in anchors)
          problems.push(narrationAnchors.has(id) ? 'a narration already declares this id' : 'it is declared twice');
        if (problems.length > 0) {
          issues.add('OMNI_SCENE_BAD_FIELD', `Anchor "${id}": ${problems.join('; ')}.`, p);
          ok = false;
          droppedAnchors.add(id);
          continue;
        }
        const { id: _id, ...rest } = a;
        anchors[id] = { ...(rest as Omit<Anchor, 'id'>), id };
      }
    }
  }

  const assets: Record<string, AssetRef> = {};
  if (raw.assets !== undefined) {
    if (!isObject(raw.assets)) bad('assets', 'assets must map ids to { "kind": "image", "src": "file.png" }.');
    else {
      for (const [id, a] of Object.entries(raw.assets)) {
        const p = at(at(path, 'assets'), id);
        if (!isObject(a) || typeof a.kind !== 'string' || typeof a.src !== 'string') {
          issues.add('OMNI_SCENE_BAD_FIELD', `An asset is { "kind": "image", "src": "file.png" }, got ${show(a)}.`, p);
          ok = false;
          continue;
        }
        checkKeys(issues, a, ASSET_KEYS, p, 'An asset');
        assets[id] = a as AssetRef;
      }
    }
  }

  const ctx: PropContext = {
    issues,
    anchorIds: new Set([...Object.keys(anchors), ...droppedAnchors]),
    exprAnchors: shared.exprAnchors,
    exprNodes: shared.exprNodes,
    cue: (value, p): AnchorRef | undefined => {
      checkKeys(
        issues,
        value,
        ['cue', 'narration', 'occurrence', 'offset', 'edge'],
        p,
        'A cue time',
        'OMNI_SCENE_BAD_TIME',
      );
      if (typeof value.cue !== 'string' || value.cue.trim() === '') {
        issues.add(
          'OMNI_SCENE_BAD_TIME',
          'cue must be the cue as written in the script without braces, for example "show dot".',
          at(p, 'cue'),
        );
        return undefined;
      }
      if (value.narration !== undefined && typeof value.narration !== 'string') {
        issues.add('OMNI_SCENE_BAD_TIME', 'narration must be a name under "narrations".', at(p, 'narration'));
        return undefined;
      }
      const occurrence = value.occurrence ?? 0;
      if (!Number.isInteger(occurrence) || (occurrence as number) < 0) {
        issues.add('OMNI_SCENE_BAD_TIME', 'occurrence counts repeats of the cue from 0.', at(p, 'occurrence'));
        return undefined;
      }
      if (
        (value.offset !== undefined && !finite(value.offset)) ||
        (value.edge !== undefined && value.edge !== 'start' && value.edge !== 'end')
      ) {
        issues.add('OMNI_SCENE_BAD_TIME', 'offset must be seconds and edge "start" or "end".', p);
        return undefined;
      }
      const n = narrationFor(value.narration as string | undefined, p);
      if (n === undefined || kit === undefined) return undefined;
      const [verb, ...rest] = value.cue.trim().split(/\s+/);
      try {
        const anchor = kit.cueAnchor(n.data, verb as string, rest.length === 0 ? undefined : rest.join(' '), {
          occurrence: occurrence as number,
          prefix: n.prefix,
        });
        return {
          anchor,
          ...(value.offset === undefined ? {} : { offset: value.offset as number }),
          ...(value.edge === undefined ? {} : { edge: value.edge as 'start' | 'end' }),
        };
      } catch (error) {
        issues.foreign(error, at(p, 'cue'));
        return undefined;
      }
    },
  };

  const builderContext: BuilderContext = {
    narration: (name) => {
      const n = narrationFor(name, path);
      if (n === undefined) throw new Error(`no narration ${name}`);
      return n.data;
    },
    narrationPrefix: (name) => narrationData.get(name)?.prefix ?? '',
  };

  const tree: TreeState = {
    ctx,
    registry: shared.registry,
    builderContext,
    convertNested: (nested, p) => {
      const inner = convertScene(shared, nested, p);
      if (inner === undefined) return undefined;
      if (!inner.ok) ok = false;
      try {
        const ir = composition({ ...inner.input, check: false });
        return { ir, paths: inner.paths(ir) };
      } catch (error) {
        issues.foreign(error, p);
        return undefined;
      }
    },
  };
  if (raw.root !== undefined && raw.children !== undefined) bad('children', 'Give "root" or "children", not both.');
  const nodes = convertNodeTree(tree, raw.root, raw.children, path);
  if (!nodes.ok) ok = false;

  let audio: JsonObject | undefined;
  let audioPaths = new Map<string, string>();
  if (raw.audio !== undefined) {
    const converted = convertAudio(
      ctx,
      raw.audio,
      at(path, 'audio'),
      {
        get: (name, p) => narrationFor(name, p)?.data,
        start: (name) => narrationData.get(name)?.start ?? 0,
      },
      kit,
    );
    if (converted === undefined) ok = false;
    else {
      audio = converted.graph;
      audioPaths = converted.paths;
    }
  }
  // Even with problems, build what converted (header placeholders where needed) so core can check the rest.
  const rate =
    positiveInt(fps) || (isObject(fps) && positiveInt(fps.num) && positiveInt(fps.den))
      ? (fps as number | { num: number; den: number })
      : 30;
  const duration =
    finite(raw.duration) && raw.duration > 0
      ? { duration: raw.duration }
      : positiveInt(raw.durationFrames)
        ? { durationFrames: raw.durationFrames }
        : { duration: 1 };
  const input: CompositionInput = {
    id: typeof raw.id === 'string' && raw.id !== '' ? raw.id : 'scene',
    width: positiveInt(raw.width) ? raw.width : 1920,
    height: positiveInt(raw.height) ? raw.height : 1080,
    fps: typeof rate === 'number' ? rate : { num: rate.num, den: rate.den },
    ...duration,
    ...(Number.isInteger(raw.seed) && (raw.seed as number) >= 0 && (raw.seed as number) <= 0xffffffff
      ? { seed: raw.seed as number }
      : {}),
    ...(isObject(raw.theme) && typeof raw.theme.id === 'string'
      ? {
          theme: isObject(raw.theme.tokens)
            ? { id: raw.theme.id, tokens: raw.theme.tokens as JsonObject }
            : { id: raw.theme.id },
        }
      : {}),
    anchors,
    assets,
    ...(audio === undefined ? {} : { audio }),
    ...(nodes.root === undefined ? { children: nodes.children ?? [] } : { root: nodes.root }),
    registry: shared.registry,
  };
  return {
    input,
    paths: nodes.paths,
    audioPaths,
    narrationAnchors,
    ok: ok && issues.count === 0,
    dropped: new Set([...nodes.dropped, ...droppedAnchors]),
  };
}

/** Map an IR path (nodes.<id>.props.x) to a JSON path (children[2].x). */
function mapPath(
  irPath: string | undefined,
  paths: Map<string, string>,
  audioPaths: Map<string, string>,
  ids: string[],
): string {
  if (irPath === undefined || irPath === '$') return '';
  if (irPath.startsWith('nodes.')) {
    const rest = irPath.slice(6);
    for (const id of ids) {
      if (rest === id || rest.startsWith(`${id}.`) || rest.startsWith(`${id}[`)) {
        const base = paths.get(id) ?? '';
        let tail = rest.slice(id.length);
        if (tail.startsWith('.props.')) tail = tail.slice(6);
        if (tail.startsWith('.')) return base === '' ? tail.slice(1) : `${base}${tail}`;
        return `${base}${tail}`;
      }
    }
  }
  if (irPath.startsWith('audio.nodes.')) {
    const rest = irPath.slice(12);
    for (const [id, base] of audioPaths) {
      if (rest === id || rest.startsWith(`${id}.`) || rest.startsWith(`${id}[`))
        return `${base}${rest.slice(id.length)}`;
    }
  }
  return irPath;
}

/** Compile a JSON scene (a parsed object) to a composition, collecting every problem. */
export function compileScene(scene: unknown, options: CompileOptions = {}): CompileResult {
  const issues = new Issues();
  const registry = options.registry ?? defaultRegistry;
  const shared: Shared = { issues, registry, options, exprAnchors: [], exprNodes: [] };
  const converted = convertScene(shared, scene, '');
  if (converted === undefined) return { ok: false, errors: issues.list };
  // Problems that only name a node or anchor left out for its own problem would mislead; skip them.
  const dropped = [...converted.dropped];
  const echoes = (e: OmniError): boolean =>
    !converted.ok && dropped.some((id) => e.message.includes(`"${id}"`) || e.details?.anchor === id);
  let ir: Composition;
  try {
    ir = composition({ ...converted.input, check: false });
  } catch (error) {
    issues.foreign(error, '');
    return { ok: false, errors: issues.list };
  }
  const paths = converted.paths(ir);
  const ids = [...paths.keys()].sort((a, b) => b.length - a.length);
  const where = (p: string | undefined) => mapPath(p, paths, converted.audioPaths, ids);

  // Core stops before the layout pass when props have problems, so leave out what failed and look again.
  const seen = new Set<string>();
  let current: Composition | undefined = ir;
  for (let round = 0; round < 32 && current !== undefined; round++) {
    const found = validateComposition(current, { registry });
    const fresh = found.filter((e) => !seen.has(`${e.code}|${e.path}|${e.message}`));
    if (fresh.length === 0) break;
    for (const error of fresh) {
      seen.add(`${error.code}|${error.path}|${error.message}`);
      if (!echoes(error)) issues.foreign(error, where(error.path));
    }
    current = pruneIssues(current, fresh);
  }
  for (const { id, path } of shared.exprAnchors) {
    if (!(id in ir.anchors)) {
      issues.add(
        'OMNI_SCENE_UNKNOWN_ANCHOR',
        `No anchor "${id}" is declared.${didYouMean(id, Object.keys(ir.anchors))}`,
        path,
      );
    }
  }
  for (const { id, path } of shared.exprNodes) {
    if (!path.includes('.nest') && !(id in ir.nodes)) {
      issues.add('OMNI_SCENE_UNKNOWN_NODE', `No node "${id}".${didYouMean(id, Object.keys(ir.nodes))}`, path);
    }
  }
  if (issues.count === 0 && Object.keys(ir.audio).length > 0) {
    const duration = (ir.durationFrames * ir.fps.den) / ir.fps.num;
    for (const error of validateGraph(ir.audio, { duration, anchors: ir.anchors, seed: ir.seed })) {
      // Clip audio is decoded at render time; here only the asset's declaration is checked.
      if (error.code === 'OMNI_AUDIO_UNKNOWN_ASSET' && /"([^"]+)"/.test(error.message)) {
        const id = /"([^"]+)"/.exec(error.message)?.[1] as string;
        if (id in ir.assets) continue;
      }
      issues.foreign(error, where(error.path));
    }
  }
  if (issues.count > 0) return { ok: false, errors: issues.list };
  return { ok: true, ir, nodes: Object.keys(ir.nodes).length, anchors: Object.keys(ir.anchors).length, errors: [] };
}

/** Compile a scene or throw its first problem, with every problem in details.issues. */
export function sceneComposition(scene: unknown, options: CompileOptions = {}): Composition {
  const result = compileScene(scene, options);
  if (result.ok) return result.ir;
  const first = result.errors[0] as OmniError;
  const more = result.errors.length - 1;
  throw new OmniError(
    first.code,
    more === 0
      ? first.message
      : `${first.message} (and ${more} more problem${more === 1 ? '' : 's'}; see details.issues)`,
    {
      ...(first.path === undefined ? {} : { path: first.path }),
      hint: first.hint,
      details: { ...(first.details ?? {}), issues: result.errors.map((e) => e.toJSON()) },
    },
  );
}
