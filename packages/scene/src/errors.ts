/**
 * Scene errors. Codes are OMNI_SCENE_<NAME>; each has a fix hint and an
 * anchor in docs/agents/errors.md (a test checks both). The compiler returns
 * every problem at once, each with the JSON path of the value at fault.
 */
import { type ErrorInfo, OmniError, type OmniErrorOptions } from '@omni/core';

export const SCENE_ERRORS = {
  OMNI_SCENE_NOT_JSON: {
    summary: 'The scene text is not valid JSON.',
    hint: 'Fix the JSON syntax near the reported line and column: check commas, quotes and brackets.',
  },
  OMNI_SCENE_BAD_FIELD: {
    summary: 'A scene, node, anchor or asset field has the wrong kind of value.',
    hint: 'Give the field the kind of value docs/agents/scene.md lists for it (a number, a string, a list, ...).',
  },
  OMNI_SCENE_MISSING_FIELD: {
    summary: 'A required field is missing.',
    hint: 'Add the field named in the message. A scene needs id, width, height, fps and duration; a node needs type.',
  },
  OMNI_SCENE_UNKNOWN_FIELD: {
    summary: 'A field is not part of the scene format here.',
    hint: 'Check the spelling against docs/agents/scene.md, or move free-form data into `meta`.',
  },
  OMNI_SCENE_UNKNOWN_TYPE: {
    summary: 'No node type with this name is registered.',
    hint: 'Use a registered type (group, rect, ellipse, path, image, text, row, column, stack, grid, ...); omni scene check lists them.',
  },
  OMNI_SCENE_UNKNOWN_PROP: {
    summary: 'A node has a prop its type does not define.',
    hint: 'Use the nearest name the message suggests, or move free-form data into `meta`.',
  },
  OMNI_SCENE_BAD_VALUE: {
    summary: 'A prop value has the wrong kind or is out of range.',
    hint: 'Give the prop a value of the kind its type expects: a number, a color such as "#ff8800", a paint object, a list, ...',
  },
  OMNI_SCENE_BAD_ANIMATION: {
    summary: 'An animation object (tween, spring, keyframes, expr, driver, const) is malformed.',
    hint: 'Write { "kind": "tween", "from": 0, "to": 1, "duration": 0.5 }, { "kind": "spring", ... }, { "kind": "keyframes", "frames": [[0, 0], [1, 100]] } or { "kind": "expr", "src": "..." }.',
  },
  OMNI_SCENE_BAD_TIME: {
    summary: 'A time, window or time operation is invalid.',
    hint: 'Times are seconds or { "anchor": "id" }; windows are [start, end]; time ops are shift, rate, ramp, loop, hold or remap.',
  },
  OMNI_SCENE_BAD_ID: {
    summary: 'A node id has characters that are not allowed.',
    hint: 'Use letters, digits, "_", "-", "." or ":". Leave the id out to get one derived from the node path.',
  },
  OMNI_SCENE_DUPLICATE_ID: {
    summary: 'Two nodes share one id.',
    hint: 'Give each node a unique id, or leave it out.',
  },
  OMNI_SCENE_UNKNOWN_ANCHOR: {
    summary: 'A time or expression names an anchor the scene does not declare.',
    hint: 'Declare it under "anchors" with { "kind": "marker", "ref": "...", "time": 1.2 }, or fix the spelling.',
  },
  OMNI_SCENE_UNRESOLVED_ANCHOR: {
    summary: 'An anchor is used but has no time.',
    hint: 'Give the anchor a "time", or load the narration or beat analysis that resolves it.',
  },
  OMNI_SCENE_UNKNOWN_NODE: {
    summary: 'A reference names a node the scene does not have.',
    hint: 'Use the id of a node in the scene (give the node an "id" first).',
  },
  OMNI_SCENE_UNKNOWN_ASSET: {
    summary: 'A node or audio clip names an asset that "assets" does not define.',
    hint: 'Add it under "assets", for example { "kind": "image", "src": "photo.png" }.',
  },
  OMNI_SCENE_BAD_LAYOUT: {
    summary: 'A node’s `layout` is invalid.',
    hint: 'Use the relations and keys in docs/agents/layout.md.',
  },
  OMNI_SCENE_BAD_AUDIO: {
    summary: 'The scene’s audio graph is invalid.',
    hint: 'Use the node kinds and fields in docs/agents/audio.md; every node needs an id and the graph an output.',
  },
  OMNI_SCENE_NARRATION: {
    summary: 'A narration or cue reference cannot be resolved.',
    hint: 'Load the narration file named under "narrations" (omni scene check does), and name cues as "verb target", for example "show dot".',
  },
  OMNI_SCENE_INVALID: {
    summary: 'The scene compiled to an invalid composition.',
    hint: 'Fix the value at the reported path; the original code in details.source names the package that found it.',
  },
  OMNI_SCENE_UNPRINTABLE: {
    summary: 'A composition cannot be written as a JSON scene.',
    hint: 'Replace TS function expressions with { "kind": "expr", "src": "..." } in the Omni expression language, then print again.',
  },
  OMNI_SCENE_EXPR_SYNTAX: {
    summary: 'An expression has a syntax error.',
    hint: 'Check the expression at the reported column: operators are + - * / % ^ < <= > >= == != && || !, calls are name(a, b), lists are [a, b].',
  },
  OMNI_SCENE_EXPR_UNKNOWN: {
    summary: 'An expression uses a name that is not a known variable or function.',
    hint: 'Variables: t, time, frame, fps, duration, width, height, PI, TAU. Functions are listed in docs/agents/scene.md; there is no member access.',
  },
  OMNI_SCENE_EXPR_ARITY: {
    summary: 'A function in an expression got the wrong number of arguments.',
    hint: 'Pass the arguments the function takes, for example lerp(a, b, u) or clamp(x, lo, hi).',
  },
  OMNI_SCENE_EXPR_TYPE: {
    summary: 'An expression applied an operator or function to the wrong kind of value while evaluating.',
    hint: 'Arithmetic takes numbers and lists of numbers, && || ! and if() take booleans; use fixed(x, digits) to turn a number into text.',
  },
} as const satisfies Record<string, ErrorInfo>;

export type SceneErrorCode = keyof typeof SCENE_ERRORS;

/** An OmniError with a scene code and its default hint. */
export function sceneError(code: SceneErrorCode, message: string, options: OmniErrorOptions = {}): OmniError {
  return new OmniError(code, message, { ...options, hint: options.hint ?? SCENE_ERRORS[code].hint });
}
