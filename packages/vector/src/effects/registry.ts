/**
 * The effect registry and the node types made from it. Every effect `name`
 * gives two node types, with one prop per uniform (so uniforms animate like
 * any prop):
 * - `fx.<name>`: applies the effect to the node's children, as one layer.
 * - `adjust.<name>`: an adjustment layer; applies the effect to everything
 *   drawn before it in the same parent (its earlier siblings and the
 *   parent's own drawing), inside its `region` (default: everywhere), mixed
 *   in by its `opacity`. It draws nothing itself and ignores its children.
 */
import {
  BOOL,
  type ClipShape,
  COMMON_PROPS,
  type Color,
  defaultRegistry,
  type Json,
  type NodeTypeDef,
  type NodeTypeRegistry,
  NUMBER,
  OmniError,
  type PropDef,
  type ScopeContext,
  STRING,
} from '@omni/core';
import { vectorError } from '../errors.ts';
import { assetKey } from '../resources.ts';
import { BUILTIN_EFFECTS } from './builtin.ts';
import type { EffectDef, EffectValues, Uniform } from './types.ts';

const NAME = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;
const UNIFORM = /^[a-zA-Z][a-zA-Z0-9_]*$/;
const RESERVED_PROPS = new Set([...Object.keys(COMMON_PROPS), 'clip', 'region']);

const effects = new Map<string, EffectDef>();
const made = new Map<EffectDef, [NodeTypeDef, NodeTypeDef]>();
const registries = new Set<NodeTypeRegistry>();

/** What an effect scope's op data holds. */
export type EffectData = {
  effect: string;
  values: EffectValues;
  /** Composition size, for effects that work on the frame. */
  size: [number, number];
  /** Content keys of the effect's assets, by prop name. */
  res: Record<string, string>;
};

/** What an adjustment layer's op data holds. */
export type AdjustData = {
  fx: EffectData;
  /** Where the effect applies, in the region node's local space, with its world matrix; null for everywhere. */
  region: (ClipShape & { matrix: number[] }) | null;
  /** How much of the effect shows: the node's opacity. */
  mix: number;
  size: [number, number];
};

export function effectDef(name: string): EffectDef {
  const def = effects.get(name);
  if (def === undefined) {
    throw vectorError(
      'OMNI_VECTOR_UNKNOWN_EFFECT',
      `No effect "${name}" is registered. Known: ${[...effects.keys()].sort().join(', ')}.`,
    );
  }
  return def;
}

export function effectNames(): string[] {
  return [...effects.keys()].sort();
}

function uniformProp(name: string, u: Uniform): PropDef {
  const doc = u.doc;
  switch (u.type) {
    case 'float':
      return {
        type:
          u.min === undefined && u.max === undefined
            ? NUMBER
            : {
                kind: 'number',
                ...(u.min === undefined ? {} : { min: u.min }),
                ...(u.max === undefined ? {} : { max: u.max }),
              },
        default: u.default,
        ...(doc === undefined ? {} : { doc }),
      };
    case 'vec2':
      return { type: { kind: 'numbers' }, default: [...u.default], doc: doc ?? `${name}: [x, y].` };
    case 'color':
      return { type: { kind: 'color' }, default: u.default as Json, ...(doc === undefined ? {} : { doc }) };
    case 'bool':
      return { type: BOOL, default: u.default, ...(doc === undefined ? {} : { doc }) };
  }
}

function valuesOf(def: EffectDef, ctx: ScopeContext): EffectValues {
  const out: Record<string, number | readonly number[]> = {};
  for (const [name, u] of Object.entries(def.uniforms)) {
    const value = ctx.props[name];
    switch (u.type) {
      case 'float':
        out[name] = value as number;
        break;
      case 'bool':
        out[name] = value === true ? 1 : 0;
        break;
      case 'vec2': {
        const v = value as number[];
        if (!Array.isArray(v) || v.length !== 2) {
          throw new OmniError('OMNI_CORE_BAD_VALUE', `Prop "${name}" of "${ctx.id}" must be [x, y].`, {
            path: `nodes.${ctx.id}.props.${name}`,
          });
        }
        out[name] = [v[0] as number, v[1] as number];
        break;
      }
      case 'color':
        out[name] = [...(value as Color)];
        break;
    }
  }
  return out;
}

function effectData(def: EffectDef, ctx: ScopeContext): EffectData {
  const res: Record<string, string> = {};
  if ('assets' in def && def.assets !== undefined) {
    for (const prop of Object.keys(def.assets)) {
      const id = ctx.props[prop] as string;
      if (id === '') {
        throw new OmniError(
          'OMNI_CORE_BAD_VALUE',
          `Node "${ctx.id}" needs the "${prop}" prop: an id in composition.assets.`,
          {
            path: `nodes.${ctx.id}.props.${prop}`,
          },
        );
      }
      res[prop] = assetKey(ctx.asset(id).src, ctx.id);
    }
  }
  return { effect: def.name, values: valuesOf(def, ctx), size: [ctx.width, ctx.height], res };
}

function nodeTypes(def: EffectDef): [NodeTypeDef, NodeTypeDef] {
  const known = made.get(def);
  if (known !== undefined) return known;
  const types = buildNodeTypes(def);
  made.set(def, types);
  return types;
}

function buildNodeTypes(def: EffectDef): [NodeTypeDef, NodeTypeDef] {
  const props: Record<string, PropDef> = {};
  for (const [name, u] of Object.entries(def.uniforms)) props[name] = uniformProp(name, u);
  if ('assets' in def && def.assets !== undefined) {
    for (const [name, kind] of Object.entries(def.assets)) {
      props[name] = { type: STRING, default: '', doc: `An id in composition.assets of kind "${kind}".` };
    }
  }
  const fx: NodeTypeDef = {
    type: `fx.${def.name}`,
    doc: `${def.doc ?? def.name} Applies to the node's children as one layer.`,
    props: { ...props, clip: { type: { kind: 'clip' }, default: null, doc: 'Clip shape in local pixels, or null.' } },
    scope: (ctx) => ({ kind: 'effect', data: effectData(def, ctx) as unknown as Json }),
  };
  const adjust: NodeTypeDef = {
    type: `adjust.${def.name}`,
    doc: `${def.doc ?? def.name} As an adjustment layer: applies to everything drawn before it in the same parent, inside \`region\`; \`opacity\` mixes it in.`,
    props: {
      ...props,
      region: {
        type: { kind: 'clip' },
        default: null,
        doc: 'Where the effect applies, in this node\u2019s local pixels; null for the whole frame.',
      },
    },
    scope: (ctx) => {
      const region = ctx.props.region as ClipShape | null;
      const data: AdjustData = {
        fx: effectData(def, ctx),
        region: region === null ? null : ({ ...region, matrix: [...ctx.matrix] } as AdjustData['region']),
        mix: ctx.opacity,
        size: [ctx.width, ctx.height],
      };
      return { kind: 'adjust', data: data as unknown as Json, mode: 'below' };
    },
  };
  return [fx, adjust];
}

/** Register the node types of every effect in `registry` (and in each registry given before when effects are added later). */
export function registerEffectNodes(registry: NodeTypeRegistry = defaultRegistry): void {
  registries.add(registry);
  for (const def of effects.values()) for (const type of nodeTypes(def)) registry.register(type);
}

function validate(def: EffectDef): void {
  if (!NAME.test(def.name)) {
    throw vectorError(
      'OMNI_VECTOR_BAD_EFFECT',
      `Effect name "${def.name}" is not valid: use lower case letters and digits with hyphens.`,
    );
  }
  const names = [
    ...Object.keys(def.uniforms),
    ...('assets' in def && def.assets !== undefined ? Object.keys(def.assets) : []),
  ];
  for (const name of names) {
    if (!UNIFORM.test(name) || name.startsWith('u_') || RESERVED_PROPS.has(name)) {
      throw vectorError(
        'OMNI_VECTOR_BAD_EFFECT',
        `Effect "${def.name}": "${name}" cannot be a uniform or asset name (it is invalid, starts with "u_", or is a common prop).`,
      );
    }
  }
  if ('sksl' in def && !/uniform\s+shader\s+src\s*;/.test(def.sksl)) {
    throw vectorError(
      'OMNI_VECTOR_BAD_EFFECT',
      `Effect "${def.name}": the SkSL must declare \`uniform shader src;\` to read the content.`,
    );
  }
}

/**
 * Register an effect (see ShaderEffect and NativeEffect) and add its `fx.<name>` and `adjust.<name>` node types
 * to the registries already set up. The same definition again is a no-op.
 */
export function registerEffect(def: EffectDef): void {
  const existing = effects.get(def.name);
  if (existing === def) return;
  if (existing !== undefined) {
    throw vectorError(
      'OMNI_VECTOR_DUPLICATE_EFFECT',
      `Effect "${def.name}" is already registered with a different definition.`,
    );
  }
  validate(def);
  effects.set(def.name, def);
  for (const registry of registries) for (const type of nodeTypes(def)) registry.register(type);
}

for (const def of BUILTIN_EFFECTS) registerEffect(def);
