/**
 * The theme registry: how other packages look a theme up by id. Importing
 * @omni/themes registers the built-in themes and installs `resolveThemeTokens`
 * as the default registry's theme resolver, so a composition's
 * `theme: { id }` reaches `ctx.theme` and the node types' themed defaults.
 */
import { didYouMean, type JsonObject, type ThemeTokens } from '@omni/core';
import { throwIssues } from './define.ts';
import { themeError } from './errors.ts';
import { inlineTheme } from './inline.ts';
import { themeTokens } from './tokens.ts';
import type { Theme } from './types.ts';
import { validateTheme } from './validate.ts';

const themes = new Map<string, Theme>();
const tokenCache = new WeakMap<Theme, ThemeTokens>();

export type RegisterOptions = {
  /** Replace a different theme registered under the same id. Default false. */
  replace?: boolean;
};

const same = (a: Theme, b: Theme): boolean => JSON.stringify(a) === JSON.stringify(b);

/**
 * Add a theme (as `defineTheme` returned it) to the registry. Registering the
 * same theme again does nothing; a different theme under a taken id throws
 * OMNI_THEME_DUPLICATE unless `replace` is set.
 */
export function registerTheme(theme: Theme, options: RegisterOptions = {}): Theme {
  const checked = validateTheme(theme);
  if (!checked.ok) throwIssues(checked.issues);
  const existing = themes.get(theme.id);
  if (existing !== undefined && !same(existing, theme) && options.replace !== true) {
    throw themeError('OMNI_THEME_DUPLICATE', `A different theme "${theme.id}" is already registered.`, {
      path: 'theme.id',
    });
  }
  if (existing === undefined || !same(existing, theme)) themes.set(theme.id, theme);
  return themes.get(theme.id) as Theme;
}

/** The theme with this id, or undefined. */
export function findTheme(id: string): Theme | undefined {
  return themes.get(id);
}

export function hasTheme(id: string): boolean {
  return themes.has(id);
}

/** The theme with this id; throws OMNI_THEME_UNKNOWN (with the closest ids) when there is none. */
export function getTheme(id: string, path = 'theme.id'): Theme {
  const found = themes.get(id);
  if (found !== undefined) return found;
  throw themeError('OMNI_THEME_UNKNOWN', `No theme "${id}" is registered.${didYouMean(id, themes.keys())}`, { path });
}

/** Every registered theme, in registration order (the built-ins first). */
export function listThemes(): Theme[] {
  return [...themes.values()];
}

/** The ids of the registered themes. */
export function themeIds(): string[] {
  return [...themes.keys()];
}

/** The flat tokens of a theme object, cached per object. */
export function tokensOf(theme: Theme): ThemeTokens {
  let tokens = tokenCache.get(theme);
  if (tokens === undefined) {
    tokens = themeTokens(theme);
    tokenCache.set(theme, tokens);
  }
  return tokens;
}

/**
 * The theme resolver installed in @omni/core's default registry: a theme id to its flat tokens, or, when the
 * composition carries an inline theme (`theme: { id, tokens }`), the tokens of that validated theme instead.
 */
export function resolveThemeTokens(id: string, inline?: JsonObject): ThemeTokens {
  if (inline !== undefined) return tokensOf(inlineTheme(id, inline));
  return tokensOf(getTheme(id));
}
