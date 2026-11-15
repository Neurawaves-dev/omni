/**
 * The scene's JSON Schema. `schema/scene.schema.json` is generated from the
 * TS types in types.ts; sceneSchema(registry) narrows its generic node to one
 * definition per registered node type, with each prop's kind taken from the
 * registry, so tools and models get exact props for packs registered later.
 */
import { defaultRegistry, type NodeTypeRegistry, type PropKind } from '@omni/core';
import base from '../../schema/scene.schema.json' with { type: 'json' };
import { nodeBuilder } from './kit.ts';
import { STRUCTURAL_KEYS } from './nodes.ts';

type Schema = Record<string, unknown>;

const COLOR: Schema = {
  anyOf: [
    { type: 'string', description: '#rgb, #rrggbb, #rrggbbaa, rgb(), hsl(), oklch() or a CSS name' },
    { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 4 },
  ],
};

/** The JSON Schema of a constant value of a prop kind. */
export function kindSchema(kind: PropKind, nullable: boolean): Schema {
  let schema: Schema;
  switch (kind.kind) {
    case 'number':
      schema = {
        type: 'number',
        ...(kind.min === undefined ? {} : { minimum: kind.min }),
        ...(kind.max === undefined ? {} : { maximum: kind.max }),
      };
      break;
    case 'bool':
      schema = { type: 'boolean' };
      break;
    case 'string':
      schema = { type: 'string' };
      break;
    case 'enum':
      schema = { enum: [...kind.values] };
      break;
    case 'color':
      schema = COLOR;
      break;
    case 'paint':
      return { anyOf: [COLOR, { type: 'object', required: ['type'] }, { type: 'null' }] };
    case 'numbers':
      schema = { type: 'array', items: { type: 'number' } };
      break;
    case 'radius':
      schema = { anyOf: [{ type: 'number' }, { type: 'array', items: { type: 'number' }, minItems: 4, maxItems: 4 }] };
      break;
    case 'clip':
      return { anyOf: [{ type: 'object', required: ['shape'] }, { type: 'null' }] };
    case 'json':
      return {};
  }
  return nullable ? { anyOf: [schema, { type: 'null' }] } : schema;
}

const ANIMATIONS = ['SceneTween', 'SceneSpring', 'SceneKeyframes', 'SceneExpr', 'SceneDriver', 'SceneConst'].map(
  (name) => ({
    $ref: `#/definitions/${name}`,
  }),
);

/** The scene schema with one node definition per type registered in `registry`. */
export function sceneSchema(registry: NodeTypeRegistry = defaultRegistry): Schema {
  const schema = structuredClone(base) as Schema & { definitions: Record<string, Schema> };
  const generic = schema.definitions.SceneNode as Schema & { properties: Record<string, Schema> };
  const nodes: Schema[] = [];
  for (const type of registry.types()) {
    const def = registry.require(type);
    const properties: Record<string, Schema> = {};
    for (const key of STRUCTURAL_KEYS) {
      if (key !== 'type' && generic.properties[key] !== undefined) properties[key] = generic.properties[key];
    }
    properties.type = { const: type, ...(def.def.doc === undefined ? {} : { description: def.def.doc }) };
    for (const [name, prop] of Object.entries(def.props)) {
      properties[name] = {
        anyOf: [kindSchema(prop.type, prop.nullable === true), ...ANIMATIONS],
        ...(prop.doc === undefined ? {} : { description: prop.doc }),
      };
    }
    for (const key of nodeBuilder(type)?.keys ?? []) properties[key] = {};
    const name = `Node_${type.replace(/[^a-z0-9]/g, '_')}`;
    schema.definitions[name] = { type: 'object', properties, required: ['type'], additionalProperties: false };
    nodes.push({ $ref: `#/definitions/${name}` });
  }
  schema.definitions.SceneNode = { anyOf: nodes };
  return schema;
}
