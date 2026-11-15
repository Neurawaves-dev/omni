/**
 * Captions from word timings (R14.5, P8). Words are grouped into captions by
 * dynamic programming: each caption has at most 2 lines of at most 42
 * characters (16:9) or 32 (9:16, 1:1, 4:5), counted in graphemes, and a
 * spoken span of at most 6 s. The cost prefers breaks after sentences, then
 * clauses, breaks at long silences, one sentence per caption, captions of
 * 0.8 s or more, and balanced lines. Display times then start at the first
 * word, linger 0.3 s after the last, last 0.8 to 6 s and never overlap.
 * A word longer than a line is cut at grapheme boundaries. Right-to-left
 * captions are marked so formats and the captions node lay them out right to
 * left. Browser-safe.
 */
import { sanitizeTimes } from '../align/align.ts';
import { speechError } from '../errors.ts';
import { graphemes, isRtlLanguage, textDirection } from '../text/script-info.ts';
import { endsClause, endsSentence } from '../text/tokens.ts';

export type CaptionWord = { text: string; start: number; end: number };

/** A run of a line: one word, or a piece of a word cut to fit (`join`: no space before the next run). */
export type CaptionRun = { word: number; text: string; join: boolean };

export type CaptionLine = { text: string; words: number[]; runs: CaptionRun[] };

export type Caption = {
  index: number;
  /** Display time in seconds (the same clock as the words). */
  start: number;
  end: number;
  lines: CaptionLine[];
  /** Indices of the words shown, in order. */
  words: number[];
  /** The lines joined with "\n". */
  text: string;
  direction: 'ltr' | 'rtl';
};

export type CaptionFormat = '16:9' | '9:16' | '1:1' | '4:5';

/** Characters per line by format. */
export const CAPTION_LIMITS: Record<CaptionFormat, number> = { '16:9': 42, '9:16': 32, '1:1': 32, '4:5': 32 };

export type CaptionOptions = {
  /** Default "16:9". */
  format?: CaptionFormat;
  /** Characters (graphemes) per line. Default from the format. */
  maxChars?: number;
  /** 1 or 2. Default 2. */
  maxLines?: number;
  /** Seconds. Default 0.8. */
  minDuration?: number;
  /** Seconds. Default 6. */
  maxDuration?: number;
  /** Seconds a caption stays after its last word when nothing follows at once. Default 0.3. */
  linger?: number;
  /** BCP-47 tag; right-to-left languages give right-to-left captions. */
  lang?: string;
  /** Default "auto": from `lang`, else from the first letter of each caption. */
  direction?: 'auto' | 'ltr' | 'rtl';
};

type Piece = {
  word: number;
  text: string;
  len: number;
  start: number;
  end: number;
  /** A piece of a word cut to fit a line: no space before the next piece. */
  joinNext: boolean;
  sentence: boolean;
  clause: boolean;
};

function options(o: CaptionOptions) {
  const format = o.format ?? '16:9';
  if (!(format in CAPTION_LIMITS)) {
    throw speechError('OMNI_SPEECH_BAD_OPTIONS', `Unknown caption format "${format}"; use 16:9, 9:16, 1:1 or 4:5.`);
  }
  const maxChars = o.maxChars ?? CAPTION_LIMITS[format];
  const maxLines = o.maxLines ?? 2;
  const minDuration = o.minDuration ?? 0.8;
  const maxDuration = o.maxDuration ?? 6;
  const linger = o.linger ?? 0.3;
  const ok =
    Number.isInteger(maxChars) &&
    maxChars >= 8 &&
    maxChars <= 80 &&
    (maxLines === 1 || maxLines === 2) &&
    minDuration > 0 &&
    maxDuration >= minDuration &&
    linger >= 0 &&
    Number.isFinite(maxDuration + linger);
  if (!ok) {
    throw speechError(
      'OMNI_SPEECH_BAD_OPTIONS',
      'Captions take maxChars 8 to 80, maxLines 1 or 2, 0 < minDuration <= maxDuration, and linger >= 0.',
    );
  }
  return { maxChars, maxLines, minDuration, maxDuration, linger };
}

function pieces(words: readonly CaptionWord[], maxChars: number): Piece[] {
  const out: Piece[] = [];
  words.forEach((w, word) => {
    const text = w.text.trim() === '' ? '\u00A0' : w.text.trim();
    const g = graphemes(text);
    const sentence = endsSentence(text);
    const clause = endsClause(text);
    if (g.length <= maxChars) {
      out.push({ word, text, len: g.length, start: w.start, end: w.end, joinNext: false, sentence, clause });
      return;
    }
    const count = Math.ceil(g.length / maxChars);
    for (let k = 0; k < count; k++) {
      const part = g.slice(k * maxChars, (k + 1) * maxChars);
      const last = k === count - 1;
      out.push({
        word,
        text: part.join(''),
        len: part.length,
        start: w.start + ((w.end - w.start) * k) / count,
        end: w.start + ((w.end - w.start) * (k + 1)) / count,
        joinNext: !last,
        sentence: last && sentence,
        clause: last && clause,
      });
    }
  });
  return out;
}

/** Group timed words into captions. */
export function buildCaptions(words: readonly CaptionWord[], o: CaptionOptions = {}): Caption[] {
  const { maxChars, maxLines, minDuration, maxDuration, linger } = options(o);
  if (words.length === 0) return [];
  const span = Math.max(...words.map((w) => (Number.isFinite(w.end) ? w.end : 0)), 0);
  const timed = sanitizeTimes(words, span);
  const ps = pieces(timed, maxChars);
  const n = ps.length;
  // prefix[x]: characters of pieces before x, each followed by its space.
  const prefix = new Float64Array(n + 1);
  for (let k = 0; k < n; k++) {
    const p = ps[k] as Piece;
    prefix[k + 1] = (prefix[k] as number) + p.len + (p.joinNext ? 0 : 1);
  }
  const width = (a: number, b: number) =>
    (prefix[b] as number) - (prefix[a] as number) - ((ps[b - 1] as Piece).joinNext ? 0 : 1);

  /** Best layout of pieces [i, j): its cost and where line 2 starts (j for one line), or null. */
  const layout = (i: number, j: number): { cost: number; split: number } | null => {
    if (width(i, j) <= maxChars) return { cost: 0, split: j };
    if (maxLines < 2) return null;
    let best: { cost: number; split: number } | null = null;
    for (let k = i + 1; k < j; k++) {
      const a = width(i, k);
      const b = width(k, j);
      if (a > maxChars) break;
      if (b > maxChars) continue;
      const before = ps[k - 1] as Piece;
      const cost =
        0.3 +
        (0.5 * Math.abs(a - b)) / maxChars +
        (before.joinNext ? 4 : 0) -
        (before.sentence || before.clause ? 0.2 : 0);
      if (best === null || cost < best.cost) best = { cost, split: k };
    }
    return best;
  };

  const best = new Float64Array(n + 1).fill(Number.POSITIVE_INFINITY);
  const from = new Int32Array(n + 1).fill(-1);
  const split = new Int32Array(n + 1);
  best[0] = 0;
  const lineCap = maxLines * maxChars + (maxLines - 1);
  for (let j = 1; j <= n; j++) {
    const last = ps[j - 1] as Piece;
    let gaps = 0;
    let inner = 0;
    for (let i = j - 1; i >= 0; i--) {
      if (i < j - 1) {
        const p = ps[i] as Piece;
        if ((ps[i + 1] as Piece).start - p.end > 1.2) gaps++;
        if (p.sentence) inner++;
      }
      if (width(i, j) > lineCap) break;
      const natural = last.end - (ps[i] as Piece).start;
      if (j - i > 1 && natural > maxDuration) break;
      const lay = layout(i, j);
      if (lay === null) break;
      let cost = (best[i] as number) + 1 + lay.cost + 3 * gaps + 1.2 * inner;
      if (j < n) cost += last.joinNext ? 4 : last.sentence ? 0 : last.clause ? 0.6 : 1.5;
      if (natural < minDuration) cost += (3 * (minDuration - natural)) / minDuration;
      if (cost < (best[j] as number)) {
        best[j] = cost;
        from[j] = i;
        split[j] = lay.split;
      }
    }
    if ((from[j] as number) < 0) {
      // Unreachable only if one piece is wider than a line, which pieces() prevents.
      best[j] = (best[j - 1] as number) + 10;
      from[j] = j - 1;
      split[j] = j;
    }
  }
  const groups: [number, number, number][] = [];
  for (let j = n; j > 0; j = from[j] as number) groups.unshift([from[j] as number, j, split[j] as number]);

  const captions: Caption[] = [];
  let prevEnd = Number.NEGATIVE_INFINITY;
  groups.forEach(([i, j, k], index) => {
    const lines: CaptionLine[] = [];
    for (const [a, b] of k < j ? [[i, k] as const, [k, j] as const] : [[i, j] as const]) {
      let text = '';
      const ids: number[] = [];
      const runs: CaptionRun[] = [];
      for (let x = a; x < b; x++) {
        const p = ps[x] as Piece;
        const join = p.joinNext && x < b - 1;
        text += p.text + (join || x === b - 1 ? '' : ' ');
        runs.push({ word: p.word, text: p.text, join });
        if (!ids.includes(p.word)) ids.push(p.word);
      }
      lines.push({ text, words: ids, runs });
    }
    const first = ps[i] as Piece;
    const last = ps[j - 1] as Piece;
    const start = Math.max(first.start, prevEnd);
    let end = Math.max(last.end + linger, start + minDuration);
    const next = groups[index + 1];
    if (next !== undefined) end = Math.min(end, Math.max((ps[next[0]] as Piece).start, start + minDuration));
    end = Math.min(end, start + maxDuration);
    prevEnd = end;
    const text = lines.map((l) => l.text).join('\n');
    const direction =
      o.direction === 'ltr' || o.direction === 'rtl'
        ? o.direction
        : isRtlLanguage(o.lang)
          ? 'rtl'
          : textDirection(text);
    const all: number[] = [];
    for (const l of lines) for (const w of l.words) if (!all.includes(w)) all.push(w);
    captions.push({ index, start, end, lines, words: all, text, direction });
  });
  return captions;
}
