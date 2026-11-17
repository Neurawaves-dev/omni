/**
 * Inline themes: a composition's `theme: { id, tokens }` carries the theme
 * definition itself, so a generated or hand-written theme needs no registry
 * entry and travels with the IR into parallel render workers. The definition
 * is checked with `validateTheme` (the same checks as `defineTheme`; contrast
 * is reported by `checkContrast`, not enforced here).
 */
import type { JsonObject, ThemeRef } from '@omni/core';
import { throwIssues } from './define.ts';
import { themeError } from './errors.ts';
import type { Theme } from './types.ts';
import { validateTheme } from './validate.ts';

const byObject = new WeakMap<object, Theme>();
const byText = new Map<string, Theme>();
const MAX_CACHED = 16;

/** The stored theme for an inline definition, or the problems with it (each with a path under `theme.tokens`). */
export function checkInlineTheme(
  id: string,
  inline: unknown,
): { ok: true; theme: Theme } | { ok: false; issues: ReturnType<typeof themeError>[] } {
  if (inline !== null && typeof inline === 'object') {
    const cached = byObject.get(inline);
    if (cached?.id === id) return { ok: true, theme: cached };
  }
  const checked = validateTheme(inline);
  if (!checked.ok) return { ok: false, issues: checked.issues };
  if (checked.theme.id !== id) {
    return {
      ok: false,
      issues: [
        themeError('OMNI_THEME_INVALID', `The inline theme's id "${checked.theme.id}" must equal theme.id "${id}".`, {
          path: 'theme.tokens.id',
        }),
      ],
    };
  }
  return { ok: true, theme: checked.theme };
}

/** The stored theme for an inline definition. Throws the first problem (`details.issues` lists all). Cached per object and per text. */
export function inlineTheme(id: string, inline: JsonObject): Theme {
  const hit = byObject.get(inline);
  if (hit !== undefined && hit.id === id) return hit;
  const text = JSON.stringify(inline);
  const same = byText.get(text);
  if (same !== undefined && same.id === id) {
    byObject.set(inline, same);
    return same;
  }
  const result = checkInlineTheme(id, inline);
  if (!result.ok) throwIssues(result.issues);
  if (byText.size >= MAX_CACHED) byText.clear();
  byText.set(text, result.theme);
  byObject.set(inline, result.theme);
  return result.theme;
}

/** A theme reference that carries the theme: `composition({ theme: themeRef(theme), ... })`. */
export function themeRef(theme: Theme): ThemeRef {
  return { id: theme.id, tokens: JSON.parse(JSON.stringify(theme)) as JsonObject };
}
