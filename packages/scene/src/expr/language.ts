/**
 * The "omni" expression language as a core ExprLanguage: IR props
 * { kind: "expr", lang: "omni", src } compile through it when a composition
 * is prepared, and evaluate deterministically from the expression context.
 */
import { type ExprFn, type ExprLanguage, isOmniError, OmniError } from '@omni/core';
import type { Expr } from './ast.ts';
import { checkExpr, compileTree } from './interpret.ts';
import { parseExpr } from './parser.ts';
import { printExpr } from './printer.ts';

/** The `lang` of JSON-scene expressions in the IR. */
export const OMNI_LANG = 'omni';

function withPath(error: unknown, path: string | undefined): never {
  if (path !== undefined && isOmniError(error) && error.path === undefined) {
    throw new OmniError(error.code, error.message, {
      path,
      hint: error.hint,
      ...(error.details === undefined ? {} : { details: error.details }),
    });
  }
  throw error;
}

/** Parse and check an expression: its tree, or every problem (a syntax error stops at the first). */
export function analyzeExpr(
  src: string,
): { ok: true; ast: Expr; canonical: string } | { ok: false; errors: OmniError[] } {
  let ast: Expr;
  try {
    ast = parseExpr(src);
  } catch (error) {
    if (isOmniError(error)) return { ok: false, errors: [error] };
    throw error;
  }
  const errors = checkExpr(ast, src);
  return errors.length > 0 ? { ok: false, errors } : { ok: true, ast, canonical: printExpr(ast) };
}

/** Compile an expression's source to a function of the expression context. Throws positioned OMNI_SCENE_EXPR_* errors. */
export function compileExpr(src: string, path?: string): ExprFn {
  try {
    return compileTree(parseExpr(src), src, path);
  } catch (error) {
    return withPath(error, path);
  }
}

/** The language installed in core's registries. */
export const OMNI_EXPR_LANGUAGE: ExprLanguage = {
  lang: OMNI_LANG,
  compile: (src, path) => compileExpr(src, path),
};
