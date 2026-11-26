/**
 * The film's captions as SRT: every narrated line at its place in the film, the live episode's own voice in the
 * two excerpts (cut where the film cuts, and left out where the narrator speaks over it), and the viewer's question
 * as it was transcribed.
 *
 *   node examples/film/captions.ts [-o out/film/omni-demo.srt]
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { buildCaptions, toSrt } from '@omni/speech';
import { FACTS } from '../live-agent/film.ts';
import { SHOWREEL } from '../showreel/showreel.ts';
import { FILM } from './film.ts';

type Word = { text: string; start: number; end: number };
const args = process.argv.slice(2);
const out = args.includes('-o') ? (args[args.indexOf('-o') + 1] as string) : 'out/film/omni-demo.srt';
const words: Word[] = [];

for (const line of FILM.lines) {
  const n = JSON.parse(readFileSync(line.json, 'utf8')) as { words: Word[] };
  for (const w of n.words) words.push({ text: w.text, start: line.start + w.start, end: line.start + w.end });
}

const take = (JSON.parse(readFileSync(join(FACTS.take, 'words.json'), 'utf8')) as Word[]).filter(
  // The tutor's last word, cut off under the viewer's question, is dropped from the captions.
  (w) =>
    FACTS.viewerStart === null ||
    FACTS.questionEnd === null ||
    !(w.start >= FACTS.viewerStart && w.start < FACTS.questionEnd),
);
const starts = FILM.starts as Record<string, number>;
/** Episode words in [from, to), placed at film time `at` for episode time `from`. */
const span = (from: number, to: number, at: number) => {
  for (const w of take) {
    if (w.start >= from && w.end <= to)
      words.push({ text: w.text, start: at + (w.start - from), end: at + (w.end - from) });
  }
};
const a = SHOWREEL.excerpts.a;
const b = SHOWREEL.excerpts.b;
span(a.from, a.to, starts.exA as number);
// The tutor explaining sits under the narrator's bridge line, which has its own captions: the tutor's captions begin
// with the first whole sentence after that line, so no fragment of a sentence appears alone.
const firstPart = FILM.gap.cutAt;
const tutorFrom =
  FACTS.sentences.find((x) => x.start >= b.from + SHOWREEL.quiet && x.start < (FACTS.viewerStart ?? 0))?.start ??
  b.from + firstPart;
span(tutorFrom, b.from + firstPart, (starts.exB as number) + (tutorFrom - b.from));
if (b.cut !== null) span(b.cut.to, b.to, (starts.exB as number) + firstPart);

// The viewer's question: the transcription the agent got, spread over the time it was spoken.
const events = readFileSync(join(FACTS.take, 'events.jsonl'), 'utf8')
  .trim()
  .split('\n')
  .map((l) => JSON.parse(l) as { kind: string; text?: string });
const heard = events.find((e) => e.kind === 'asr')?.text ?? '';
if (FACTS.viewerStart !== null && FACTS.questionEnd !== null && heard !== '') {
  const said = ['Viewer:', ...heard.split(/\s+/)];
  const t0 = (starts.exB as number) + (FACTS.viewerStart - b.from);
  const t1 = t0 + (FACTS.questionEnd - FACTS.viewerStart);
  said.forEach((text, i) => {
    const s = t0 + ((t1 - t0) * i) / said.length;
    words.push({ text, start: s, end: s + (t1 - t0) / said.length });
  });
}

words.sort((x, y) => x.start - y.start);
const caps = buildCaptions(
  words.map((w) => ({ text: w.text, start: w.start, end: w.end })),
  { lang: 'en', maxChars: 42, maxLines: 2 },
);
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, toSrt(caps));
process.stdout.write(`wrote ${out}: ${caps.length} captions, ${words.length} words, ${FILM.total.toFixed(1)} s\n`);
process.exit(0);
