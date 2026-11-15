/**
 * The term shorthand: `{{name: tex}}` is `\cssId{name}{tex}`. Terms nest, and
 * a TeX group that does not start with `{{name:` is left alone, so `{{a}}`
 * stays a double group.
 */
import { mathError } from '../errors.ts';

const OPEN = /\{\{([A-Za-z_][A-Za-z0-9_.-]*):[ \t]*/y;

/** Expand every `{{name: tex}}` into `\cssId{name}{tex}`. Throws OMNI_MATH_BAD_TERM when one is not closed. */
export function expandTerms(tex: string): string {
  if (!tex.includes('{{')) return tex;
  let out = '';
  let i = 0;
  while (i < tex.length) {
    const ch = tex[i] as string;
    if (ch === '\\') {
      out += tex.slice(i, i + 2);
      i += 2;
      continue;
    }
    OPEN.lastIndex = i;
    const m = ch === '{' ? OPEN.exec(tex) : null;
    if (m === null) {
      out += ch;
      i++;
      continue;
    }
    const start = i + m[0].length;
    const end = closing(tex, start);
    if (end < 0) {
      throw mathError('OMNI_MATH_BAD_TERM', `The term "${m[1]}" opened at position ${i} is not closed with }}.`, {
        details: { tex, position: i },
      });
    }
    out += `\\cssId{${m[1]}}{${expandTerms(tex.slice(start, end))}}`;
    i = end + 2;
  }
  return out;
}

/** The index of the `}}` that closes a term whose body starts at `from`, or -1. */
function closing(tex: string, from: number): number {
  let depth = 0;
  for (let i = from; i < tex.length; i++) {
    const ch = tex[i];
    if (ch === '\\') {
      i++;
    } else if (ch === '{') {
      depth++;
    } else if (ch === '}') {
      if (depth === 0) return tex[i + 1] === '}' ? i : -1;
      depth--;
    }
  }
  return -1;
}
