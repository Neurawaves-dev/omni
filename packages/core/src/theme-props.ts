/**
 * `themedProps`: how a node type declares which of its prop defaults an
 * active theme sets. Kept apart from the registry so node-type definitions
 * can import it without a cycle.
 */
import type { Json } from './json.ts';
import type { ThemeTokens } from './registry.ts';

/** Where a themed prop's value comes from: a token key, or a function of the tokens (undefined leaves the prop at its default). */
export type ThemeSource = string | ((theme: ThemeTokens) => Json | undefined);

/**
 * Build a `themeDefaults` from a map of prop name to token source. A prop whose
 * token the theme does not have keeps its own default.
 * `themedProps({ fill: 'color.ink', strokeWidth: 'shape.stroke.regular' })`.
 */
export function themedProps(spec: Readonly<Record<string, ThemeSource>>): (theme: ThemeTokens) => Record<string, Json> {
  return (theme) => {
    const out: Record<string, Json> = {};
    for (const [prop, source] of Object.entries(spec)) {
      const value = typeof source === 'string' ? theme[source] : source(theme);
      if (value !== undefined) out[prop] = value;
    }
    return out;
  };
}
