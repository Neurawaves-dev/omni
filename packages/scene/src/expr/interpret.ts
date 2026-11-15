/**
 * The interpreter. An AST is checked once (every name must be a whitelisted
 * variable or function, with the right number of arguments) and turned into
 * a tree of closures; evaluating it is plain arithmetic on copied values.
 * Nothing here can touch a global, a prototype or the host's objects: there
 * is no member access, names resolve only through the whitelist Maps, and
 * values read from the context are copied in.
 */
import { closest, type ExprContext, type OmniError, parseColor } from '@omni/core';
import { sceneError } from '../errors.ts';
import type { Expr } from './ast.ts';
import { type Env, FUNCTIONS, num, TypeFault, VARIABLES } from './functions.ts';
import { position } from './lexer.ts';
import { equal, kindOf, toHost, type Value } from './values.ts';

type Code = (env: Env) => Value;

const where = (src: string, at: number | undefined): string => {
  if (at === undefined) return '';
  const p = position(src, at);
  return p.line === 1 ? ` at column ${p.column}` : ` at line ${p.line}, column ${p.column}`;
};

const NAMES = [...VARIABLES.keys(), ...FUNCTIONS.keys()];

/** Every unknown name and wrong argument count in a tree, each with its column. */
export function checkExpr(e: Expr, src: string): OmniError[] {
  const issues: OmniError[] = [];
  const visit = (node: Expr): void => {
    switch (node.k) {
      case 'id':
        if (!VARIABLES.has(node.name)) {
          const near = closest(node.name, NAMES);
          const call = FUNCTIONS.has(node.name)
            ? ` "${node.name}" is a function; call it as ${FUNCTIONS.get(node.name)?.sig}.`
            : '';
          issues.push(
            sceneError(
              'OMNI_SCENE_EXPR_UNKNOWN',
              `Unknown name "${node.name}"${where(src, node.at)}.${call || (near === undefined ? '' : ` Did you mean "${near}"?`)}`,
              { details: { name: node.name, offset: node.at } },
            ),
          );
        }
        return;
      case 'call': {
        const fn = FUNCTIONS.get(node.name);
        if (fn === undefined) {
          const near = closest(node.name, [...FUNCTIONS.keys()]);
          issues.push(
            sceneError(
              'OMNI_SCENE_EXPR_UNKNOWN',
              `Unknown function "${node.name}"${where(src, node.at)}.${near === undefined ? '' : ` Did you mean "${near}"?`}`,
              { details: { name: node.name, offset: node.at } },
            ),
          );
        } else if (node.args.length < fn.min || node.args.length > fn.max) {
          const count = fn.min === fn.max ? `${fn.min}` : `${fn.min} to ${fn.max}`;
          issues.push(
            sceneError(
              'OMNI_SCENE_EXPR_ARITY',
              `${node.name}() takes ${count} argument${fn.max === 1 ? '' : 's'}, got ${node.args.length}${where(src, node.at)}: ${fn.sig}.`,
              { details: { name: node.name, offset: node.at } },
            ),
          );
        }
        for (const arg of node.args) visit(arg);
        return;
      }
      case 'list':
        for (const item of node.items) visit(item);
        return;
      case 'un':
        visit(node.arg);
        return;
      case 'bin':
        visit(node.l);
        visit(node.r);
        return;
      default:
        return;
    }
  };
  visit(e);
  return issues;
}

const isList = (v: Value): v is readonly number[] => Array.isArray(v);

function arith(op: string, a: Value, b: Value): Value {
  if (op === '+' && typeof a === 'string' && typeof b === 'string') return a + b;
  const fn =
    op === '+'
      ? (x: number, y: number) => x + y
      : op === '-'
        ? (x: number, y: number) => x - y
        : op === '*'
          ? (x: number, y: number) => x * y
          : op === '/'
            ? (x: number, y: number) => x / y
            : op === '%'
              ? (x: number, y: number) => x % y
              : Math.pow;
  if (typeof a === 'number' && typeof b === 'number') return fn(a, b);
  if (isList(a) && isList(b)) {
    if (a.length !== b.length) throw new TypeFault(`"${op}" got lists of ${a.length} and ${b.length}`);
    return Object.freeze(a.map((x, i) => fn(x, b[i] as number)));
  }
  if (isList(a) && typeof b === 'number') return Object.freeze(a.map((x) => fn(x, b)));
  if (typeof a === 'number' && isList(b)) return Object.freeze(b.map((y) => fn(a, y)));
  const extra =
    op === '+' && (typeof a === 'string' || typeof b === 'string')
      ? '; turn numbers into text with fixed(x, digits)'
      : '';
  throw new TypeFault(`"${op}" needs numbers or lists of numbers, got ${kindOf(a)} and ${kindOf(b)}${extra}`);
}

function bool(v: Value, what: string): boolean {
  if (typeof v !== 'boolean') throw new TypeFault(`${what} needs true or false, got ${kindOf(v)}`);
  return v;
}

/** Wrap faults raised under this node with its position. */
function located(code: Code, src: string, at: number | undefined, path: string | undefined): Code {
  return (env) => {
    try {
      return code(env);
    } catch (error) {
      if (error instanceof TypeFault) {
        throw sceneError('OMNI_SCENE_EXPR_TYPE', `${error.message}${where(src, at)} in "${src}".`, {
          ...(path === undefined ? {} : { path }),
          details: { offset: at },
        });
      }
      throw error;
    }
  };
}

function build(e: Expr, src: string, path: string | undefined): Code {
  switch (e.k) {
    case 'num':
    case 'str':
    case 'bool': {
      const v = e.v;
      return () => v;
    }
    case 'null':
      return () => null;
    case 'color': {
      const c = Object.freeze(parseColor(e.v));
      return () => c;
    }
    case 'id': {
      const read = VARIABLES.get(e.name);
      if (read === undefined) throw sceneError('OMNI_SCENE_EXPR_UNKNOWN', `Unknown name "${e.name}".`);
      return read;
    }
    case 'list': {
      const items = e.items.map((item) => build(item, src, path));
      return located(
        (env) =>
          Object.freeze(
            items.map((item, i) => {
              const v = item(env);
              if (typeof v !== 'number') throw new TypeFault(`List item ${i + 1} must be a number, got ${kindOf(v)}`);
              return v;
            }),
          ),
        src,
        e.at,
        path,
      );
    }
    case 'un': {
      const arg = build(e.arg, src, path);
      if (e.op === '!') return located((env) => !bool(arg(env), '"!"'), src, e.at, path);
      return located(
        (env) => {
          const v = arg(env);
          if (isList(v)) return Object.freeze(v.map((x) => -x));
          return -num(v, 'The value after "-"');
        },
        src,
        e.at,
        path,
      );
    }
    case 'bin': {
      const l = build(e.l, src, path);
      const r = build(e.r, src, path);
      const op = e.op;
      let code: Code;
      switch (op) {
        case '&&':
          code = (env) => bool(l(env), '"&&"') && bool(r(env), '"&&"');
          break;
        case '||':
          code = (env) => bool(l(env), '"||"') || bool(r(env), '"||"');
          break;
        case '==':
          code = (env) => equal(l(env), r(env));
          break;
        case '!=':
          code = (env) => !equal(l(env), r(env));
          break;
        case '<':
          code = (env) => num(l(env), '"<"') < num(r(env), '"<"');
          break;
        case '<=':
          code = (env) => num(l(env), '"<="') <= num(r(env), '"<="');
          break;
        case '>':
          code = (env) => num(l(env), '">"') > num(r(env), '">"');
          break;
        case '>=':
          code = (env) => num(l(env), '">="') >= num(r(env), '">="');
          break;
        default:
          code = (env) => arith(op, l(env), r(env));
      }
      return located(code, src, e.at, path);
    }
    case 'call': {
      const fn = FUNCTIONS.get(e.name);
      if (fn === undefined) throw sceneError('OMNI_SCENE_EXPR_UNKNOWN', `Unknown function "${e.name}".`);
      const args = e.args.map((arg) => build(arg, src, path));
      if (e.name === 'if') {
        const [c, a, b] = args as [Code, Code, Code];
        return located((env) => (bool(c(env), 'if(condition, ...)') ? a(env) : b(env)), src, e.at, path);
      }
      const call = fn.call;
      return located(
        (env) =>
          call(
            args.map((arg) => arg(env)),
            env,
          ),
        src,
        e.at,
        path,
      );
    }
  }
}

export type Compiled = (ctx: ExprContext) => unknown;

/**
 * Check and compile a tree to a function of the expression context. Throws
 * the first static problem (with all of them in details.issues). `noiseSeed`
 * gives the 32-bit seed noise() and wiggle() use for a context.
 */
export function compileTree(e: Expr, src: string, path?: string): Compiled {
  const issues = checkExpr(e, src);
  const first = issues[0];
  if (first !== undefined) {
    throw sceneError(first.code as 'OMNI_SCENE_EXPR_UNKNOWN', first.message, {
      ...(path === undefined ? {} : { path }),
      ...(issues.length > 1 ? { details: { issues: issues.map((i) => i.toJSON()) } } : {}),
    });
  }
  const code = build(e, src, path);
  return (ctx) => {
    let seed: number | undefined;
    const env: Env = {
      ctx,
      noiseSeed: () => {
        seed ??= ctx.rng.fork('omni.noise').uint32();
        return seed;
      },
    };
    return toHost(code(env));
  };
}
