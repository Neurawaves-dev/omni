import { OmniError } from './errors.ts';
import { blake3Bytes } from './hash.ts';
import { canonicalJson } from './json.ts';

/** A deterministic random stream (PCG32, XSH-RR output). */
export type Rng = {
  /** A float in [0, 1) with 53 random bits. */
  next(): number;
  /** An unsigned 32-bit integer. */
  uint32(): number;
  /** A float in [min, max). */
  range(min: number, max: number): number;
  /** An integer in [min, max], both inclusive. */
  int(min: number, max: number): number;
  /** True with probability p. */
  chance(p?: number): boolean;
  /** One element of a non-empty array. */
  pick<T>(items: readonly T[]): T;
  /** A normally distributed float. */
  normal(mean?: number, deviation?: number): number;
  /** An independent stream derived from this stream's seed and a key, for example ctx.frame. */
  fork(key: string | number): Rng;
};

// 64-bit arithmetic on [hi, lo] pairs of unsigned 32-bit halves.
function mulHi32(a: number, b: number): number {
  const a0 = a & 0xffff;
  const a1 = a >>> 16;
  const b0 = b & 0xffff;
  const b1 = b >>> 16;
  const lo = a0 * b0;
  const m1 = a0 * b1;
  const m2 = a1 * b0;
  const mid = (lo >>> 16) + (m1 & 0xffff) + (m2 & 0xffff);
  return (a1 * b1 + (m1 >>> 16) + (m2 >>> 16) + (mid >>> 16)) >>> 0;
}

const MUL_HI = 0x5851f42d;
const MUL_LO = 0x4c957f2d; // 6364136223846793005

/** A PCG32 generator with explicit 64-bit state and increment, as in the reference pcg32_srandom_r. */
export class Pcg32 {
  private hi = 0;
  private lo = 0;
  private readonly incHi: number;
  private readonly incLo: number;

  /** initState and initSeq are 64-bit values given as [hi, lo] unsigned 32-bit halves. */
  constructor(initState: readonly [number, number], initSeq: readonly [number, number]) {
    // inc = (initSeq << 1) | 1
    this.incHi = ((initSeq[0] << 1) | (initSeq[1] >>> 31)) >>> 0;
    this.incLo = ((initSeq[1] << 1) | 1) >>> 0;
    this.step();
    const lo = (this.lo + initState[1]) >>> 0;
    const carry = lo < this.lo ? 1 : 0;
    this.hi = (this.hi + initState[0] + carry) >>> 0;
    this.lo = lo;
    this.step();
  }

  private step(): void {
    // state = state * MUL + inc (mod 2^64)
    const lo = Math.imul(this.lo, MUL_LO) >>> 0;
    const hi = (mulHi32(this.lo, MUL_LO) + Math.imul(this.hi, MUL_LO) + Math.imul(this.lo, MUL_HI)) >>> 0;
    const sumLo = (lo + this.incLo) >>> 0;
    const carry = sumLo < lo ? 1 : 0;
    this.hi = (hi + this.incHi + carry) >>> 0;
    this.lo = sumLo;
  }

  /** The next unsigned 32-bit output. */
  nextUint32(): number {
    const hi = this.hi;
    const lo = this.lo;
    this.step();
    // xorshifted = ((old >> 18) ^ old) >> 27, truncated to 32 bits
    const xHi = hi ^ (hi >>> 18);
    const xLo = lo ^ ((lo >>> 18) | (hi << 14));
    const xorshifted = ((xLo >>> 27) | (xHi << 5)) >>> 0;
    const rot = hi >>> 27;
    return ((xorshifted >>> rot) | (xorshifted << (-rot & 31))) >>> 0;
  }
}

function halves(bytes: Uint8Array, offset: number): [number, number] {
  const word = (i: number): number =>
    (((bytes[i] ?? 0) << 24) | ((bytes[i + 1] ?? 0) << 16) | ((bytes[i + 2] ?? 0) << 8) | (bytes[i + 3] ?? 0)) >>> 0;
  return [word(offset), word(offset + 4)];
}

function streamFromMaterial(material: string, seedBytes?: Uint8Array): Rng {
  const bytes = seedBytes ?? blake3Bytes(material, 16);
  const pcg = new Pcg32(halves(bytes, 0), halves(bytes, 8));
  let spare: number | undefined;
  const uint32 = (): number => pcg.nextUint32();
  const next = (): number => ((uint32() >>> 5) * 67108864 + (uint32() >>> 6)) / 9007199254740992;
  const self: Rng = {
    next,
    uint32,
    range: (min, max) => min + (max - min) * next(),
    int: (min, max) => {
      const lo = Math.ceil(Math.min(min, max));
      const hi = Math.floor(Math.max(min, max));
      return lo + Math.floor(next() * (hi - lo + 1));
    },
    chance: (p = 0.5) => next() < p,
    pick: <T>(items: readonly T[]): T => {
      if (items.length === 0) throw new OmniError('OMNI_CORE_BAD_VALUE', 'rng.pick needs a non-empty array.');
      return items[Math.floor(next() * items.length)] as T;
    },
    normal: (mean = 0, deviation = 1) => {
      if (spare !== undefined) {
        const value = spare;
        spare = undefined;
        return mean + deviation * value;
      }
      let u = 0;
      while (u === 0) u = next();
      const v = next();
      const radius = Math.sqrt(-2 * Math.log(u));
      spare = radius * Math.sin(2 * Math.PI * v);
      return mean + deviation * radius * Math.cos(2 * Math.PI * v);
    },
    fork: (key) => streamFromMaterial(canonicalJson(['fork', material, key])),
  };
  return self;
}

/**
 * A random stream seeded from a hash of (seed, nodeId, prop). Each node and
 * prop gets an independent stream, so adding a node never changes another
 * node's randomness. The same arguments always give the same sequence.
 */
export function rng(seed: number, nodeId: string, prop: string): Rng {
  checkSeed(seed);
  return streamFromMaterial(canonicalJson(['omni.rng', seed, nodeId, prop]));
}

function checkSeed(seed: number): void {
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) {
    throw new OmniError('OMNI_CORE_BAD_VALUE', `The seed must be an unsigned 32-bit integer, got ${seed}.`);
  }
}

/**
 * Fresh rng(seed, nodeId, prop) streams with the seed hash of each (nodeId,
 * prop) computed once. Every call returns a new stream equal to rng(...).
 */
export function rngFactory(seed: number): (nodeId: string, prop: string) => Rng {
  checkSeed(seed);
  const cache = new Map<string, Map<string, { material: string; bytes: Uint8Array }>>();
  return (nodeId, prop) => {
    let byProp = cache.get(nodeId);
    if (byProp === undefined) {
      byProp = new Map();
      cache.set(nodeId, byProp);
    }
    let entry = byProp.get(prop);
    if (entry === undefined) {
      const material = canonicalJson(['omni.rng', seed, nodeId, prop]);
      entry = { material, bytes: blake3Bytes(material, 16) };
      byProp.set(prop, entry);
    }
    return streamFromMaterial(entry.material, entry.bytes);
  };
}
