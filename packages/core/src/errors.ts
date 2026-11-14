/**
 * Omni errors. Every error has a stable code `OMNI_<AREA>_<NAME>`, a message,
 * a fix hint and an anchor in `docs/agents/errors.md`.
 */

export type ErrorInfo = { summary: string; hint: string };

/** Every error code raised by @omni/core, with a summary and a default fix hint. */
export const CORE_ERRORS = {
  OMNI_CORE_INVALID_IR: {
    summary: 'The composition IR is malformed.',
    hint: 'Build the composition with the TS builders, or fix the field named in the message.',
  },
  OMNI_CORE_IR_VERSION: {
    summary: 'The IR declares an irVersion this engine does not know.',
    hint: 'Use irVersion 1, or upgrade @omni/core.',
  },
  OMNI_CORE_PARSE: {
    summary: 'The text is not valid JSON.',
    hint: 'Pass the exact output of serialize(), or check the JSON syntax near the reported position.',
  },
  OMNI_CORE_NOT_SERIALIZABLE: {
    summary: 'A value cannot be written as canonical JSON.',
    hint: 'Use only null, booleans, finite numbers, strings, arrays and plain objects. Put functions only in expression props.',
  },
  OMNI_CORE_BAD_ID: {
    summary: 'A node id has characters that are not allowed.',
    hint: 'Use letters, digits, "_", "-", "." or ":". The "/" is reserved for ids derived from paths.',
  },
  OMNI_CORE_DUPLICATE_ID: {
    summary: 'Two nodes share one id.',
    hint: 'Give each node a unique id, or leave it out to get an id derived from its path.',
  },
  OMNI_CORE_UNKNOWN_NODE: {
    summary: 'A node id is referenced but not defined.',
    hint: 'Check the spelling, or add the node to the composition.',
  },
  OMNI_CORE_UNKNOWN_NODE_TYPE: {
    summary: 'No node type with this name is registered.',
    hint: 'Use a built-in type (group, rect, ellipse, path, image), or import the package that registers the type before evaluating.',
  },
  OMNI_CORE_DUPLICATE_NODE_TYPE: {
    summary: 'A node type name is registered twice with different definitions.',
    hint: 'Pick a unique type name, for example with a pack prefix such as "chart.bar".',
  },
  OMNI_CORE_UNKNOWN_PROP: {
    summary: 'A node has a prop its type does not define.',
    hint: 'Check the spelling against the node type, or move free-form data into `meta`.',
  },
  OMNI_CORE_BAD_VALUE: {
    summary: 'A prop value has the wrong type or is out of range.',
    hint: 'Give the prop a value of the kind its node type expects.',
  },
  OMNI_CORE_BAD_COLOR: {
    summary: 'A color string could not be parsed.',
    hint: 'Use #rgb, #rrggbb, #rrggbbaa, rgb(), hsl(), oklch(), a CSS color name, or [r, g, b, a] with 0..1 channels.',
  },
  OMNI_CORE_BAD_EASING: {
    summary: 'An easing is unknown or has invalid parameters.',
    hint: 'Use a named easing such as "cubic-out", or { name: "cubic-bezier", points: [x1, y1, x2, y2] } with x1 and x2 in 0..1.',
  },
  OMNI_CORE_BAD_TIME: {
    summary: 'A time value is not a finite number, or a time operation is invalid.',
    hint: 'Pass times in seconds as finite numbers, and give loops a positive period.',
  },
  OMNI_CORE_UNKNOWN_ANCHOR: {
    summary: 'A time reference names an anchor that the composition does not declare.',
    hint: 'Declare the anchor in composition.anchors, or fix the spelling.',
  },
  OMNI_CORE_UNRESOLVED_ANCHOR: {
    summary: 'A time reference uses an anchor that has no time yet.',
    hint: 'Resolve anchors first (resolveAnchors with a resolver for its kind, for example speech alignment for words), or give the anchor a time.',
  },
  OMNI_CORE_ANCHOR_SCOPE: {
    summary: 'An anchor is used outside the timeline it belongs to.',
    hint: 'Use a scoped anchor only on its scope node or inside it.',
  },
  OMNI_CORE_UNKNOWN_ASSET: {
    summary: 'A node references an asset id that composition.assets does not define.',
    hint: 'Add the asset to composition.assets, or fix the id.',
  },
  OMNI_CORE_ASSET_SIZE: {
    summary: 'An image has no size: neither the node nor its asset gives width and height.',
    hint: 'Set width and height on the image node, or on the asset.',
  },
  OMNI_CORE_EXPR_UNBOUND: {
    summary: 'A TypeScript expression has no function attached, usually because the IR was parsed from JSON.',
    hint: 'Run the TS module that built the composition, or replace the expression with keyframes or the JSON expression language.',
  },
  OMNI_CORE_EXPR_LANG: {
    summary: 'An expression uses a language this engine cannot run.',
    hint: 'Use a TS function, or install the package that provides the expression language.',
  },
  OMNI_CORE_EXPR_THROW: {
    summary: 'An expression threw while evaluating.',
    hint: 'Fix the expression. It receives ctx with t, frame, fps, props, anchors, rng and theme.',
  },
  OMNI_CORE_EXPR_CYCLE: {
    summary: 'Expressions read each other in a cycle.',
    hint: 'Break the cycle: one prop in the loop must not read the others.',
  },
  OMNI_CORE_NEST_CONFLICT: {
    summary: 'A nested composition defines an asset that clashes with the outer composition.',
    hint: 'Rename the asset in one of the compositions.',
  },
  OMNI_CORE_IMPURE: {
    summary: 'Frame code read the wall clock, used unseeded randomness or scheduled a timer.',
    hint: 'Use ctx.t or ctx.frame for time and ctx.rng for randomness. Frame code must be a pure function of the IR and t.',
  },
} as const satisfies Record<string, ErrorInfo>;

export type CoreErrorCode = keyof typeof CORE_ERRORS;

/** Path of the error catalog, relative to the repo root. */
export const ERRORS_DOC = 'docs/agents/errors.md';

/** The anchor of an error code in docs/agents/errors.md, as GitHub renders headings. */
export function errorDocAnchor(code: string): string {
  return `${ERRORS_DOC}#${code.toLowerCase()}`;
}

export type OmniErrorOptions = {
  hint?: string;
  /** Where the problem is, for example `nodes.card.props.x`. */
  path?: string;
  details?: Record<string, unknown>;
  cause?: unknown;
};

export type OmniErrorJson = {
  code: string;
  message: string;
  hint: string;
  docAnchor: string;
  path?: string;
  details?: Record<string, unknown>;
};

export class OmniError extends Error {
  readonly code: string;
  readonly hint: string;
  readonly docAnchor: string;
  readonly path: string | undefined;
  readonly details: Record<string, unknown> | undefined;

  constructor(code: string, message: string, options: OmniErrorOptions = {}) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = 'OmniError';
    this.code = code;
    const known = (CORE_ERRORS as Record<string, ErrorInfo>)[code];
    this.hint = options.hint ?? known?.hint ?? '';
    this.docAnchor = errorDocAnchor(code);
    this.path = options.path;
    this.details = options.details;
  }

  toJSON(): OmniErrorJson {
    const json: OmniErrorJson = {
      code: this.code,
      message: this.message,
      hint: this.hint,
      docAnchor: this.docAnchor,
    };
    if (this.path !== undefined) json.path = this.path;
    if (this.details !== undefined) json.details = this.details;
    return json;
  }

  override toString(): string {
    const where = this.path === undefined ? '' : ` (at ${this.path})`;
    return `${this.code}: ${this.message}${where}\nHint: ${this.hint}\nSee ${this.docAnchor}`;
  }
}

export function isOmniError(value: unknown): value is OmniError {
  return value instanceof OmniError;
}

/** Shorthand for throwing a core error with its default hint. */
export function fail(code: CoreErrorCode, message: string, options?: OmniErrorOptions): never {
  throw new OmniError(code, message, options);
}

/** The closest candidate by edit distance, for "did you mean" hints. */
export function closest(word: string, candidates: Iterable<string>): string | undefined {
  let best: string | undefined;
  let bestScore = Number.POSITIVE_INFINITY;
  for (const candidate of candidates) {
    const score = editDistance(word, candidate);
    if (score < bestScore) {
      best = candidate;
      bestScore = score;
    }
  }
  if (best === undefined) return undefined;
  return bestScore <= Math.max(2, Math.floor(word.length / 3)) ? best : undefined;
}

function editDistance(a: string, b: string): number {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let previous = row[0] ?? 0;
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const current = row[j] ?? 0;
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      row[j] = Math.min(current + 1, (row[j - 1] ?? 0) + 1, previous + cost);
      previous = current;
    }
  }
  return row[b.length] ?? 0;
}

export function didYouMean(word: string, candidates: Iterable<string>): string {
  const match = closest(word, candidates);
  return match === undefined ? '' : ` Did you mean "${match}"?`;
}
