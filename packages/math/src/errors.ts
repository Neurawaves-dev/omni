/**
 * Math errors. Codes are OMNI_MATH_<NAME>; each has a fix hint and an anchor
 * in docs/agents/errors.md (a test checks both).
 */
import { type ErrorInfo, OmniError, type OmniErrorOptions } from '@omni/core';

export const MATH_ERRORS = {
  OMNI_MATH_TEX: {
    summary: 'MathJax could not parse a TeX expression.',
    hint: 'Fix the TeX at the reported spot: an undefined control sequence, a missing brace, or a macro from a package Omni does not load (base, ams, html, color, boldsymbol and braket are loaded; \\newcommand and \\def are not).',
  },
  OMNI_MATH_UNSUPPORTED: {
    summary: 'A TeX expression uses a character or construct Omni cannot draw as paths.',
    hint: 'Use characters from the bundled font ranges (Latin, Greek, math symbols, arrows, script, fraktur, double-struck, sans-serif, monospace); \\text with other scripts, images and \\href are not drawn.',
  },
  OMNI_MATH_BAD_TERM: {
    summary: 'A {{id: ...}} term shorthand is malformed.',
    hint: 'Write {{name: tex}} with a name of letters, digits, "_", "-" or ".", and close it with }}; braces inside must balance. \\cssId{name}{tex} is the long form.',
  },
  OMNI_MATH_BAD_EXPR: {
    summary: 'A math expression (a plot function, a construction value) does not parse or names something unknown.',
    hint: 'Use numbers, + - * / ^, parentheses, the variables the node gives (x, y, t and the names in `values`), pi, e and functions such as sin, cos, tan, exp, ln, log, sqrt, abs, min, max; the message gives the position.',
  },
  OMNI_MATH_BAD_CONSTRUCTION: {
    summary:
      'A geometry construction is invalid: an unknown element kind, a missing or forward reference, or a reference of the wrong kind.',
    hint: 'Give every element a unique id and a known kind, and refer only to elements listed before it, of the kind the field needs (a point for `center`, a line, segment or ray for `to`).',
  },
  OMNI_MATH_BAD_PLOT: {
    summary: 'A plot has an empty range or a size of zero.',
    hint: 'Give xRange and yRange as [min, max] with min < max, a positive width and height, and a domain or range inside them.',
  },
} as const satisfies Record<string, ErrorInfo>;

export type MathErrorCode = keyof typeof MATH_ERRORS;

/** A math error with the catalog hint (or the given one). */
export function mathError(code: MathErrorCode, message: string, options: OmniErrorOptions = {}): OmniError {
  return new OmniError(code, message, { ...options, hint: options.hint ?? MATH_ERRORS[code].hint });
}
