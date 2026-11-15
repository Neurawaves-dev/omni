/**
 * The expression AST. `at` is the source offset of the node's first
 * character, kept for error messages; stripPositions() drops it before
 * comparing trees. Number literals are always finite and >= 0: a minus sign
 * is a unary operator.
 */

export type BinaryOp = '||' | '&&' | '==' | '!=' | '<' | '<=' | '>' | '>=' | '+' | '-' | '*' | '/' | '%' | '^';
export type UnaryOp = '-' | '!';

export type Expr =
  | { k: 'num'; v: number; at?: number }
  | { k: 'str'; v: string; at?: number }
  | { k: 'bool'; v: boolean; at?: number }
  | { k: 'null'; at?: number }
  /** A color literal as written: #rgb, #rgba, #rrggbb or #rrggbbaa, lower case. */
  | { k: 'color'; v: string; at?: number }
  | { k: 'id'; name: string; at?: number }
  | { k: 'list'; items: Expr[]; at?: number }
  | { k: 'un'; op: UnaryOp; arg: Expr; at?: number }
  | { k: 'bin'; op: BinaryOp; l: Expr; r: Expr; at?: number }
  | { k: 'call'; name: string; args: Expr[]; at?: number };

/** Binding power of each binary operator; higher binds tighter. */
export const BINARY_POWER: Readonly<Record<BinaryOp, number>> = {
  '||': 10,
  '&&': 20,
  '==': 30,
  '!=': 30,
  '<': 40,
  '<=': 40,
  '>': 40,
  '>=': 40,
  '+': 50,
  '-': 50,
  '*': 60,
  '/': 60,
  '%': 60,
  '^': 80,
};

/** Binding power of the prefix operators - and !: below ^, so -2 ^ 2 is -(2 ^ 2). */
export const UNARY_POWER = 70;

/** Power of literals, names, lists, calls and parenthesized expressions. */
export const ATOM_POWER = 100;

export const isRightAssoc = (op: BinaryOp): boolean => op === '^';
/** Comparisons do not chain: a < b < c is a syntax error. */
export const isNonAssoc = (op: BinaryOp): boolean => BINARY_POWER[op] === 30 || BINARY_POWER[op] === 40;

/** A copy of the tree without source offsets. */
export function stripPositions(e: Expr): Expr {
  switch (e.k) {
    case 'num':
    case 'str':
    case 'bool':
    case 'color':
      return { k: e.k, v: e.v } as Expr;
    case 'null':
      return { k: 'null' };
    case 'id':
      return { k: 'id', name: e.name };
    case 'list':
      return { k: 'list', items: e.items.map(stripPositions) };
    case 'un':
      return { k: 'un', op: e.op, arg: stripPositions(e.arg) };
    case 'bin':
      return { k: 'bin', op: e.op, l: stripPositions(e.l), r: stripPositions(e.r) };
    case 'call':
      return { k: 'call', name: e.name, args: e.args.map(stripPositions) };
  }
}

/** Visit every node of a tree, parents first. */
export function walk(e: Expr, visit: (e: Expr) => void): void {
  visit(e);
  if (e.k === 'list') for (const item of e.items) walk(item, visit);
  else if (e.k === 'un') walk(e.arg, visit);
  else if (e.k === 'bin') {
    walk(e.l, visit);
    walk(e.r, visit);
  } else if (e.k === 'call') for (const arg of e.args) walk(arg, visit);
}
