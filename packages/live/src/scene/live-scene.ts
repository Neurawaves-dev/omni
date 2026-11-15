/**
 * The live scene: a composition that grows during a session. Every change is
 * a JSON mutation stamped with its session time (seconds on the audio clock
 * since start), and every change is itself timed: a cue that shows a node
 * adds opacity keyframes that start at the cue's word, so evaluate(t) of the
 * current IR is the scene as it looked at any t of the session, and the
 * mutation log replays to the same IR (R15.5). Live values bound to props
 * (R15.4) are driver streams with smoothing. Browser-safe.
 */
import {
  type AssetRef,
  type Composition,
  type DriverSamples,
  defaultRegistry,
  type Easing,
  type Json,
  type Keyframe,
  type Node,
  type NodeTypeRegistry,
  type Prop,
  validateComposition,
} from '@omni/core';
import { liveError } from '../errors.ts';

/** A node to add, in IR form: props are constants or core animation objects. */
export type NodeInput = { id: string; type: string; parent?: string; props?: Record<string, Prop> };

export type Mutation =
  /** Add a node, hidden before `at` (its window starts there). */
  | { op: 'add'; at: number; node: NodeInput }
  /** Animate a prop from its value at `at` to `to` over `duration` seconds. */
  | { op: 'animate'; at: number; id: string; prop: string; to: Json; duration: number; easing?: Easing }
  /** Keyframes relative to `at`: [[offset, value, easing?], ...]. The first value starts at `at`. */
  | { op: 'keyframes'; at: number; id: string; prop: string; frames: [number, Json, Easing?][] }
  /** Declare an asset (an image a cue needs). */
  | { op: 'asset'; at: number; id: string; asset: AssetRef }
  /** Bind a prop to a live value stream. */
  | { op: 'bind'; at: number; id: string; prop: string; source: string; default: Json; smoothing?: number };

export type LogEntry = { at: number; mutation: Mutation };

export type LiveSceneOptions = {
  /** The scene at time 0, built with core's composition() (or parsed IR). Its duration is replaced by maxDuration. */
  base: Composition;
  /** Longest session in seconds. Default 3600. */
  maxDuration?: number;
  registry?: NodeTypeRegistry;
  /** Theme tokens for the model's prompt card, for example { accent: '#f59e0b' }. */
  theme?: Record<string, Json>;
};

type Binding = { source: string; prop: string; id: string; smoothing: number };
type Stream = { times: number[]; values: Json[]; target: Json; last: { at: number; value: Json } | null; tau: number };

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isAnimation = (p: Prop): boolean => isObject(p) && typeof p.kind === 'string';

/** The value of keyframes at t: held outside, linear between numbers (lists of numbers element-wise), held otherwise. */
export function framesValue(frames: readonly Keyframe[], t: number, base: Json): Json {
  if (frames.length === 0) return base;
  let i = -1;
  for (let k = 0; k < frames.length; k++) if ((frames[k]?.at as number) <= t) i = k;
  if (i < 0) return frames[0]?.value ?? base;
  const a = frames[i] as Keyframe;
  const b = frames[i + 1];
  if (b === undefined) return a.value;
  const ta = a.at as number;
  const tb = b.at as number;
  const u = tb > ta ? (t - ta) / (tb - ta) : 1;
  const mixOne = (x: Json, y: Json): Json | undefined =>
    typeof x === 'number' && typeof y === 'number' ? x + (y - x) * u : undefined;
  const one = mixOne(a.value, b.value);
  if (one !== undefined) return one;
  if (Array.isArray(a.value) && Array.isArray(b.value) && a.value.length === b.value.length) {
    const out = a.value.map((x, k) => mixOne(x, (b.value as Json[])[k] as Json));
    if (out.every((v) => v !== undefined)) return out as Json;
  }
  return u >= 1 ? b.value : a.value;
}

export class LiveScene {
  readonly maxDuration: number;
  readonly registry: NodeTypeRegistry;
  readonly theme: Record<string, Json>;
  readonly base: Composition;
  #ir: Composition;
  #version = 0;
  readonly #log: LogEntry[] = [];
  /** Keyframes in session time per node and prop, for props changed live. */
  readonly #frames = new Map<string, Map<string, Keyframe[]>>();
  readonly #bindings = new Map<string, Binding>();
  readonly #streams = new Map<string, Stream>();
  readonly #listeners = new Set<(version: number) => void>();

  constructor(options: LiveSceneOptions) {
    this.maxDuration = options.maxDuration ?? 3600;
    this.registry = options.registry ?? defaultRegistry;
    this.theme = options.theme ?? {};
    const fps = options.base.fps;
    this.base = options.base;
    this.#ir = {
      ...options.base,
      durationFrames: Math.round((this.maxDuration * fps.num) / fps.den),
      nodes: { ...options.base.nodes },
      assets: { ...options.base.assets },
    };
  }

  /** The current composition. A new object after every change, so callers can compare by identity. */
  get ir(): Composition {
    return this.#ir;
  }

  get version(): number {
    return this.#version;
  }

  /** Every mutation applied, in order. */
  get log(): readonly LogEntry[] {
    return this.#log;
  }

  /** Driver samples of every bound stream, for evaluate(t, { drivers }). */
  get drivers(): Record<string, DriverSamples> {
    const out: Record<string, DriverSamples> = {};
    for (const [source, s] of this.#streams) out[source] = { times: s.times, values: s.values };
    return out;
  }

  /** Bound props: node id and prop by source. */
  get bindings(): readonly Binding[] {
    return [...this.#bindings.values()];
  }

  has(id: string): boolean {
    return id in this.#ir.nodes;
  }

  node(id: string): Node | undefined {
    return this.#ir.nodes[id];
  }

  /** Called with the new version after each change (mutations and fed values). */
  onChange(listener: (version: number) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /** The value a prop has at session time t (live keyframes, else its constant, else the type's default). */
  valueAt(id: string, prop: string, t: number): Json {
    const node = this.#ir.nodes[id];
    if (node === undefined) throw liveError('OMNI_LIVE_SCENE', `There is no node "${id}".`, { path: `nodes.${id}` });
    const frames = this.#frames.get(id)?.get(prop);
    const authored = node.props[prop];
    const def = this.registry.get(node.type)?.props[prop]?.default ?? null;
    if (frames !== undefined) return framesValue(frames, t, def as Json);
    if (authored === undefined) return def as Json;
    if (isObject(authored) && authored.kind === 'const') return authored.value as Json;
    if (isObject(authored) && authored.kind === 'keyframes') {
      return framesValue(authored.frames as Keyframe[], t, def as Json);
    }
    if (isAnimation(authored)) return def as Json;
    return authored as Json;
  }

  /** Apply a mutation; it is checked against the node types first and the scene is unchanged on error. */
  apply(mutation: Mutation): void {
    const nodes = { ...this.#ir.nodes };
    const assets = { ...this.#ir.assets };
    const touched: [string, string, Keyframe[]][] = [];
    const m = mutation;
    const at = m.at;
    if (!(Number.isFinite(at) && at >= 0)) {
      throw liveError('OMNI_LIVE_SCENE', `A mutation needs a session time of 0 or more, got ${String(at)}.`);
    }
    const nodeOf = (id: string): Node => {
      const n = nodes[id];
      if (n === undefined) {
        throw liveError('OMNI_LIVE_SCENE', `There is no node "${id}".`, {
          path: `nodes.${id}`,
          details: { nodes: Object.keys(nodes) },
        });
      }
      return n;
    };
    const setFrames = (id: string, prop: string, frames: Keyframe[]) => {
      const n = nodeOf(id);
      if (!(prop in (this.registry.get(n.type)?.props ?? {}))) {
        throw liveError('OMNI_LIVE_SCENE', `Node "${id}" (${n.type}) has no prop "${prop}".`, {
          path: `nodes.${id}.props.${prop}`,
        });
      }
      const authored = n.props[prop];
      if (authored !== undefined && isAnimation(authored)) {
        const kind = (authored as { kind: string }).kind;
        if (kind !== 'keyframes' && kind !== 'const' && !this.#frames.get(id)?.has(prop)) {
          throw liveError(
            'OMNI_LIVE_SCENE',
            `Prop "${prop}" of "${id}" is a ${kind} in the base scene; live cues change constants and keyframes only.`,
            {
              path: `nodes.${id}.props.${prop}`,
            },
          );
        }
      }
      nodes[id] = { ...n, props: { ...n.props, [prop]: { kind: 'keyframes', frames } } };
      touched.push([id, prop, frames]);
    };
    const history = (id: string, prop: string): Keyframe[] => {
      const own = this.#frames.get(id)?.get(prop);
      if (own !== undefined) return own;
      const authored = nodes[id]?.props[prop];
      if (isObject(authored) && authored.kind === 'keyframes') return [...(authored.frames as Keyframe[])];
      return [];
    };
    /** Frames up to t, plus a frame holding the value at t, so a new change starts from what was on screen. */
    const startAt = (id: string, prop: string, t: number): Keyframe[] => {
      const value = this.valueAtIn(nodes, id, prop, t);
      const kept = history(id, prop).filter((f) => (f.at as number) < t);
      if (kept.length === 0)
        return [
          { at: 0, value },
          { at: t, value },
        ];
      return [...kept, { at: t, value }];
    };

    switch (m.op) {
      case 'add': {
        const input = m.node;
        if (input.id in nodes) {
          throw liveError('OMNI_LIVE_SCENE', `A node "${input.id}" already exists.`, { path: `nodes.${input.id}` });
        }
        const parentId = input.parent ?? this.#ir.root;
        const parent = nodeOf(parentId);
        nodes[parentId] = { ...parent, children: [...parent.children, input.id] };
        nodes[input.id] = {
          id: input.id,
          type: input.type,
          parent: parentId,
          children: [],
          props: { ...(input.props ?? {}) },
          window: [at, this.maxDuration],
        };
        break;
      }
      case 'animate': {
        const frames = startAt(m.id, m.prop, at);
        frames.push({
          at: at + Math.max(0, m.duration),
          value: m.to,
          ...(m.easing === undefined ? {} : { easing: m.easing }),
        });
        setFrames(m.id, m.prop, frames);
        break;
      }
      case 'keyframes': {
        const frames = startAt(m.id, m.prop, at);
        for (const [offset, value, easing] of m.frames) {
          frames.push({ at: at + Math.max(0, offset), value, ...(easing === undefined ? {} : { easing }) });
        }
        setFrames(m.id, m.prop, frames);
        break;
      }
      case 'asset':
        assets[m.id] = m.asset;
        break;
      case 'bind': {
        const n = nodeOf(m.id);
        if (!(m.prop in (this.registry.get(n.type)?.props ?? {}))) {
          throw liveError('OMNI_LIVE_SCENE', `Node "${m.id}" (${n.type}) has no prop "${m.prop}".`);
        }
        nodes[m.id] = {
          ...n,
          props: { ...n.props, [m.prop]: { kind: 'driver', source: m.source, default: m.default } },
        };
        break;
      }
    }
    const next: Composition = { ...this.#ir, nodes, assets };
    const problems = validateComposition(next, { registry: this.registry });
    if (problems.length > 0) {
      const first = problems[0];
      throw liveError('OMNI_LIVE_SCENE', `The change is invalid: ${first?.message ?? 'unknown problem'}`, {
        ...(first === undefined ? {} : { cause: first }),
        details: { problems: problems.map((p) => p.message), mutation: m as unknown as Json },
      });
    }
    for (const [id, prop, frames] of touched) {
      let byProp = this.#frames.get(id);
      if (byProp === undefined) {
        byProp = new Map();
        this.#frames.set(id, byProp);
      }
      byProp.set(prop, frames);
    }
    if (m.op === 'bind') {
      this.#bindings.set(m.source, { source: m.source, id: m.id, prop: m.prop, smoothing: m.smoothing ?? 0 });
      this.#streams.set(m.source, { times: [], values: [], target: m.default, last: null, tau: m.smoothing ?? 0 });
    }
    this.#ir = next;
    this.#log.push({ at, mutation: m });
    this.#changed();
  }

  /**
   * Feed a value to a bound stream at session time `at`. With smoothing τ the
   * shown value moves toward it as v(t) = target + (v0 - target)·e^(-(t-at)/τ),
   * sampled at 60 Hz for 5τ, so drawing stays smooth between sparse inputs.
   * Times must not decrease.
   */
  feed(source: string, value: Json, at: number): void {
    const s = this.#streams.get(source);
    if (s === undefined) {
      throw liveError('OMNI_LIVE_SCENE', `No prop is bound to "${source}".`, {
        details: { sources: [...this.#streams.keys()] },
      });
    }
    if (s.last !== null && at < s.last.at) {
      throw liveError('OMNI_LIVE_SCENE', `Values for "${source}" must come in time order (${at} < ${s.last.at}).`);
    }
    // Drop the planned approach after `at`, and start from what is shown at `at`.
    let cut = s.times.length;
    while (cut > 0 && (s.times[cut - 1] as number) > at) cut--;
    const shown = cut > 0 ? (s.values[cut - 1] as Json) : null;
    s.times.length = cut;
    s.values.length = cut;
    const from = typeof shown === 'number' ? shown : null;
    if (s.tau > 0 && typeof value === 'number' && from !== null) {
      const step = 1 / 60;
      const steps = Math.ceil((5 * s.tau) / step);
      for (let k = 0; k <= steps; k++) {
        const t = at + k * step;
        s.times.push(t);
        s.values.push(k === steps ? value : value + (from - value) * Math.exp(-(t - at) / s.tau));
      }
    } else {
      s.times.push(at);
      s.values.push(value);
    }
    s.target = value;
    s.last = { at, value };
    this.#changed();
  }

  /** The last value fed to a stream (what the screen settles on). */
  latest(source: string): Json | undefined {
    return this.#streams.get(source)?.target;
  }

  valueAtIn(nodes: Record<string, Node>, id: string, prop: string, t: number): Json {
    const saved = this.#ir;
    this.#ir = { ...saved, nodes };
    try {
      return this.valueAt(id, prop, t);
    } finally {
      this.#ir = saved;
    }
  }

  #changed(): void {
    this.#version++;
    for (const l of [...this.#listeners]) l(this.#version);
  }
}

/** A live scene from a base composition. */
export function liveScene(options: LiveSceneOptions): LiveScene {
  return new LiveScene(options);
}
