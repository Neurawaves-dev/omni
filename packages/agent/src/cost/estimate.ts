/**
 * Cost preview (R17.6): what a paid or heavy step will use, computed before
 * anything is sent or rendered. Speech is priced per byte of text, model
 * calls from the `@omni/llm` price table and a token estimate, and a render
 * from its frames and the speed measured on this machine. Estimates are
 * rounded up on purpose: they guard money and time, they do not bill.
 */
import { costFromRow, findPrice } from '@omni/llm';
import type { ChosenModel } from '../model.ts';

export type SpeechPart = {
  provider: string;
  model: string;
  characters: number;
  /** UTF-8 bytes of the text the provider is billed for. */
  bytes: number;
  /** Requests the text splits into that the provider is asked for. */
  requests: number;
  /** Requests answered by the speech cache: not in the totals above, and not billed. */
  fromCache: number;
  usd: number;
  /** False when the provider has no known rate. */
  priced: boolean;
  /** Where the rate comes from. */
  basis: string;
};

export type ModelPart = {
  provider: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  usd: number;
  priced: boolean;
  /** The price-table row, `free`, or why there is none. */
  basis: string;
};

export type RenderPart = {
  frames: number;
  width: number;
  height: number;
  workers: number;
  msPerFrame: number;
  seconds: number;
  /** `measured` on this machine, or the `default` guess before any render was measured. */
  basis: 'measured' | 'default';
};

export type Estimate = {
  step: 'voice' | 'storyboard' | 'theme new' | 'render';
  /** Dollars of the parts that have a price. */
  usd: number;
  /** False when a paid part has no known price: the total is a lower bound. */
  priced: boolean;
  /** Seconds of render time; 0 for steps that do not render. */
  renderSeconds: number;
  speech?: SpeechPart;
  model?: ModelPart;
  render?: RenderPart;
};

/** Output tokens a reasoning model may add on top of its answer, by effort. A guess: only the order of magnitude matters. */
const EFFORT_FACTOR: Record<string, number> = { minimal: 1, low: 1.5, medium: 2.5, high: 4, max: 6 };

const CHARS_PER_TOKEN = 3.5;
/** A typical image, as input tokens, for providers that bill vision input as text. */
export const IMAGE_TOKENS = 1600;

/** USD per million UTF-8 bytes of text, by voice model: the rates known on 2026-11-15 (docs/agents/studio.md). */
export const SPEECH_RATES: Readonly<Record<string, number>> = Object.freeze({ standard: 15, expressive: 65 });

const mb = 1_000_000;
const roundUp = (n: number, digits: number): number => Math.ceil(n * 10 ** digits - 1e-9) / 10 ** digits;

/** The model call of a step: prompt characters and images in, an expected answer size out. */
export function estimateModel(
  chosen: Pick<ChosenModel, 'provider' | 'model' | 'family' | 'free' | 'effort'>,
  input: { chars: number; images?: number },
  outputTokens: number,
): ModelPart {
  const inputTokens = Math.ceil(input.chars / CHARS_PER_TOKEN) + (input.images ?? 0) * IMAGE_TOKENS;
  const out = Math.ceil(outputTokens * (EFFORT_FACTOR[chosen.effort ?? ''] ?? 1));
  const base = { provider: chosen.provider.id, model: chosen.model, inputTokens, outputTokens: out };
  if (chosen.free) return { ...base, usd: 0, priced: true, basis: 'free' };
  const row = findPrice(chosen.family, chosen.model);
  if (row === undefined) {
    return {
      ...base,
      usd: 0,
      priced: false,
      basis: `no price for ${chosen.family}/${chosen.model} in the @omni/llm table`,
    };
  }
  const cost = costFromRow(
    {
      inputTokens,
      cachedInputTokens: 0,
      cacheWriteTokens: 0,
      outputTokens: out,
      reasoningTokens: 0,
      totalTokens: inputTokens + out,
      reported: true,
    },
    row,
  );
  return { ...base, usd: cost.usd, priced: true, basis: `${row.provider}/${row.model}, ${row.source}` };
}

/** The speech of `omni voice`: text pieces as the provider will receive them. */
export function estimateSpeech(
  pieces: readonly string[],
  provider: { id: string; kind: 'fake' | 'neurawaves' | 'module'; model: string | undefined },
  env: Readonly<Record<string, string | undefined>> = process.env,
  fromCache = 0,
): SpeechPart {
  const characters = pieces.reduce((n, p) => n + [...p].length, 0);
  const bytes = pieces.reduce((n, p) => n + Buffer.byteLength(p, 'utf8'), 0);
  const model = provider.model ?? 'standard';
  const base = { provider: provider.id, model, characters, bytes, requests: pieces.length, fromCache };
  if (provider.kind === 'fake') return { ...base, usd: 0, priced: true, basis: 'the fake provider is free' };
  if (provider.kind === 'module') {
    return { ...base, usd: 0, priced: true, basis: 'a provider module of your own is not priced here' };
  }
  const override = Number(env[`OMNI_SPEECH_USD_PER_MBYTE_${model.toUpperCase()}`]);
  const rate = Number.isFinite(override) && override > 0 ? override : SPEECH_RATES[model];
  if (rate === undefined) {
    return { ...base, usd: 0, priced: false, basis: `no rate for the voice model "${model}"` };
  }
  return { ...base, usd: (bytes * rate) / mb, priced: true, basis: `USD ${rate} per million bytes of text (${model})` };
}

/**
 * Milliseconds per frame per megapixel, when nothing has been measured here.
 * examples/spine/shapes on the dev machine (1080p, 1 worker, 90 frames) took 35.8 ms a frame, 17.3 ms per
 * megapixel; the default is about twice that so a heavier scene is not underestimated. The first long render
 * replaces it with a measurement.
 */
export const DEFAULT_MS_PER_MEGAPIXEL_FRAME = 40;

/** Measured speeds: wall milliseconds per frame per megapixel, by worker count. */
export type Speeds = Readonly<Record<string, number>>;

/** The render of a frame range at a size. A worker count with no measurement uses the 1-worker speed, which assumes no speedup. */
export function estimateRender(
  frames: number,
  size: { width: number; height: number },
  workers: number,
  speeds: Speeds = {},
): RenderPart {
  const measured = speeds[String(workers)] ?? speeds['1'];
  const perMegapixel = measured ?? DEFAULT_MS_PER_MEGAPIXEL_FRAME;
  const msPerFrame = perMegapixel * ((size.width * size.height) / mb);
  return {
    frames,
    width: size.width,
    height: size.height,
    workers,
    msPerFrame: roundUp(msPerFrame, 1),
    seconds: roundUp((frames * msPerFrame) / 1000, 1),
    basis: measured === undefined ? 'default' : 'measured',
  };
}

/** One estimate from the parts of a step. */
export function combine(
  step: Estimate['step'],
  parts: { speech?: SpeechPart; model?: ModelPart; render?: RenderPart },
): Estimate {
  const list = [parts.speech, parts.model].filter((p): p is SpeechPart | ModelPart => p !== undefined);
  return {
    step,
    usd: roundUp(
      list.reduce((n, p) => n + p.usd, 0),
      6,
    ),
    priced: list.every((p) => p.priced),
    renderSeconds: parts.render?.seconds ?? 0,
    ...parts,
  };
}

const thousands = (n: number): string => n.toLocaleString('en-US');
const dollars = (usd: number): string => `USD ${usd < 0.01 && usd > 0 ? usd.toFixed(4) : usd.toFixed(2)}`;
const duration = (seconds: number): string =>
  seconds < 90 ? `${seconds.toFixed(0)} s` : `${(seconds / 60).toFixed(1)} min`;

/** The estimate as lines for a person. */
export function estimateLines(e: Estimate): string[] {
  const lines: string[] = [];
  if (e.speech !== undefined) {
    const s = e.speech;
    lines.push(
      `${thousands(s.characters)} characters (${thousands(s.bytes)} bytes) in ${s.requests} request${s.requests === 1 ? '' : 's'} to ${s.provider}: ${s.priced ? dollars(s.usd) : 'price unknown'} (${s.basis}${s.fromCache > 0 ? `; ${s.fromCache} more from the speech cache` : ''})`,
    );
  }
  if (e.model !== undefined) {
    const m = e.model;
    lines.push(
      `about ${thousands(m.inputTokens)} input and ${thousands(m.outputTokens)} output tokens on ${m.provider} ${m.model}: ${m.priced ? dollars(m.usd) : 'price unknown'} (${m.basis})`,
    );
  }
  if (e.render !== undefined) {
    const r = e.render;
    lines.push(
      `${thousands(r.frames)} frames at ${r.width}x${r.height}, ${r.msPerFrame} ms each with ${r.workers} worker${r.workers === 1 ? '' : 's'}: about ${duration(r.seconds)} (${r.basis === 'measured' ? 'speed measured on this machine' : 'a default speed: no render measured here yet'})`,
    );
  }
  return lines;
}

/** One line for stderr: `estimate (render): ...`. */
export function estimateLine(e: Estimate): string {
  return `estimate (${e.step}): ${estimateLines(e).join('; ')}`;
}
