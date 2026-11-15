/**
 * The scene's audio graph: audioGraph()'s input, with sfx(role, start) and a
 * narration's voice clip as node kinds. Parameters take numbers or the
 * animation objects props take; structure, recipes and times are checked by
 * @omni/audio, and its problems come back at their JSON paths.
 */
import { NODE_KINDS, SOUND_ROLES, type SoundRole, sfx } from '@omni/audio';
import { didYouMean, type Json, type JsonObject, type TimeRef } from '@omni/core';
import { at, checkKeys, type Issues, isObject, show } from './issues.ts';
import type { NarrationKit } from './kit.ts';
import { convertProp, convertTime, type PropContext } from './props.ts';

/** Fields that hold times rather than parameters, by node kind. */
const TIME_FIELDS = new Set(['start', 'at']);
const PARAM_FIELDS = new Set(['gain', 'pan', 'mix', 'time', 'feedback', 'cutoff', 'frequency']);

export type AudioResult = {
  graph: JsonObject;
  /** JSON path of each audio node, by id. */
  paths: Map<string, string>;
};

type Narrations = {
  get(name: string, path: string): unknown;
  start(name: string): number;
};

/** Convert audio-node fields: times through convertTime, animation objects through convertProp, the rest as is. */
function convertFields(
  ctx: PropContext,
  node: Record<string, unknown>,
  path: string,
): Record<string, unknown> | undefined {
  const out: Record<string, unknown> = {};
  let ok = true;
  for (const [key, value] of Object.entries(node)) {
    const p = at(path, key);
    if (TIME_FIELDS.has(key) && value !== undefined) {
      const time = convertTime(ctx, value, p);
      if (time === undefined) ok = false;
      else out[key] = time;
    } else if (PARAM_FIELDS.has(key) && isObject(value) && typeof value.kind === 'string') {
      const prop = convertProp(ctx, null, value, p);
      if (prop === undefined) ok = false;
      else out[key] = prop;
    } else out[key] = value;
  }
  return ok ? out : undefined;
}

export function convertAudio(
  ctx: PropContext,
  value: unknown,
  path: string,
  narrations: Narrations,
  kit: NarrationKit | undefined,
): AudioResult | undefined {
  const issues: Issues = ctx.issues;
  if (!isObject(value)) {
    issues.add('OMNI_SCENE_BAD_FIELD', `audio must be { "nodes": [...], "output": "id" }, got ${show(value)}.`, path);
    return undefined;
  }
  checkKeys(issues, value, ['nodes', 'output', 'master'], path, 'audio');
  const list: [unknown, string][] = Array.isArray(value.nodes)
    ? value.nodes.map((n, i) => [n, at(at(path, 'nodes'), i)])
    : isObject(value.nodes)
      ? Object.entries(value.nodes).map(([k, n]) => [n, at(at(path, 'nodes'), k)])
      : [];
  if (!Array.isArray(value.nodes) && !isObject(value.nodes)) {
    issues.add('OMNI_SCENE_BAD_FIELD', 'audio.nodes must be a list of nodes.', at(path, 'nodes'));
  }
  if (typeof value.output !== 'string') {
    issues.add(
      'OMNI_SCENE_MISSING_FIELD',
      'audio needs "output": the id of the node that feeds the master.',
      at(path, 'output'),
    );
  }
  const nodes: Record<string, Json> = {};
  const paths = new Map<string, string>();
  const kinds = [...NODE_KINDS, 'sfx', 'narration'];
  let ok = true;
  for (const [raw, p] of list) {
    if (!isObject(raw) || typeof raw.id !== 'string' || typeof raw.kind !== 'string') {
      issues.add('OMNI_SCENE_BAD_AUDIO', 'An audio node needs "kind" and "id".', p);
      ok = false;
      continue;
    }
    if (paths.has(raw.id)) {
      issues.add('OMNI_SCENE_BAD_AUDIO', `Two audio nodes have id "${raw.id}".`, at(p, 'id'));
      ok = false;
      continue;
    }
    paths.set(raw.id, p);
    if (!kinds.includes(raw.kind)) {
      issues.add(
        'OMNI_SCENE_BAD_AUDIO',
        `Unknown audio node kind "${raw.kind}".${didYouMean(raw.kind, kinds)}`,
        at(p, 'kind'),
        {
          details: { kinds },
        },
      );
      ok = false;
      continue;
    }
    const fields = convertFields(ctx, raw, p);
    if (fields === undefined) {
      ok = false;
      continue;
    }
    if (raw.kind === 'sfx') {
      checkKeys(issues, raw, ['kind', 'id', 'role', 'start', 'gain', 'pitch', 'seed', 'pan', 'meta'], p, 'An sfx node');
      if (!(SOUND_ROLES as readonly string[]).includes(raw.role as string)) {
        issues.add(
          'OMNI_SCENE_BAD_AUDIO',
          `Unknown sound role ${show(raw.role)}.${didYouMean(String(raw.role), SOUND_ROLES)}`,
          at(p, 'role'),
          {
            details: { roles: [...SOUND_ROLES] },
          },
        );
        ok = false;
        continue;
      }
      const { kind: _k, role: _r, start, id, ...options } = fields;
      try {
        nodes[raw.id] = sfx(raw.role as SoundRole, start as TimeRef | undefined, {
          id: id as string,
          ...(options as object),
        }) as unknown as Json;
      } catch (error) {
        issues.foreign(error, p);
        ok = false;
      }
      continue;
    }
    if (raw.kind === 'narration') {
      checkKeys(
        issues,
        raw,
        ['kind', 'id', 'narration', 'asset', 'start', 'gain', 'pan', 'fadeIn', 'fadeOut'],
        p,
        'A narration node',
      );
      if (kit === undefined) {
        issues.add(
          'OMNI_SCENE_NARRATION',
          'Narration audio needs @omni/scene/speech; import it (omni scene check does).',
          p,
        );
        ok = false;
        continue;
      }
      if (typeof raw.narration !== 'string' || typeof raw.asset !== 'string') {
        issues.add(
          'OMNI_SCENE_MISSING_FIELD',
          'A narration node needs "narration" (a name under narrations) and "asset".',
          p,
        );
        ok = false;
        continue;
      }
      const data = narrations.get(raw.narration, at(p, 'narration'));
      if (data === undefined) {
        ok = false;
        continue;
      }
      const { kind: _k, narration: _n, ...options } = fields;
      try {
        nodes[raw.id] = kit.voiceClip(data, {
          ...(options as { id: string; asset: string }),
          start: (options.start as TimeRef | undefined) ?? narrations.start(raw.narration),
        }) as Json;
      } catch (error) {
        issues.foreign(error, p);
        ok = false;
      }
      continue;
    }
    nodes[raw.id] = fields as Json;
  }
  if (!ok) return undefined;
  return {
    graph: {
      version: 1,
      nodes,
      output: value.output as string,
      ...(value.master === undefined ? {} : { master: value.master as Json }),
    },
    paths,
  };
}
