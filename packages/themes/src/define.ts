/**
 * `defineTheme`: check a theme and return its stored form, or throw the first
 * problem with every problem in `details.issues`.
 */
import { OmniError } from '@omni/core';
import { assertContrast } from './contrast.ts';
import type { Theme, ThemeInput } from './types.ts';
import { validateTheme } from './validate.ts';

/** Throw the problems found in a theme as one OmniError that carries all of them. */
export function throwIssues(issues: readonly OmniError[]): never {
  const first = issues[0] as OmniError;
  throw new OmniError(first.code, first.message, {
    hint: first.hint,
    ...(first.path === undefined ? {} : { path: first.path }),
    details: { issues: issues.map((issue) => issue.toJSON()) },
  });
}

export type DefineOptions = {
  /** Also throw OMNI_THEME_CONTRAST unless every text pair passes WCAG AA. Default false. */
  aa?: boolean;
};

/** Check a theme written by an author or a model, and return the stored form. Throws the first problem; `details.issues` lists all. */
export function defineTheme(input: ThemeInput, options: DefineOptions = {}): Theme {
  const result = validateTheme(input);
  if (!result.ok) throwIssues(result.issues);
  if (options.aa === true) assertContrast(result.theme);
  return result.theme;
}
