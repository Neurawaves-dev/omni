/**
 * Caption files: SRT, WebVTT and ASS. Right-to-left lines start with a
 * right-to-left mark (U+200F), so players that take the base direction from
 * the first strong character (WebVTT's rule) lay them out right to left even
 * when they start with a number or a Latin word. WebVTT and ASS can carry the
 * word timings as karaoke: VTT timestamp tags, ASS `\k` tags. Browser-safe.
 */
import type { Caption, CaptionRun, CaptionWord } from './build.ts';

const RLM = '\u200F';

function clock(seconds: number, unit: 'ms' | 'cs'): [number, number, number, number] {
  const scale = unit === 'ms' ? 1000 : 100;
  const total = Math.max(0, Math.round(seconds * scale));
  const fraction = total % scale;
  const s = Math.floor(total / scale);
  return [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60, fraction];
}

const pad = (n: number, width: number) => String(n).padStart(width, '0');

/** "00:01:02,345" for SRT, "00:01:02.345" for WebVTT. */
export function timestamp(seconds: number, separator: ',' | '.'): string {
  const [h, m, s, ms] = clock(seconds, 'ms');
  return `${pad(h, 2)}:${pad(m, 2)}:${pad(s, 2)}${separator}${pad(ms, 3)}`;
}

/** "0:01:02.35" for ASS (centiseconds). */
export function assTimestamp(seconds: number): string {
  const [h, m, s, cs] = clock(seconds, 'cs');
  return `${h}:${pad(m, 2)}:${pad(s, 2)}.${pad(cs, 2)}`;
}

const directed = (text: string, caption: Caption) => (caption.direction === 'rtl' ? `${RLM}${text}` : text);

/** SubRip. */
export function toSrt(captions: readonly Caption[]): string {
  return captions
    .map(
      (c, i) =>
        `${i + 1}\n${timestamp(c.start, ',')} --> ${timestamp(c.end, ',')}\n${c.lines.map((l) => directed(l.text, c)).join('\n')}\n`,
    )
    .join('\n');
}

const escapeVtt = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export type KaraokeOptions = {
  /** Word timings by index (the words captions were built from), to time each word: karaoke. */
  words?: readonly CaptionWord[];
};

/** Join runs back into line text, mapping each run's text. */
function joinRuns(runs: readonly CaptionRun[], map: (run: CaptionRun, i: number) => string): string {
  return runs.map((run, i) => map(run, i) + (run.join || i === runs.length - 1 ? '' : ' ')).join('');
}

/** WebVTT. With `words`, each word after a caption's first gets a timestamp tag at its start (karaoke). */
export function toVtt(captions: readonly Caption[], options: KaraokeOptions = {}): string {
  const words = options.words;
  const cues = captions.map((c, i) => {
    let lastWord = -1;
    const lines = c.lines.map((line) => {
      if (words === undefined) return directed(escapeVtt(line.text), c);
      const text = joinRuns(line.runs, (run) => {
        const start = words[run.word]?.start;
        const tag = lastWord >= 0 && run.word !== lastWord && start !== undefined && start > c.start && start < c.end;
        lastWord = run.word;
        return `${tag ? `<${timestamp(start, '.')}>` : ''}${escapeVtt(run.text)}`;
      });
      return directed(text, c);
    });
    return `${i + 1}\n${timestamp(c.start, '.')} --> ${timestamp(c.end, '.')}\n${lines.join('\n')}\n`;
  });
  return `WEBVTT\n\n${cues.join('\n')}`;
}

export type AssStyle = {
  /** Video size the positions refer to. Default 1920 x 1080. */
  width?: number;
  height?: number;
  font?: string;
  /** Pixels. Default height / 20. */
  size?: number;
  /** Colors as #rrggbb. Default white text, yellow highlight, black outline. */
  color?: string;
  highlight?: string;
  outline?: string;
  /** Bottom margin in pixels. Default height / 12. */
  margin?: number;
};

/** "#rrggbb" to ASS "&H00BBGGRR". */
function assColor(hex: string | undefined, fallback: string): string {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex ?? fallback);
  const [, r, g, b] = (m ?? /^#?(..)(..)(..)$/.exec(fallback)) as RegExpExecArray;
  return `&H00${b}${g}${r}`.toUpperCase();
}

/** ASS text: braces would start override tags, and a backslash before N, n or h would be a line break or space. */
const escapeAss = (text: string) => text.replace(/[{}]/g, (c) => `\\${c}`).replace(/\\(?=[Nnh])/g, '\\\u2060');

/**
 * Advanced SubStation Alpha. With `words`, each caption is a karaoke line:
 * `{\kN}` before every word (centiseconds until the next word starts). Words
 * not yet spoken show in the text color (SecondaryColour) and switch to the
 * highlight color (PrimaryColour) as they are spoken.
 */
export function toAss(captions: readonly Caption[], options: KaraokeOptions & AssStyle = {}): string {
  const width = options.width ?? 1920;
  const height = options.height ?? 1080;
  const size = options.size ?? Math.round(height / 20);
  const margin = options.margin ?? Math.round(height / 12);
  const words = options.words;
  const text = assColor(options.color, '#ffffff');
  const highlight = assColor(options.highlight, '#facc15');
  const [primary, secondary] = words === undefined ? [text, highlight] : [highlight, text];
  const outline = assColor(options.outline, '#000000');
  const font = (options.font ?? 'Inter').replace(/,/g, ' ');
  const head = [
    '[Script Info]',
    '; Made with Omni (@omni/speech)',
    'ScriptType: v4.00+',
    `PlayResX: ${width}`,
    `PlayResY: ${height}`,
    'WrapStyle: 2',
    'ScaledBorderAndShadow: yes',
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    `Style: Default,${font},${size},${primary},${secondary},${outline},&H80000000,0,0,0,0,100,100,0,0,1,${Math.max(1, Math.round(size / 16))},0,2,${margin},${margin},${margin},1`,
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
  ];
  const events = captions.map((c) => {
    let line: string;
    if (words === undefined) {
      line = c.lines.map((l) => directed(escapeAss(l.text), c)).join('\\N');
    } else {
      // Word starts inside the caption, in order: each \k runs from one word's start to the next's.
      const order: number[] = [];
      for (const line of c.lines)
        for (const run of line.runs) if (order[order.length - 1] !== run.word) order.push(run.word);
      const starts = new Map<number, number>();
      let floor = c.start;
      for (const w of order) {
        const s = Math.min(Math.max(words[w]?.start ?? floor, floor), c.end);
        starts.set(w, s);
        floor = s;
      }
      let cursor = c.start;
      let previous = -1;
      line = c.lines
        .map((l) =>
          directed(
            joinRuns(l.runs, (run) => {
              if (run.word === previous) return escapeAss(run.text);
              previous = run.word;
              const start = starts.get(run.word) ?? cursor;
              const at = order.indexOf(run.word);
              const next = at + 1 < order.length ? (starts.get(order[at + 1] as number) ?? c.end) : c.end;
              const lead = Math.round((start - cursor) * 100);
              cursor = next;
              return `${lead > 0 ? `{\\k${lead}}` : ''}{\\k${Math.max(0, Math.round((next - start) * 100))}}${escapeAss(run.text)}`;
            }),
            c,
          ),
        )
        .join('\\N');
    }
    return `Dialogue: 0,${assTimestamp(c.start)},${assTimestamp(c.end)},Default,,0,0,0,,${line}`;
  });
  return `${[...head, ...events].join('\n')}\n`;
}
