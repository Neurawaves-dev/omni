/**
 * The canonical printer: single spaces around binary operators, ", " between
 * arguments, single-quoted text, and only the parentheses precedence needs.
 * parseExpr(printExpr(e)) gives e back (positions aside), and printing is
 * idempotent: printExpr(parseExpr(printExpr(e))) === printExpr(e).
 */
import { ATOM_POWER, BINARY_POWER, type Expr, isNonAssoc, isRightAssoc, UNARY_POWER } from './ast.ts';

const power = (e: Expr): number => (e.k === 'bin' ? BINARY_POWER[e.op] : e.k === 'un' ? UNARY_POWER : ATOM_POWER);

/** A text literal in single quotes; control characters and lone surrogates as \uXXXX. */
export function quote(text: string): string {
  let out = "'";
  for (let i = 0; i < text.length; i++) {
    const c = text[i] as string;
    const code = text.charCodeAt(i);
    if (c === "'") out += "\\'";
    else if (c === '\\') out += '\\\\';
    else if (c === '\n') out += '\\n';
    else if (c === '\t') out += '\\t';
    else if (code < 0x20 || code === 0x7f || (code >= 0xd800 && code <= 0xdfff)) {
      out += `\\u${code.toString(16).padStart(4, '0')}`;
    } else out += c;
  }
  return `${out}'`;
}

function wrap(e: Expr, needs: boolean): string {
  const text = printExpr(e);
  return needs ? `(${text})` : text;
}

/** Print an expression in canonical form. */
export function printExpr(e: Expr): string {
  switch (e.k) {
    case 'num':
      return String(e.v);
    case 'str':
      return quote(e.v);
    case 'bool':
      return e.v ? 'true' : 'false';
    case 'null':
      return 'null';
    case 'color':
      return e.v;
    case 'id':
      return e.name;
    case 'list':
      return `[${e.items.map(printExpr).join(', ')}]`;
    case 'call':
      return `${e.name}(${e.args.map(printExpr).join(', ')})`;
    case 'un':
      return `${e.op}${wrap(e.arg, power(e.arg) < UNARY_POWER)}`;
    case 'bin': {
      const p = BINARY_POWER[e.op];
      const lp = power(e.l);
      const rp = power(e.r);
      const left = lp < p || (lp === p && (isRightAssoc(e.op) || isNonAssoc(e.op)));
      const right = rp < p || (rp === p && !isRightAssoc(e.op));
      return `${wrap(e.l, left)} ${e.op} ${wrap(e.r, right)}`;
    }
  }
}
