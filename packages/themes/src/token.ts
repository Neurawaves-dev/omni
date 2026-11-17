/**
 * `token(key)`: a prop value that reads one theme token when the frame is
 * evaluated, so a node takes a color, size or easing from whichever theme the
 * composition uses: `rect({ fill: token('color.accent') })`.
 */
import type { BoundExprProp, ExprFn, Json } from '@omni/core';
import { themeError } from './errors.ts';

/**
 * An expression prop for the token `key` (see themeTokens for the keys). With
 * a `fallback`, a composition without that token gets it; without one, a
 * missing token throws OMNI_THEME_UNKNOWN.
 */
export function token(key: string, fallback?: Json): BoundExprProp {
  const fn: ExprFn = (ctx) => {
    if (Object.hasOwn(ctx.theme, key)) return ctx.theme[key];
    if (fallback !== undefined) return fallback;
    throw themeError('OMNI_THEME_UNKNOWN', `The theme has no token "${key}".`, {
      hint: 'Set a theme on the composition ({ theme: { id } }), check the key against docs/agents/themes.md, or give token() a fallback.',
    });
  };
  const src =
    fallback === undefined
      ? `theme(${JSON.stringify(key)})`
      : `theme(${JSON.stringify(key)}, ${JSON.stringify(fallback)})`;
  return { kind: 'expr', lang: 'ts', src, fn };
}
