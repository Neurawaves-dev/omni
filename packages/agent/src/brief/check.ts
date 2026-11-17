/**
 * `omni brief check`: read a brief as plain data and list every layer that is
 * missing, thin (present but too short to steer a model, or still a
 * placeholder) or invalid (wrong type, unknown field, unknown theme). Every
 * finding names its path and says what to write. Nothing throws for a bad
 * brief: the whole list comes back.
 */
import { closest } from '@omni/core';
import { listPresets } from '@omni/render';
import { themeIds } from '@omni/themes';
import { BRIEF_LAYERS, type BriefLayer } from './types.ts';

export type FindingStatus = 'missing' | 'thin' | 'invalid';

export type BriefFinding = {
  layer: BriefLayer | 'brief';
  /** Where in the brief, for example `story.beats`. */
  path: string;
  status: FindingStatus;
  message: string;
  /** What to write. */
  fix: string;
};

export type LayerStatus = 'ok' | FindingStatus;

export type BriefReport = {
  /** True when no layer is missing, thin or invalid. */
  ok: boolean;
  /** The nine layers in order, each with its worst status. */
  layers: { layer: BriefLayer; status: LayerStatus }[];
  findings: BriefFinding[];
};

const ASPECTS = ['16:9', '9:16', '1:1', '4:5'] as const;
const SOUNDS = ['narration', 'music', 'both', 'none'] as const;

const TOP_KEYS = ['$schema', 'title', ...BRIEF_LAYERS];
const FORMAT_KEYS = ['aspect', 'durationSeconds', 'fps', 'platform', 'preset', 'sound', 'language'];
const STORY_KEYS = ['audience', 'structure', 'beats', 'narration', 'callToAction'];
const ART_KEYS = ['mood', 'theme', 'palette', 'typography', 'references'];
const MOTION_KEYS = ['rhythm', 'easing', 'camera', 'transitions', 'bpm'];
const TECH_KEYS = ['constraints', 'packs', 'captions', 'accessibility'];
const QA_KEYS = ['steps', 'checks', 'maxRounds'];

const PLACEHOLDER = /\b(?:todo|tbd|fixme|lorem ipsum)\b|^\s*[<[(].*[>\])]\s*$/i;

type Obj = Record<string, unknown>;

const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);
const wordCount = (text: string): number => text.trim().split(/\s+/).filter(Boolean).length;
const isBlank = (v: unknown): boolean =>
  v === undefined || v === null || (typeof v === 'string' && v.trim() === '') || (Array.isArray(v) && v.length === 0);

class Finder {
  readonly findings: BriefFinding[] = [];

  add(layer: BriefFinding['layer'], path: string, status: FindingStatus, message: string, fix: string): void {
    this.findings.push({ layer, path, status, message, fix });
  }

  /** A required text field with a minimum word count. */
  text(layer: BriefFinding['layer'], obj: Obj, key: string, minWords: number, fix: string, prefix = ''): void {
    const path = `${prefix}${key}`;
    const v = obj[key];
    if (isBlank(v)) this.add(layer, path, 'missing', `${path} is empty.`, fix);
    else if (typeof v !== 'string') this.add(layer, path, 'invalid', `${path} must be text.`, fix);
    else if (PLACEHOLDER.test(v)) this.add(layer, path, 'thin', `${path} is still a placeholder.`, fix);
    else if (wordCount(v) < minWords) {
      const n = wordCount(v);
      this.add(layer, path, 'thin', `${path} has ${n} word${n === 1 ? '' : 's'}; it needs at least ${minWords}.`, fix);
    }
  }

  /** An optional text field: only its type is checked. */
  optionalText(layer: BriefFinding['layer'], obj: Obj, key: string, prefix = ''): void {
    const v = obj[key];
    if (v !== undefined && typeof v !== 'string') {
      this.add(
        layer,
        `${prefix}${key}`,
        'invalid',
        `${prefix}${key} must be text.`,
        `Write ${prefix}${key} as a string.`,
      );
    }
  }

  /** A required list of text with a minimum count and a minimum words per item. */
  list(
    layer: BriefFinding['layer'],
    obj: Obj,
    key: string,
    minItems: number,
    minWords: number,
    fix: string,
    prefix = '',
  ): void {
    const path = `${prefix}${key}`;
    const v = obj[key];
    if (isBlank(v)) {
      this.add(layer, path, 'missing', `${path} is empty.`, fix);
      return;
    }
    if (!Array.isArray(v) || v.some((item) => typeof item !== 'string')) {
      this.add(layer, path, 'invalid', `${path} must be a list of text.`, fix);
      return;
    }
    const items = v as string[];
    if (items.length < minItems) {
      const n = items.length;
      this.add(layer, path, 'thin', `${path} has ${n} item${n === 1 ? '' : 's'}; it needs at least ${minItems}.`, fix);
      return;
    }
    const thin = items.findIndex((item) => PLACEHOLDER.test(item) || wordCount(item) < minWords);
    if (thin >= 0) {
      this.add(
        layer,
        `${path}[${thin}]`,
        'thin',
        `${path}[${thin}] ("${items[thin]}") is too short or a placeholder.`,
        fix,
      );
    }
  }

  /** Unknown keys, with the nearest known name. */
  unknown(layer: BriefFinding['layer'], obj: Obj, known: readonly string[], prefix = ''): void {
    for (const key of Object.keys(obj)) {
      if (known.includes(key)) continue;
      const near = closest(key, [...known]);
      this.add(
        layer,
        `${prefix}${key}`,
        'invalid',
        `${prefix}${key} is not a brief field.${near === undefined ? '' : ` Did you mean "${near}"?`}`,
        `Remove ${prefix}${key}, or rename it to a field from the schema (schema/brief.schema.json).`,
      );
    }
  }

  /** The object of a layer, or a finding when it is absent or not an object. */
  layer(layer: BriefLayer, brief: Obj, fix: string): Obj | undefined {
    const v = brief[layer];
    if (isBlank(v)) {
      this.add(layer, layer, 'missing', `The ${layer} layer is missing.`, fix);
      return undefined;
    }
    if (!isObject(v)) {
      this.add(layer, layer, 'invalid', `${layer} must be an object.`, fix);
      return undefined;
    }
    return v;
  }
}

function checkFormat(f: Finder, brief: Obj): void {
  const fix =
    'Add format: { "aspect": "16:9", "durationSeconds": 30 } and any of fps, platform, preset, sound, language.';
  const o = f.layer('format', brief, fix);
  if (o === undefined) return;
  f.unknown('format', o, FORMAT_KEYS, 'format.');
  const aspect = o.aspect;
  if (aspect === undefined)
    f.add('format', 'format.aspect', 'missing', 'format.aspect is missing.', `Set it to one of ${ASPECTS.join(', ')}.`);
  else if (!(ASPECTS as readonly unknown[]).includes(aspect)) {
    f.add(
      'format',
      'format.aspect',
      'invalid',
      `format.aspect "${String(aspect)}" is not a known shape.`,
      `Use one of ${ASPECTS.join(', ')}.`,
    );
  }
  const d = o.durationSeconds;
  if (d === undefined) {
    f.add(
      'format',
      'format.durationSeconds',
      'missing',
      'format.durationSeconds is missing.',
      'Give the length in seconds, 3 to 600.',
    );
  } else if (typeof d !== 'number' || !Number.isFinite(d) || d < 3 || d > 600) {
    f.add(
      'format',
      'format.durationSeconds',
      'invalid',
      `format.durationSeconds ${String(d)} is not a number from 3 to 600.`,
      'Give the length in seconds, 3 to 600.',
    );
  }
  const fps = o.fps;
  if (fps !== undefined && (typeof fps !== 'number' || !(fps >= 1 && fps <= 120))) {
    f.add(
      'format',
      'format.fps',
      'invalid',
      `format.fps ${String(fps)} is not a number from 1 to 120.`,
      'Use 24, 25, 30, 50 or 60.',
    );
  }
  if (o.sound !== undefined && !(SOUNDS as readonly unknown[]).includes(o.sound)) {
    f.add(
      'format',
      'format.sound',
      'invalid',
      `format.sound "${String(o.sound)}" is not known.`,
      `Use one of ${SOUNDS.join(', ')}.`,
    );
  }
  f.optionalText('format', o, 'platform', 'format.');
  f.optionalText('format', o, 'language', 'format.');
  if (o.preset !== undefined) {
    const presets = listPresets();
    const preset = typeof o.preset === 'string' ? presets.find((p) => p.id === o.preset) : undefined;
    if (preset === undefined) {
      f.add(
        'format',
        'format.preset',
        'invalid',
        `format.preset "${String(o.preset)}" is not an output preset.`,
        'Run `omni presets` and copy an id.',
      );
    } else if (typeof aspect === 'string' && preset.aspect !== aspect) {
      f.add(
        'format',
        'format.preset',
        'invalid',
        `format.preset ${preset.id} is ${preset.aspect}, but format.aspect is ${aspect}.`,
        `Pick a ${aspect} preset or change the aspect.`,
      );
    }
  }
}

function checkStory(f: Finder, brief: Obj): void {
  const o = f.layer('story', brief, 'Add story: { "audience", "structure", "beats": [three or more sentences] }.');
  if (o === undefined) return;
  f.unknown('story', o, STORY_KEYS, 'story.');
  f.text(
    'story',
    o,
    'audience',
    3,
    'Say who watches and what they already know, for example "Product managers who know the old tool".',
    'story.',
  );
  f.text(
    'story',
    o,
    'structure',
    3,
    'Name the shape, for example "hook, problem, solution, proof, call to action".',
    'story.',
  );
  f.list('story', o, 'beats', 3, 3, 'Write at least three beats in order, one plain sentence each.', 'story.');
  f.optionalText('story', o, 'narration', 'story.');
  f.optionalText('story', o, 'callToAction', 'story.');
}

function checkArt(f: Finder, brief: Obj): void {
  const o = f.layer(
    'artDirection',
    brief,
    'Add artDirection: { "mood": "..." } and optionally theme, palette, typography, references.',
  );
  if (o === undefined) return;
  f.unknown('artDirection', o, ART_KEYS, 'artDirection.');
  f.text(
    'artDirection',
    o,
    'mood',
    4,
    'Describe the look and feeling in a sentence, for example "Warm, tactile, like paper cut-outs on a desk".',
    'artDirection.',
  );
  f.optionalText('artDirection', o, 'palette', 'artDirection.');
  f.optionalText('artDirection', o, 'typography', 'artDirection.');
  if (o.references !== undefined && (!Array.isArray(o.references) || o.references.some((r) => typeof r !== 'string'))) {
    f.add(
      'artDirection',
      'artDirection.references',
      'invalid',
      'artDirection.references must be a list of text.',
      'List links or file paths.',
    );
  }
  if (o.theme !== undefined) {
    const ids = themeIds();
    if (typeof o.theme !== 'string' || !ids.includes(o.theme)) {
      const near = typeof o.theme === 'string' ? closest(o.theme, ids) : undefined;
      f.add(
        'artDirection',
        'artDirection.theme',
        'invalid',
        `artDirection.theme "${String(o.theme)}" is not a registered theme.${near === undefined ? '' : ` Did you mean "${near}"?`}`,
        'Run `omni theme list`, or remove the field and let `omni storyboard` propose three.',
      );
    }
  }
}

function checkMotion(f: Finder, brief: Obj): void {
  const o = f.layer(
    'motionLanguage',
    brief,
    'Add motionLanguage: { "rhythm": "..." } and optionally easing, camera, transitions, bpm.',
  );
  if (o === undefined) return;
  f.unknown('motionLanguage', o, MOTION_KEYS, 'motionLanguage.');
  f.text(
    'motionLanguage',
    o,
    'rhythm',
    8,
    'State the rhythm rules, for example "Something changes every 1 to 2 seconds; no dead time over half a second".',
    'motionLanguage.',
  );
  for (const key of ['easing', 'camera', 'transitions']) f.optionalText('motionLanguage', o, key, 'motionLanguage.');
  if (o.bpm !== undefined && (typeof o.bpm !== 'number' || !(o.bpm >= 30 && o.bpm <= 300))) {
    f.add(
      'motionLanguage',
      'motionLanguage.bpm',
      'invalid',
      `motionLanguage.bpm ${String(o.bpm)} is not a number from 30 to 300.`,
      'Give beats per minute, or remove it.',
    );
  }
}

function checkTechnical(f: Finder, brief: Obj): void {
  const o = f.layer('technical', brief, 'Add technical: { "constraints": [two or more limits a check can test] }.');
  if (o === undefined) return;
  f.unknown('technical', o, TECH_KEYS, 'technical.');
  f.list(
    'technical',
    o,
    'constraints',
    2,
    3,
    'List at least two hard limits (contrast, safe zones, fonts, licenses, determinism).',
    'technical.',
  );
  f.optionalText('technical', o, 'accessibility', 'technical.');
  if (o.captions !== undefined && typeof o.captions !== 'boolean') {
    f.add(
      'technical',
      'technical.captions',
      'invalid',
      'technical.captions must be true or false.',
      'Use true to burn captions in.',
    );
  }
  if (o.packs !== undefined && (!Array.isArray(o.packs) || o.packs.some((p) => typeof p !== 'string'))) {
    f.add(
      'technical',
      'technical.packs',
      'invalid',
      'technical.packs must be a list of text.',
      'List pack names such as "code" or "diagram".',
    );
  }
}

function checkQa(f: Finder, brief: Obj): void {
  const o = f.layer(
    'qaLoop',
    brief,
    'Add qaLoop: { "steps": [...], "checks": [...] }: how the work is looked at and revised before the final render.',
  );
  if (o === undefined) return;
  f.unknown('qaLoop', o, QA_KEYS, 'qaLoop.');
  f.list(
    'qaLoop',
    o,
    'steps',
    3,
    3,
    'List at least three steps: storyboard, a still per scene, inspect, check, revise, render.',
    'qaLoop.',
  );
  f.list(
    'qaLoop',
    o,
    'checks',
    3,
    2,
    'List at least three things to look at in every still: hierarchy, spacing, clipping, color, type.',
    'qaLoop.',
  );
  if (
    o.maxRounds !== undefined &&
    (!Number.isInteger(o.maxRounds) || (o.maxRounds as number) < 1 || (o.maxRounds as number) > 10)
  ) {
    f.add(
      'qaLoop',
      'qaLoop.maxRounds',
      'invalid',
      `qaLoop.maxRounds ${String(o.maxRounds)} is not a whole number from 1 to 10.`,
      'Use 1 to 10 revision rounds.',
    );
  }
}

/** Check a brief (parsed JSON) and list every missing, thin or invalid layer. */
export function checkBrief(input: unknown): BriefReport {
  const f = new Finder();
  if (!isObject(input)) {
    f.add('brief', '$', 'invalid', 'A brief must be a JSON object.', 'Run `omni brief init` for a template.');
  } else {
    f.unknown('brief', input, TOP_KEYS);
    if (isBlank(input.title)) f.add('brief', 'title', 'missing', 'title is empty.', 'Give the piece a short name.');
    else f.optionalText('brief', input, 'title');
    f.text(
      'role',
      input,
      'role',
      6,
      'Say who the agent is and what it answers for, for example "A motion designer who checks a still of every scene before rendering".',
    );
    f.text('objective', input, 'objective', 8, 'Say what the piece must achieve for whom, in one or two sentences.');
    checkFormat(f, input);
    checkStory(f, input);
    checkArt(f, input);
    checkMotion(f, input);
    f.list(
      'bannedCliches',
      input,
      'bannedCliches',
      3,
      1,
      'Name at least three looks or moves to avoid, for example "random particle bursts".',
    );
    checkTechnical(f, input);
    checkQa(f, input);
  }
  const rank: Record<LayerStatus, number> = { ok: 0, thin: 1, invalid: 2, missing: 3 };
  const layers = BRIEF_LAYERS.map((layer) => {
    let status: LayerStatus = 'ok';
    for (const finding of f.findings) {
      if (finding.layer === layer && rank[finding.status] > rank[status]) status = finding.status;
    }
    return { layer, status };
  });
  return { ok: f.findings.length === 0, layers, findings: f.findings };
}
