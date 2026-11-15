/**
 * Alignment of narration words to the words a provider timed. Both sides
 * are normalized to parts (normalize.ts), the two part lists are aligned
 * with Needleman-Wunsch at fixed costs, and each narration word takes the
 * time span of the provider words its parts landed on. Narration words with
 * no counterpart get times interpolated between their neighbours.
 *
 * Costs: equal parts 0, near parts 0.4 (one edit apart, or two for long
 * parts: gender, case and plural variants), other pairs 1, a part on one side
 * only 0.7. Long inputs use a band around the diagonal. Browser-safe.
 */
import { normalizeToken } from '../text/normalize.ts';

export type TimedWord = { text: string; start: number; end: number };

/** How a narration word got its time. */
export type WordSource = 'exact' | 'near' | 'paired' | 'interpolated';

export type AlignedWord = { start: number; end: number; source: WordSource };

export type Alignment = {
  words: AlignedWord[];
  /** Narration words whose parts matched equal or near provider parts. */
  matched: number;
  /** matched / narration words (1 when there are none). */
  ratio: number;
};

export const ALIGN_COSTS = { equal: 0, near: 0.4, substitute: 1, gap: 0.7 } as const;

/** Above this many cells (narration parts x provider parts) the alignment runs in a band. */
const FULL_LIMIT = 4_000_000;

type Part = { text: string; owner: number };

function editDistanceAtMost(a: readonly string[], b: readonly string[], max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  let cur = new Array<number>(b.length + 1).fill(0);
  for (let i = 1; i <= a.length; i++) {
    cur[0] = i;
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      const v = Math.min((prev[j] as number) + 1, (cur[j - 1] as number) + 1, (prev[j - 1] as number) + cost);
      cur[j] = v;
      if (v < best) best = v;
    }
    if (best > max) return max + 1;
    [prev, cur] = [cur, prev];
  }
  return prev[b.length] as number;
}

/** Near: one edit apart for parts of 3+ letters, two for 7+ (counted in code points). */
export function isNear(a: string, b: string): boolean {
  if (a === b) return true;
  return nearChars(Array.from(a), Array.from(b));
}

function nearChars(ca: readonly string[], cb: readonly string[]): boolean {
  const longest = Math.max(ca.length, cb.length);
  if (longest < 3) return false;
  const max = longest >= 7 ? 2 : 1;
  if (Math.abs(ca.length - cb.length) > max) return false;
  return editDistanceAtMost(ca, cb, max) <= max;
}

const DIAG = 0;
const UP = 1; // narration part with no provider part
const LEFT = 2; // provider part with no narration part

/**
 * Align two part lists. Returns, for each narration part, the index of the
 * provider part it pairs with, or -1.
 */
export function alignParts(narration: readonly string[], provider: readonly string[]): Int32Array {
  const n = narration.length;
  const m = provider.length;
  const pairs = new Int32Array(n).fill(-1);
  if (n === 0 || m === 0) return pairs;
  const full = n * m <= FULL_LIMIT;
  const width = full ? m : Math.max(64, Math.ceil(Math.max(n, m) * 0.05), 2 * Math.ceil(m / n) + 2);
  const center = (i: number) => Math.round((i * m) / n);
  const lo = (i: number) => (full ? 0 : Math.max(0, center(i) - width));
  const hi = (i: number) => (full ? m : Math.min(m, center(i) + width));
  const span = full ? m + 1 : 2 * width + 2;
  const trace = new Uint8Array((n + 1) * span);
  let prevRow = new Float64Array(m + 1).fill(Number.POSITIVE_INFINITY);
  let row = new Float64Array(m + 1).fill(Number.POSITIVE_INFINITY);
  const cell = (i: number, j: number) => i * span + (j - lo(i));
  for (let j = 0; j <= hi(0); j++) {
    prevRow[j] = j * ALIGN_COSTS.gap;
    trace[cell(0, j)] = LEFT;
  }
  // Parts are interned to ids, so equal parts compare as numbers and near-match costs cache by id pair.
  const ids = new Map<string, number>();
  const chars: string[][] = [];
  const intern = (s: string): number => {
    let id = ids.get(s);
    if (id === undefined) {
      id = chars.length;
      ids.set(s, id);
      chars.push(Array.from(s));
    }
    return id;
  };
  const nIds = narration.map(intern);
  const pIds = provider.map(intern);
  const distinct = chars.length;
  const cache = new Map<number, number>();
  const cost = (x: number, y: number): number => {
    if (x === y) return ALIGN_COSTS.equal;
    const key = x * distinct + y;
    let v = cache.get(key);
    if (v === undefined) {
      v = nearChars(chars[x] as string[], chars[y] as string[]) ? ALIGN_COSTS.near : ALIGN_COSTS.substitute;
      cache.set(key, v);
    }
    return v;
  };
  for (let i = 1; i <= n; i++) {
    row.fill(Number.POSITIVE_INFINITY);
    const from = lo(i);
    const to = hi(i);
    const a = nIds[i - 1] as number;
    for (let j = from; j <= to; j++) {
      let best = (prevRow[j] as number) + ALIGN_COSTS.gap;
      let move = UP;
      if (j > 0) {
        const diag = (prevRow[j - 1] as number) + cost(a, pIds[j - 1] as number);
        if (diag <= best) {
          best = diag;
          move = DIAG;
        }
        const left = (row[j - 1] as number) + ALIGN_COSTS.gap;
        if (left < best) {
          best = left;
          move = LEFT;
        }
      }
      row[j] = best;
      trace[cell(i, j)] = move;
    }
    [prevRow, row] = [row, prevRow];
  }
  // Trace back from (n, m).
  let i = n;
  let j = m;
  while (i > 0 || j > 0) {
    if (i === 0) {
      j--;
      continue;
    }
    if (j < lo(i) || j > hi(i)) {
      // Outside the band (only in banded mode): step toward it.
      if (j > hi(i)) j--;
      else i--;
      continue;
    }
    const move = j === 0 ? UP : (trace[cell(i, j)] as number);
    if (move === DIAG) {
      pairs[i - 1] = j - 1;
      i--;
      j--;
    } else if (move === UP) i--;
    else j--;
  }
  return pairs;
}

/**
 * Make provider times usable: finite, inside [0, duration], starts never
 * decreasing, end >= start. A word timed with no duration ends where the
 * next word starts: real timings (T7b) collapse words spoken differently
 * from how they are written, such as "1999", to their start, and the speech
 * is in the gap that follows.
 */
export function sanitizeTimes(words: readonly TimedWord[], duration: number): TimedWord[] {
  let lastStart = 0;
  const out = words.map((w) => {
    let start = Number.isFinite(w.start) ? Math.min(Math.max(w.start, 0), duration) : lastStart;
    start = Math.max(start, lastStart);
    let end = Number.isFinite(w.end) ? Math.min(Math.max(w.end, 0), duration) : start;
    end = Math.max(end, start);
    lastStart = start;
    return { text: w.text, start, end };
  });
  for (let i = 0; i + 1 < out.length; i++) {
    const w = out[i] as TimedWord;
    if (w.end === w.start) w.end = Math.max(w.end, (out[i + 1] as TimedWord).start);
  }
  return out;
}

/** Provider tokens that are not speech: bracketed directions and speaker tags. */
const NOT_SPEECH = /^(\[[^\]]*\]|<\|[^|]*\|>)$/;

/**
 * Align narration words (display texts) to provider words with times, in
 * seconds from the start of the same audio of `duration` seconds.
 */
export function alignWords(
  narration: readonly string[],
  provided: readonly TimedWord[],
  options: { lang?: string; duration: number },
): Alignment {
  const duration = Math.max(0, options.duration);
  const provider = sanitizeTimes(
    provided.filter((w) => !NOT_SPEECH.test(w.text.trim())),
    duration,
  );
  const nParts: Part[] = [];
  narration.forEach((text, owner) => {
    for (const part of normalizeToken(text, options.lang)) nParts.push({ text: part, owner });
  });
  const pParts: Part[] = [];
  provider.forEach((w, owner) => {
    for (const part of normalizeToken(w.text, options.lang)) pParts.push({ text: part, owner });
  });
  const pairs = alignParts(
    nParts.map((p) => p.text),
    pParts.map((p) => p.text),
  );

  // Provider words each narration word landed on, and how well.
  const owners: number[][] = narration.map(() => []);
  const quality: number[] = narration.map(() => 3);
  const rank = { exact: 0, near: 1, paired: 2 } as const;
  pairs.forEach((j, k) => {
    if (j < 0) return;
    const np = nParts[k] as Part;
    const pp = pParts[j] as Part;
    const list = owners[np.owner] as number[];
    if (!list.includes(pp.owner)) list.push(pp.owner);
    const q = np.text === pp.text ? rank.exact : isNear(np.text, pp.text) ? rank.near : rank.paired;
    quality[np.owner] = Math.min(quality[np.owner] as number, q);
  });

  // Provider words shared by several narration words are split among them by length.
  const sharers = new Map<number, number[]>();
  owners.forEach((list, i) => {
    if (list.length === 1) {
      const j = list[0] as number;
      const s = sharers.get(j) ?? [];
      s.push(i);
      sharers.set(j, s);
    }
  });

  const out: (AlignedWord | null)[] = narration.map((_, i) => {
    const list = owners[i] as number[];
    if (list.length === 0) return null;
    const q = quality[i] as number;
    const source: WordSource = q === 0 ? 'exact' : q === 1 ? 'near' : 'paired';
    const start = Math.min(...list.map((j) => (provider[j] as TimedWord).start));
    const end = Math.max(...list.map((j) => (provider[j] as TimedWord).end));
    const shared = list.length === 1 ? (sharers.get(list[0] as number) ?? [i]) : [i];
    if (shared.length > 1) {
      const lengths = shared.map((s) => Math.max(1, Array.from(narration[s] as string).length));
      const total = lengths.reduce((a, b) => a + b, 0);
      const before = lengths.slice(0, shared.indexOf(i)).reduce((a, b) => a + b, 0);
      const mine = lengths[shared.indexOf(i)] as number;
      return {
        start: start + ((end - start) * before) / total,
        end: start + ((end - start) * (before + mine)) / total,
        source,
      };
    }
    return { start, end, source };
  });

  const words = interpolate(out, narration, duration);
  const matched = out.filter((w) => w !== null && (w.source === 'exact' || w.source === 'near')).length;
  return { words, matched, ratio: narration.length === 0 ? 1 : matched / narration.length };
}

/** Seconds per character used to size words that have no provider time and no neighbour on one side. */
const SECONDS_PER_CHAR = 0.06;

/** Fill words without a time between their timed neighbours, by length, and keep times monotone. */
function interpolate(words: (AlignedWord | null)[], texts: readonly string[], duration: number): AlignedWord[] {
  const out: AlignedWord[] = [];
  let i = 0;
  while (i < words.length) {
    const w = words[i];
    if (w !== null && w !== undefined) {
      out.push(w);
      i++;
      continue;
    }
    let j = i;
    while (j < words.length && (words[j] === null || words[j] === undefined)) j++;
    const lengths = texts.slice(i, j).map((t) => Math.max(1, Array.from(t).length));
    const total = lengths.reduce((a, b) => a + b, 0);
    const prev = out[out.length - 1];
    const next = j < words.length ? (words[j] as AlignedWord) : undefined;
    let from = prev?.end ?? Math.max(0, (next?.start ?? 0) - total * SECONDS_PER_CHAR);
    let to = next?.start ?? Math.min(duration, from + total * SECONDS_PER_CHAR);
    if (prev === undefined && next === undefined) {
      from = 0;
      to = duration;
    }
    to = Math.max(to, from);
    let at = from;
    for (const length of lengths) {
      const d = ((to - from) * length) / total;
      out.push({ start: at, end: at + d, source: 'interpolated' });
      at += d;
    }
    i = j;
  }
  // Monotone: starts never decrease and ends never fall behind.
  let lastStart = 0;
  let lastEnd = 0;
  for (const w of out) {
    w.start = Math.min(Math.max(w.start, lastStart, 0), duration);
    w.end = Math.min(Math.max(w.end, w.start, lastEnd), duration);
    lastStart = w.start;
    lastEnd = w.end;
  }
  return out;
}
