/**
 * The `lottie` node: a Lottie (Bodymovin) animation played by Skottie,
 * seeked to the `frame` prop on every draw, so any time gives the same
 * pixels. Skottie in CanvasKit draws shapes, gradients, masks, mattes and
 * trim paths; it cannot show text (no fonts are given to it) or images.
 */
import {
  type AssetRef,
  type Composition,
  type CustomOp,
  type ExprFn,
  type Json,
  NON_NEGATIVE,
  type NodeTypeDef,
  NUMBER,
  STRING,
} from '@omni/core';
import type { CustomDrawer, DrawEnv } from '@omni/render';
import type { CanvasKit, ManagedSkottieAnimation } from 'canvaskit-wasm';
import { vectorError } from './errors.ts';
import { assetBytes, assetKey, dataAsset } from './resources.ts';

/** What a Lottie file declares about itself. */
export type LottieInfo = {
  width: number;
  height: number;
  /** The animation's own frame rate. */
  fps: number;
  /** Frames from the first to the last: `op - ip`. */
  frames: number;
  /** Seconds at the animation's own rate. */
  duration: number;
};

/** Read the header of a Lottie JSON text. Throws OMNI_VECTOR_BAD_LOTTIE. */
export function lottieInfo(json: string): LottieInfo {
  let doc: Record<string, unknown>;
  try {
    doc = JSON.parse(json) as Record<string, unknown>;
  } catch (cause) {
    throw vectorError('OMNI_VECTOR_BAD_LOTTIE', 'The Lottie file is not valid JSON.', { cause });
  }
  const num = (key: string): number => {
    const v = doc[key];
    if (typeof v !== 'number' || !Number.isFinite(v)) {
      throw vectorError('OMNI_VECTOR_BAD_LOTTIE', `The Lottie file has no numeric "${key}".`);
    }
    return v;
  };
  const fps = num('fr');
  const frames = num('op') - num('ip');
  if (fps <= 0 || frames <= 0 || num('w') <= 0 || num('h') <= 0) {
    throw vectorError('OMNI_VECTOR_BAD_LOTTIE', 'The Lottie file needs a positive size, frame rate and length.');
  }
  return { width: num('w'), height: num('h'), fps, frames, duration: frames / fps };
}

/** An asset that carries a Lottie file in a data: URI. */
export function lottieAsset(json: string | object): AssetRef {
  const text = typeof json === 'string' ? json : JSON.stringify(json);
  const info = lottieInfo(text);
  return dataAsset('lottie', text, 'application/json', {
    width: info.width,
    height: info.height,
    duration: info.duration,
  });
}

/**
 * A `frame` expression that plays a Lottie in step with the node's local time: `speed` times real time,
 * starting `offset` seconds in, looping or holding the last frame.
 */
export function lottiePlayback(
  info: LottieInfo,
  options: { speed?: number; offset?: number; loop?: boolean } = {},
): ExprFn<number> {
  const speed = options.speed ?? 1;
  const offset = options.offset ?? 0;
  const loop = options.loop ?? false;
  return (ctx) => {
    const frame = (ctx.t * speed + offset) * info.fps;
    if (loop) return ((frame % info.frames) + info.frames) % info.frames;
    return Math.min(Math.max(frame, 0), info.frames);
  };
}

type LottieData = { key: string; frame: number; width: number; height: number; iw: number; ih: number };

const infos = new Map<string, LottieInfo>();
const animations = new WeakMap<CanvasKit, Map<string, ManagedSkottieAnimation>>();

function infoOf(key: string, owner: string): LottieInfo {
  let info = infos.get(key);
  if (info === undefined) {
    info = lottieInfo(new TextDecoder().decode(assetBytes(key, owner)));
    infos.set(key, info);
  }
  return info;
}

function animationFor(ck: CanvasKit, key: string, owner: string): ManagedSkottieAnimation {
  let byCk = animations.get(ck);
  if (byCk === undefined) {
    byCk = new Map();
    animations.set(ck, byCk);
  }
  const cached = byCk.get(key);
  if (cached !== undefined) return cached;
  const text = new TextDecoder().decode(assetBytes(key, owner));
  let animation: ManagedSkottieAnimation | null = null;
  try {
    animation = ck.MakeManagedAnimation(text);
  } catch (cause) {
    throw vectorError('OMNI_VECTOR_BAD_LOTTIE', `Skottie could not read the animation of node "${owner}".`, { cause });
  }
  if (animation === null || animation === undefined) {
    throw vectorError('OMNI_VECTOR_BAD_LOTTIE', `Skottie could not read the animation of node "${owner}".`);
  }
  byCk.set(key, animation);
  return animation;
}

export const lottieDrawer: CustomDrawer = {
  kind: 'lottie',
  bounds: (op: CustomOp) => {
    const d = op.data as unknown as LottieData;
    return { x: -d.width / 2, y: -d.height / 2, width: d.width, height: d.height };
  },
  // Skottie reads the clock while it parses an animation (for its load statistics), which frame code must not
  // do, so every Lottie asset of the composition is parsed here, when the renderer is made. Assets whose bytes
  // are not in this process are left to the frame that needs them, which reports OMNI_VECTOR_ASSET_MISSING.
  prepare(env: DrawEnv, ir: Composition) {
    for (const [id, asset] of Object.entries(ir.assets).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
      if (asset.kind !== 'lottie') continue;
      let key: string;
      try {
        key = assetKey(asset.src, id);
      } catch {
        continue;
      }
      infoOf(key, id);
      animationFor(env.ck, key, id);
    }
  },
  draw(env: DrawEnv, op: CustomOp) {
    const d = op.data as unknown as LottieData;
    const animation = animationFor(env.ck, d.key, op.id);
    animation.seekFrame(d.frame);
    animation.render(env.canvas, env.ck.LTRBRect(-d.width / 2, -d.height / 2, d.width / 2, d.height / 2));
  },
};

export const lottieNode: NodeTypeDef = {
  type: 'lottie',
  doc: 'A Lottie animation (asset of kind "lottie", see lottieAsset) drawn by Skottie at `frame`, centered on the local origin and fitted inside width x height.',
  props: {
    asset: { type: STRING, default: '', doc: 'An id in composition.assets.' },
    frame: {
      type: NUMBER,
      default: 0,
      doc: 'The animation frame to show, 0 to its length; fractions blend. See lottiePlayback to follow time.',
    },
    width: {
      type: NON_NEGATIVE,
      default: null,
      nullable: true,
      doc: 'Box width; null uses the animation width (or follows height).',
    },
    height: { type: NON_NEGATIVE, default: null, nullable: true },
  },
  emit: (ctx) => {
    const id = ctx.props.asset as string;
    if (id === '') {
      throw vectorError('OMNI_VECTOR_ASSET_MISSING', `Lottie node "${ctx.id}" needs an asset.`, {
        path: `nodes.${ctx.id}.props.asset`,
      });
    }
    const key = assetKey(ctx.asset(id).src, ctx.id);
    const info = infoOf(key, ctx.id);
    const w = ctx.props.width as number | null;
    const h = ctx.props.height as number | null;
    const scale =
      w !== null && h !== null
        ? Math.min(w / info.width, h / info.height)
        : w !== null
          ? w / info.width
          : h !== null
            ? h / info.height
            : 1;
    const frame = Math.min(Math.max(ctx.props.frame as number, 0), info.frames);
    const data: LottieData = {
      key,
      frame,
      width: info.width * scale,
      height: info.height * scale,
      iw: info.width,
      ih: info.height,
    };
    return {
      op: 'custom',
      id: ctx.id,
      matrix: ctx.matrix,
      opacity: ctx.opacity,
      blend: ctx.blend,
      kind: 'lottie',
      data: data as unknown as Json,
    };
  },
};
