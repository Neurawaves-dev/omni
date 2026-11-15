/**
 * @omni/scene: declarative JSON scenes and the safe expression language.
 * A JSON scene mirrors the TS builders one to one and compiles to the same
 * IR; compileScene returns every problem with its JSON path, an
 * OMNI_SCENE_* code and a fix hint. Expressions are parsed by a Pratt parser
 * and run in a small interpreter with whitelisted functions only.
 *
 * Importing this module installs the "omni" expression language in core's
 * default registry (registerScene() does the same for another registry).
 * Pure TypeScript: it runs in Node and browsers. Node file helpers are in
 * @omni/scene/node, narration support in @omni/scene/speech.
 */
import { defaultRegistry, type NodeTypeRegistry } from '@omni/core';
import { OMNI_EXPR_LANGUAGE } from './expr/language.ts';

/** Install the "omni" expression language in a registry (default: core's). */
export function registerScene(registry: NodeTypeRegistry = defaultRegistry): void {
  registry.registerExprLanguage(OMNI_EXPR_LANGUAGE);
}

registerScene();

export { SCENE_ERRORS, type SceneErrorCode, sceneError } from './errors.ts';
export { type BinaryOp, type Expr, stripPositions, type UnaryOp, walk } from './expr/ast.ts';
export { type FnDef, FUNCTIONS, VARIABLES } from './expr/functions.ts';
export { checkExpr } from './expr/interpret.ts';
export { analyzeExpr, compileExpr, OMNI_EXPR_LANGUAGE, OMNI_LANG } from './expr/language.ts';
export { MAX_DEPTH, MAX_SOURCE, parseExpr } from './expr/parser.ts';
export { printExpr, quote } from './expr/printer.ts';
export { Opaque, type Value } from './expr/values.ts';
export {
  type CompileFailure,
  type CompileOptions,
  type CompileResult,
  type CompileSuccess,
  compileScene,
  sceneComposition,
} from './scene/compile.ts';
export {
  type BuilderContext,
  type NarrationKit,
  type NodeBuilder,
  nodeBuilder,
  registerNodeBuilder,
  setNarrationKit,
} from './scene/kit.ts';
export { STRUCTURAL_KEYS } from './scene/nodes.ts';
export { type PrintOptions, printScene, SCENE_SCHEMA_URL, sceneText } from './scene/print.ts';
export { kindSchema, sceneSchema } from './scene/schema.ts';
export { compileSceneText, parseSceneText } from './scene/text.ts';
export type * from './scene/types.ts';
