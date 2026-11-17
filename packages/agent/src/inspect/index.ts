/**
 * `@omni/agent/inspect`: the scene inspector without the command line. It is
 * browser-safe (no Node module, no font loader), so the studio's inspector and
 * `omni inspect` read the engine's resolved values through the same code.
 * Load your fonts before calling `at()` on a scene with text.
 */

export {
  blocker,
  describeLayout,
  fmt,
  type InspectOptions,
  inspectJson,
  inspectText,
  short,
  type WhyReport,
  whyReport,
  whyText,
} from './format.ts';
export {
  createInspector,
  type Inspector,
  type NodeState,
  resolveSceneState,
  type SceneState,
} from './resolve.ts';
