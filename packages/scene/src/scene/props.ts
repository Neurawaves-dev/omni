/**
 * Converting prop values and times from JSON to IR, with the TS builders'
 * defaults: tween() eases "cubic-in-out" and starts at 0, spring() takes
 * physical or perceptual parameters, keyframes() takes [at, value, easing?]
 * tuples. Constants are checked against the prop's kind from the registry.
 * Each problem is recorded at its JSON path; a prop with a problem is left
 * out, so core does not report it again.
 */
import {
  type AnchorRef,
  compileEasing,
  constant,
  driver,
  type Easing,
  type Json,
  type KeyframeInput,
  keyframes,
  normalizeValue,
  type Prop,
  type PropDef,
  spring,
  type TimeRef,
  tween,
} from '@omni/core';
import { walk } from '../expr/ast.ts';
import { analyzeExpr, OMNI_LANG } from '../expr/language.ts';
import { at, checkKeys, didYouMean, type Issues, isObject, show } from './issues.ts';

export const ANIMATION_KINDS = ['tween', 'spring', 'keyframes', 'expr', 'driver', 'const'] as const;

/** What prop conversion needs from the compiler. */
export type PropContext = {
  issues: Issues;
  /** Anchor ids the scene declares (with its narrations). */
  anchorIds: ReadonlySet<string>;
  /** Resolve a { cue } time to an anchor reference, or record why not. */
  cue(value: Record<string, unknown>, path: string): AnchorRef | undefined;
  /** Literal names in expressions, checked once every node and anchor is known. */
  exprAnchors: { id: string; path: string }[];
  exprNodes: { id: string; path: string }[];
};

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** A time: seconds, { anchor, offset?, edge? } or { cue, narration?, occurrence?, offset?, edge? }. */
export function convertTime(ctx: PropContext, value: unknown, path: string): TimeRef | undefined {
  if (finite(value)) return value;
  if (isObject(value)) {
    if ('cue' in value) return ctx.cue(value, path);
    if (typeof value.anchor === 'string') {
      checkKeys(ctx.issues, value, ['anchor', 'offset', 'edge'], path, 'An anchor time', 'OMNI_SCENE_BAD_TIME');
      let ok = true;
      if (value.offset !== undefined && !finite(value.offset)) {
        ctx.issues.add('OMNI_SCENE_BAD_TIME', `offset must be seconds, got ${show(value.offset)}.`, at(path, 'offset'));
        ok = false;
      }
      if (value.edge !== undefined && value.edge !== 'start' && value.edge !== 'end') {
        ctx.issues.add(
          'OMNI_SCENE_BAD_TIME',
          `edge must be "start" or "end", got ${show(value.edge)}.`,
          at(path, 'edge'),
        );
        ok = false;
      }
      if (!ctx.anchorIds.has(value.anchor)) {
        ctx.issues.add(
          'OMNI_SCENE_UNKNOWN_ANCHOR',
          `No anchor "${value.anchor}" is declared.${didYouMean(value.anchor, ctx.anchorIds)}`,
          at(path, 'anchor'),
        );
        ok = false;
      }
      if (!ok) return undefined;
      return {
        anchor: value.anchor,
        ...(value.offset === undefined ? {} : { offset: value.offset as number }),
        ...(value.edge === undefined ? {} : { edge: value.edge as 'start' | 'end' }),
      };
    }
  }
  ctx.issues.add(
    'OMNI_SCENE_BAD_TIME',
    `Expected a time: seconds, { "anchor": "id" } or { "cue": "verb target" }, got ${show(value)}.`,
    path,
  );
  return undefined;
}

export function checkEasing(ctx: PropContext, value: unknown, path: string): value is Easing {
  try {
    compileEasing(value as Easing);
    return true;
  } catch (error) {
    ctx.issues.foreign(error, path);
    return false;
  }
}

/** Check a constant against the prop's kind. */
function checkConstant(ctx: PropContext, def: PropDef, value: unknown, path: string): boolean {
  try {
    normalizeValue(def, value, path);
    return true;
  } catch (error) {
    ctx.issues.foreign(error, path);
    return false;
  }
}

/** Keyframes as [at, value, easing?] tuples or { at, value, easing? } objects. */
export function convertFrames(
  ctx: PropContext,
  def: PropDef | null,
  frames: unknown,
  path: string,
): KeyframeInput[] | undefined {
  if (!Array.isArray(frames) || frames.length === 0) {
    ctx.issues.add(
      'OMNI_SCENE_BAD_ANIMATION',
      'Keyframes need a non-empty list: [[0, 0], [1, 100, "cubic-out"]].',
      path,
    );
    return undefined;
  }
  const out: KeyframeInput[] = [];
  let ok = true;
  frames.forEach((frame, i) => {
    const p = at(path, i);
    let time: unknown;
    let value: unknown;
    let easing: unknown;
    if (Array.isArray(frame) && (frame.length === 2 || frame.length === 3)) {
      [time, value, easing] = frame;
    } else if (isObject(frame)) {
      checkKeys(ctx.issues, frame, ['at', 'value', 'easing'], p, 'A keyframe', 'OMNI_SCENE_BAD_ANIMATION');
      ({ at: time, value, easing } = frame);
    } else {
      ctx.issues.add(
        'OMNI_SCENE_BAD_ANIMATION',
        `A keyframe is [time, value] or [time, value, easing], got ${show(frame)}.`,
        p,
      );
      ok = false;
      return;
    }
    const timeRef = convertTime(ctx, time, Array.isArray(frame) ? at(p, 0) : at(p, 'at'));
    const valueOk = def === null || checkConstant(ctx, def, value, Array.isArray(frame) ? at(p, 1) : at(p, 'value'));
    const easingOk =
      easing === undefined || checkEasing(ctx, easing, Array.isArray(frame) ? at(p, 2) : at(p, 'easing'));
    if (timeRef === undefined || !valueOk || !easingOk) {
      ok = false;
      return;
    }
    out.push(easing === undefined ? [timeRef, value as Json] : [timeRef, value as Json, easing as Easing]);
  });
  return ok ? out : undefined;
}

const TWEEN_KEYS = ['kind', 'from', 'to', 'duration', 'start', 'easing'];
const SPRING_KEYS = [
  'kind',
  'from',
  'to',
  'start',
  'stiffness',
  'damping',
  'mass',
  'duration',
  'bounce',
  'velocity',
  'precision',
];

function required(
  ctx: PropContext,
  value: Record<string, unknown>,
  keys: readonly string[],
  path: string,
  what: string,
): boolean {
  let ok = true;
  for (const key of keys) {
    if (value[key] === undefined) {
      ctx.issues.add('OMNI_SCENE_MISSING_FIELD', `${what} needs "${key}".`, at(path, key));
      ok = false;
    }
  }
  return ok;
}

function convertExpr(ctx: PropContext, value: Record<string, unknown>, path: string): Prop | undefined {
  checkKeys(ctx.issues, value, ['kind', 'src'], path, 'An expression', 'OMNI_SCENE_BAD_ANIMATION');
  if (typeof value.src !== 'string') {
    ctx.issues.add('OMNI_SCENE_MISSING_FIELD', 'An expression needs "src": the expression text.', at(path, 'src'));
    return undefined;
  }
  const result = analyzeExpr(value.src);
  if (!result.ok) {
    for (const error of result.errors) ctx.issues.foreign(error, at(path, 'src'));
    return undefined;
  }
  walk(result.ast, (e) => {
    if (e.k !== 'call') return;
    const [first, second] = e.args;
    if (e.name === 'anchor' && first?.k === 'str') ctx.exprAnchors.push({ id: first.v, path: at(path, 'src') });
    if (e.name === 'prop' && e.args.length === 2 && first?.k === 'str' && second !== undefined) {
      ctx.exprNodes.push({ id: first.v, path: at(path, 'src') });
    }
  });
  return { kind: 'expr', lang: OMNI_LANG, src: result.canonical };
}

/**
 * Convert one prop value for a prop definition (null: an audio parameter or a
 * value core checks later). Returns undefined after recording a problem.
 */
export function convertProp(ctx: PropContext, def: PropDef | null, value: unknown, path: string): Prop | undefined {
  if (value === undefined) return undefined;
  const kind = isObject(value) ? value.kind : undefined;
  const animated = typeof kind === 'string' && (ANIMATION_KINDS as readonly string[]).includes(kind);
  if (!animated) {
    if (typeof kind === 'string' && def !== null && def.type.kind !== 'json') {
      ctx.issues.add(
        'OMNI_SCENE_BAD_ANIMATION',
        `Unknown animation kind "${kind}".${didYouMean(kind, ANIMATION_KINDS)}`,
        at(path, 'kind'),
        { details: { kinds: [...ANIMATION_KINDS] } },
      );
      return undefined;
    }
    if (def !== null && !checkConstant(ctx, def, value, path)) return undefined;
    return value as Prop;
  }
  const v = value as Record<string, unknown>;
  const check = (x: unknown, p: string): boolean => def === null || checkConstant(ctx, def, x, p);
  switch (kind) {
    case 'expr':
      return convertExpr(ctx, v, path);
    case 'const':
      checkKeys(ctx.issues, v, ['kind', 'value'], path, 'A constant', 'OMNI_SCENE_BAD_ANIMATION');
      if (!required(ctx, v, ['value'], path, 'A constant') || !check(v.value, at(path, 'value'))) return undefined;
      return constant(v.value as Json);
    case 'driver':
      checkKeys(ctx.issues, v, ['kind', 'source', 'default'], path, 'A driver', 'OMNI_SCENE_BAD_ANIMATION');
      if (!required(ctx, v, ['source', 'default'], path, 'A driver')) return undefined;
      if (typeof v.source !== 'string' || v.source === '') {
        ctx.issues.add('OMNI_SCENE_BAD_ANIMATION', 'A driver source must be a non-empty name.', at(path, 'source'));
        return undefined;
      }
      if (!check(v.default, at(path, 'default'))) return undefined;
      return driver(v.source, v.default as Json);
    case 'keyframes': {
      checkKeys(ctx.issues, v, ['kind', 'frames'], path, 'Keyframes', 'OMNI_SCENE_BAD_ANIMATION');
      const frames = convertFrames(ctx, def, v.frames, at(path, 'frames'));
      return frames === undefined ? undefined : keyframes(frames);
    }
    case 'tween': {
      checkKeys(ctx.issues, v, TWEEN_KEYS, path, 'A tween', 'OMNI_SCENE_BAD_ANIMATION');
      let ok = required(ctx, v, ['from', 'to', 'duration'], path, 'A tween');
      if (v.from !== undefined) ok = check(v.from, at(path, 'from')) && ok;
      if (v.to !== undefined) ok = check(v.to, at(path, 'to')) && ok;
      if (v.duration !== undefined && (!finite(v.duration) || v.duration < 0)) {
        ctx.issues.add(
          'OMNI_SCENE_BAD_ANIMATION',
          `duration must be seconds >= 0, got ${show(v.duration)}.`,
          at(path, 'duration'),
        );
        ok = false;
      }
      const start = v.start === undefined ? 0 : convertTime(ctx, v.start, at(path, 'start'));
      if (v.easing !== undefined) ok = checkEasing(ctx, v.easing, at(path, 'easing')) && ok;
      if (!ok || start === undefined) return undefined;
      return tween(v.from as Json, v.to as Json, {
        start,
        duration: v.duration as number,
        ...(v.easing === undefined ? {} : { easing: v.easing as Easing }),
      });
    }
    default: {
      checkKeys(ctx.issues, v, SPRING_KEYS, path, 'A spring', 'OMNI_SCENE_BAD_ANIMATION');
      let ok = required(ctx, v, ['from', 'to'], path, 'A spring');
      if (v.from !== undefined) ok = check(v.from, at(path, 'from')) && ok;
      if (v.to !== undefined) ok = check(v.to, at(path, 'to')) && ok;
      const perceptual = v.duration !== undefined || v.bounce !== undefined;
      const physical = ['stiffness', 'damping', 'mass'].some((k) => v[k] !== undefined);
      if (perceptual && physical) {
        ctx.issues.add(
          'OMNI_SCENE_BAD_ANIMATION',
          'A spring takes duration and bounce, or stiffness, damping and mass, not both.',
          path,
        );
        ok = false;
      }
      for (const k of ['stiffness', 'damping', 'mass', 'duration', 'bounce', 'velocity', 'precision']) {
        if (v[k] !== undefined && !finite(v[k])) {
          ctx.issues.add('OMNI_SCENE_BAD_ANIMATION', `${k} must be a number, got ${show(v[k])}.`, at(path, k));
          ok = false;
        }
      }
      if (perceptual && v.duration === undefined) {
        ctx.issues.add('OMNI_SCENE_MISSING_FIELD', 'A spring with bounce needs a duration.', at(path, 'duration'));
        ok = false;
      }
      const start = v.start === undefined ? 0 : convertTime(ctx, v.start, at(path, 'start'));
      if (!ok || start === undefined) return undefined;
      const extra = {
        start,
        ...(v.velocity === undefined ? {} : { velocity: v.velocity as number }),
        ...(v.precision === undefined ? {} : { precision: v.precision as number }),
      };
      try {
        return perceptual
          ? spring(v.from as Json, v.to as Json, {
              ...extra,
              duration: v.duration as number,
              ...(v.bounce === undefined ? {} : { bounce: v.bounce as number }),
            })
          : spring(v.from as Json, v.to as Json, {
              ...extra,
              ...(v.stiffness === undefined ? {} : { stiffness: v.stiffness as number }),
              ...(v.damping === undefined ? {} : { damping: v.damping as number }),
              ...(v.mass === undefined ? {} : { mass: v.mass as number }),
            });
      } catch (error) {
        ctx.issues.foreign(error, path);
        return undefined;
      }
    }
  }
}
