/** Compiling one prop value (a constant or an animation object) for a plan. */
import { type AnchorTable, resolveTimeRef, type TimelineMap } from '../anchors.ts';
import { compileEasing, type EasingFn } from '../anim/easing.ts';
import { sortedOrder } from '../anim/keyframes.ts';
import { makeSpring, type Spring } from '../anim/spring.ts';
import { didYouMean, OmniError } from '../errors.ts';
import { type ExprFn, exprFunction } from '../expr.ts';
import type { TimeRef } from '../ir/types.ts';
import { normalizeValue, type PropDef } from '../props/kinds.ts';
import type { ExprLanguage } from '../registry.ts';

export type CompiledProp =
  | { k: 'const'; value: unknown }
  | { k: 'keyframes'; times: number[]; values: unknown[]; easings: EasingFn[] }
  | { k: 'tween'; from: unknown; to: unknown; start: number; duration: number; easing: EasingFn }
  | { k: 'spring'; from: unknown; to: unknown; start: number; spring: Spring }
  | { k: 'expr'; fn: ExprFn | undefined; lang: string; src: string }
  | { k: 'driver'; source: string; fallback: unknown };

export type Compiler = {
  table: AnchorTable;
  /** Allow TS expressions without a function (parsed IR); evaluating them throws later. */
  allowUnbound: boolean;
  /** Expression languages other than TS, from the registry. */
  languages: (lang: string) => ExprLanguage | undefined;
};

const ANIMATION_KINDS = ['const', 'keyframes', 'tween', 'spring', 'expr', 'driver'];

/** Re-throw an OmniError that has no path with the given path. */
export function atPath<T>(path: string, fn: () => T): T {
  try {
    return fn();
  } catch (error) {
    if (error instanceof OmniError && error.path === undefined) {
      throw new OmniError(error.code, error.message, {
        path,
        hint: error.hint,
        ...(error.details === undefined ? {} : { details: error.details }),
        cause: error.cause,
      });
    }
    throw error;
  }
}

function isAnimation(value: unknown): value is { kind: string } & Record<string, unknown> {
  return (
    value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    typeof (value as { kind?: unknown }).kind === 'string' &&
    ANIMATION_KINDS.includes((value as { kind: string }).kind)
  );
}

function finiteAt(value: unknown, path: string, what: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new OmniError('OMNI_CORE_BAD_VALUE', `${what} must be a finite number, got ${JSON.stringify(value)}.`, {
      path,
    });
  }
  return value;
}

/** Compile one prop value: a constant or an animation object. Times resolve through `map` into the node's local timeline. */
export function compileProp(c: Compiler, def: PropDef, value: unknown, map: TimelineMap, path: string): CompiledProp {
  const time = (ref: unknown, at: string): number => atPath(at, () => resolveTimeRef(ref as TimeRef, c.table, map, at));
  const norm = (v: unknown, at: string): unknown => normalizeValue(def, v, at);
  const easing = (e: unknown, at: string): EasingFn => atPath(at, () => compileEasing(e as never));
  if (!isAnimation(value)) {
    if (def.type.kind !== 'json' && value !== null && typeof value === 'object' && !Array.isArray(value)) {
      const kind = (value as { kind?: unknown }).kind;
      if (typeof kind === 'string') {
        throw new OmniError(
          'OMNI_CORE_BAD_VALUE',
          `Unknown animation kind "${kind}".${didYouMean(kind, ANIMATION_KINDS)}`,
          { path },
        );
      }
    }
    return { k: 'const', value: norm(value, path) };
  }
  switch (value.kind) {
    case 'const':
      return { k: 'const', value: norm(value.value, `${path}.value`) };
    case 'keyframes': {
      const frames = value.frames;
      if (!Array.isArray(frames) || frames.length === 0) {
        throw new OmniError('OMNI_CORE_BAD_VALUE', 'Keyframes need at least one frame.', { path });
      }
      const times: number[] = [];
      const values: unknown[] = [];
      const easings: EasingFn[] = [];
      frames.forEach((frame: unknown, i: number) => {
        const at = `${path}.frames[${i}]`;
        if (frame === null || typeof frame !== 'object') {
          throw new OmniError('OMNI_CORE_BAD_VALUE', 'A keyframe must be { at, value, easing? }.', { path: at });
        }
        const f = frame as { at?: unknown; value?: unknown; easing?: unknown };
        times.push(time(f.at, `${at}.at`));
        values.push(norm(f.value, `${at}.value`));
        easings.push(easing(f.easing, `${at}.easing`));
      });
      const order = sortedOrder(times);
      return {
        k: 'keyframes',
        times: order.map((i) => times[i] as number),
        values: order.map((i) => values[i]),
        easings: order.map((i) => easings[i] as EasingFn),
      };
    }
    case 'tween': {
      const duration = finiteAt(value.duration, `${path}.duration`, 'A tween duration');
      if (duration < 0)
        throw new OmniError('OMNI_CORE_BAD_VALUE', 'A tween duration must be >= 0.', { path: `${path}.duration` });
      return {
        k: 'tween',
        from: norm(value.from, `${path}.from`),
        to: norm(value.to, `${path}.to`),
        start: time(value.start, `${path}.start`),
        duration,
        easing: easing(value.easing, `${path}.easing`),
      };
    }
    case 'spring': {
      const spring = atPath(path, () =>
        makeSpring({
          stiffness: value.stiffness as number,
          damping: value.damping as number,
          mass: value.mass as number,
          ...(value.velocity === undefined ? {} : { velocity: value.velocity as number }),
          ...(value.precision === undefined ? {} : { precision: value.precision as number }),
        }),
      );
      return {
        k: 'spring',
        from: norm(value.from, `${path}.from`),
        to: norm(value.to, `${path}.to`),
        start: time(value.start, `${path}.start`),
        spring,
      };
    }
    case 'expr': {
      const lang = value.lang;
      const src = value.src;
      if (typeof lang !== 'string' || typeof src !== 'string') {
        throw new OmniError('OMNI_CORE_BAD_VALUE', 'An expression needs string lang and src.', { path });
      }
      if (lang !== 'ts') {
        const language = c.languages(lang);
        if (language === undefined) {
          throw new OmniError('OMNI_CORE_EXPR_LANG', `No expression language "${lang}" is installed.`, { path });
        }
        return { k: 'expr', fn: atPath(path, () => language.compile(src, path)), lang, src };
      }
      const fn = exprFunction(value as never);
      if (fn === undefined && !c.allowUnbound) {
        throw new OmniError('OMNI_CORE_EXPR_UNBOUND', 'This TS expression has no function attached.', { path });
      }
      return { k: 'expr', fn, lang, src };
    }
    default: {
      const source = value.source;
      if (typeof source !== 'string' || source.length === 0) {
        throw new OmniError('OMNI_CORE_BAD_VALUE', 'A driver needs a non-empty source name.', { path });
      }
      return { k: 'driver', source, fallback: norm(value.default, `${path}.default`) };
    }
  }
}
