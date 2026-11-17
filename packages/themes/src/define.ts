/**
 * `defineTheme`: check a theme and return its stored form, or throw the first
 * problem with every problem in `details.issues`.
 */
import { OmniError } from '@omni/core';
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

/** Check a theme written by an author or a model, and return the stored form. Throws the first problem; `details.issues` lists all. */
export function defineTheme(input: ThemeInput): Theme {
  const result = validateTheme(input);
  if (!result.ok) throwIssues(result.issues);
  return result.theme;
}
