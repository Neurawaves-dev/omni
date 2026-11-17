/**
 * Keyword cues, property tests (T21d): over random lesson plans, random speech and random chunkings of the
 * transcript, a visual is never shown before its phrase is spoken, each is shown once, in the order of the plan, and
 * the board is complete when a step ends. An independent reference (a plain search over the words spoken) must agree
 * with the tracker after every event, whatever the chunking, in English and in Arabic.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { type LessonPlan, PlanTracker } from './plan.ts';

type Lang = 'en' | 'ar';

const VOCAB: Record<Lang, string[]> = {
  en: ['alpha', 'bravo', 'charlie', 'delta', 'echo', 'foxtrot', 'golf', 'hotel', 'india', 'juliet', 'kilo', 'lima'],
  ar: ['كتاب', 'قلم', 'بيت', 'شمس', 'قمر', 'نهر', 'جبل', 'بحر', 'سماء', 'نجم', 'ورد', 'غيم'],
};
const NOISE: Record<Lang, string[]> = {
  en: ['red', 'then', 'also', 'very', 'blue'],
  ar: ['هذا', 'ثم', 'أيضا', 'جدا', 'هنا'],
};

/** A plan as numbers: per step, per visual, its phrase alternatives as indexes into the vocabulary. */
type Spec = { visuals: { phrases: number[][] }[] }[];

const specArb: fc.Arbitrary<Spec> = fc.array(
  fc.record({
    visuals: fc.array(
      fc.record({
        phrases: fc.array(fc.array(fc.integer({ min: 0, max: 11 }), { minLength: 1, maxLength: 3 }), {
          minLength: 1,
          maxLength: 2,
        }),
      }),
      { maxLength: 3 },
    ),
  }),
  { minLength: 1, maxLength: 4 },
);

type Entry = { id: string; step: number; phrases: string[][] };

function planOf(spec: Spec, lang: Lang): { plan: LessonPlan; entries: Entry[] } {
  const entries: Entry[] = [];
  const plan: LessonPlan = {
    steps: spec.map((s, i) => ({
      id: `s${i}`,
      title: { [lang]: `Step ${i}` },
      visuals: s.visuals.map((v) => {
        const id = `v${entries.length}`;
        const phrases = v.phrases.map((p) => p.map((w) => VOCAB[lang][w] as string));
        entries.push({ id, step: i, phrases });
        return { id, cues: [['show', id]] as const, say: { [lang]: phrases.map((p) => p.join(' ')) } };
      }),
    })),
  };
  return { plan, entries };
}

type Say = { kind: 'say'; words: string[]; written: string[]; cuts: number[] };
type Goto = { kind: 'goto'; step: number };
type Event = Say | Goto;
type Decoration = [boolean, boolean, string];

/** A word as a speaker or transcript might write it: case, or article and diacritics, and punctuation. */
function decorate(word: string, lang: Lang, [a, b, mark]: Decoration): string {
  if (lang === 'en') return `${a ? word.toUpperCase() : word}${mark}`;
  const first = Array.from(word)[0] as string;
  const marked = b ? `${first}\u064E${word.slice(first.length)}` : word;
  return `${a ? 'ال' : ''}${marked}${mark === '.' ? '.' : ''}`;
}

function eventsArb(spec: Spec, lang: Lang): fc.Arbitrary<Event[]> {
  const phrases = spec.flatMap((s) => s.visuals.flatMap((v) => v.phrases));
  const word = fc.oneof(fc.constantFrom(...(VOCAB[lang] as string[])), fc.constantFrom(...(NOISE[lang] as string[])));
  const spoken: fc.Arbitrary<string[]> = fc.oneof(
    word.map((w) => [w]),
    phrases.length === 0
      ? word.map((w) => [w])
      : fc.constantFrom(...phrases).map((p) => p.map((w) => VOCAB[lang][w] as string)),
  );
  const decoration: fc.Arbitrary<Decoration> = fc.tuple(fc.boolean(), fc.boolean(), fc.constantFrom('', ',', '.'));
  const say = fc
    .record({
      parts: fc.array(spoken, { maxLength: 4 }),
      deco: fc.array(decoration, { minLength: 12, maxLength: 12 }),
      cuts: fc.array(fc.nat({ max: 400 }), { maxLength: 8 }),
    })
    .map(({ parts, deco, cuts }): Event => {
      const words = parts.flat();
      return { kind: 'say', words, written: words.map((w, k) => decorate(w, lang, deco[k] as Decoration)), cuts };
    });
  const goto = fc.integer({ min: 0, max: spec.length }).map((step): Event => ({ kind: 'goto', step }));
  return fc.array(fc.oneof({ weight: 4, arbitrary: say }, { weight: 1, arbitrary: goto }), { maxLength: 12 });
}

/** The text cut into pieces at the given positions (mid-word included). */
function pieces(text: string, cuts: number[]): string[] {
  const at = [...new Set(cuts.map((c) => c % (text.length + 1)).filter((c) => c > 0 && c < text.length))].sort(
    (x, y) => x - y,
  );
  const out: string[] = [];
  let from = 0;
  for (const c of at) {
    out.push(text.slice(from, c));
    from = c;
  }
  out.push(text.slice(from));
  return out;
}

const SEP = '\u0001';

/**
 * The reference: the words spoken as one list, searched as joined text. It shares nothing with the tracker but the
 * rules: a visual waits for its phrase after the previous one (or after the last move), the earliest ending
 * alternative wins, and a move forward shows the unfired visuals of the steps before it.
 */
class Reference {
  readonly fired: [id: string, reason: 'phrase' | 'step-end'][] = [];
  readonly #entries: Entry[];
  readonly #steps: number;
  readonly #words: string[] = [];
  #cursor = 0;
  #floor = 0;

  constructor(entries: Entry[], steps: number) {
    this.#entries = entries;
    this.#steps = steps;
  }

  get #step(): number {
    return Math.max(this.#floor, this.#entries[this.fired.length - 1]?.step ?? 0);
  }

  say(words: string[]): void {
    this.#words.push(...words);
    for (let e = this.#entries[this.fired.length]; e !== undefined; e = this.#entries[this.fired.length]) {
      const hay = `${SEP}${this.#words.slice(this.#cursor).join(SEP)}${SEP}`;
      let end = -1;
      for (const p of e.phrases) {
        const at = hay.indexOf(`${SEP}${p.join(SEP)}${SEP}`);
        if (at < 0) continue;
        const last = this.#cursor + (hay.slice(0, at).split(SEP).length - 1) + p.length - 1;
        if (end < 0 || last < end) end = last;
      }
      if (end < 0) return;
      this.fired.push([e.id, 'phrase']);
      this.#cursor = end + 1;
    }
  }

  goto(step: number): void {
    if (step <= this.#step) return;
    for (
      let e = this.#entries[this.fired.length];
      e !== undefined && e.step < step;
      e = this.#entries[this.fired.length]
    ) {
      this.fired.push([e.id, 'step-end']);
    }
    this.#floor = Math.max(this.#floor, Math.min(step, this.#steps));
    this.#cursor = this.#words.length;
  }
}

/** Run a script through the tracker and the reference, comparing them after every event. */
function run(spec: Spec, lang: Lang, events: Event[]) {
  const { plan, entries } = planOf(spec, lang);
  const tracker = new PlanTracker(plan, lang);
  const reference = new Reference(entries, plan.steps.length);
  const fires: { id: string; reason: string }[] = [];
  let t = 0;
  for (const event of events) {
    if (event.kind === 'say') {
      const text = `${event.written.join(' ')} `;
      for (const piece of pieces(text, event.cuts)) {
        for (const f of tracker.hear(piece, ++t)) fires.push({ id: f.visual.id, reason: f.reason });
      }
      reference.say(event.words);
    } else {
      for (const f of tracker.goto(event.step, ++t)) fires.push({ id: f.visual.id, reason: f.reason });
      reference.goto(event.step);
      // Complete at the end of a step: everything before the step is shown.
      for (const e of entries) if (e.step < event.step) expect(tracker.fired).toContain(e.id);
    }
    expect(fires.map((f) => [f.id, f.reason])).toEqual(reference.fired);
  }
  return { tracker, fires, entries };
}

const scenario = (lang: Lang) => specArb.chain((spec) => fc.tuple(fc.constant(spec), eventsArb(spec, lang)));

describe.each(['en', 'ar'] as const)('keyword cues, property tests (%s)', (lang) => {
  it('agrees with a plain search over the words spoken, in any chunking', () => {
    fc.assert(
      fc.property(scenario(lang), ([spec, events]) => {
        run(spec, lang, events);
      }),
      { numRuns: 250 },
    );
  });

  it('never shows a visual before its phrase is spoken', () => {
    fc.assert(
      fc.property(scenario(lang), ([spec, events]) => {
        const { plan, entries } = planOf(spec, lang);
        const phrasesOf = new Map(entries.map((e) => [e.id, e.phrases]));
        const tracker = new PlanTracker(plan, lang);
        // The words whole so far, and where the next phrase must start (after the last match or move).
        const said: string[] = [];
        let from = 0;
        let t = 0;
        for (const event of events) {
          if (event.kind === 'goto') {
            // Only a move forward counts the words so far as the steps before; staying or going back changes nothing.
            const forward = event.step > tracker.step;
            tracker.goto(event.step, ++t);
            if (forward) from = said.length;
            continue;
          }
          const text = `${event.written.join(' ')} `;
          let fed = 0;
          for (const piece of pieces(text, event.cuts)) {
            fed += piece.length;
            // A word is whole once a space follows it in what has been fed.
            const whole = (text.slice(0, fed).match(/ /g) ?? []).length;
            const heard = [...said, ...event.words.slice(0, whole)];
            for (const f of tracker.hear(piece, ++t)) {
              const alternatives = phrasesOf.get(f.visual.id) as string[][];
              let end = -1;
              for (const p of alternatives) {
                for (let s = from; s + p.length <= heard.length; s++) {
                  if (p.every((w, j) => heard[s + j] === w)) {
                    if (end < 0 || s + p.length - 1 < end) end = s + p.length - 1;
                    break;
                  }
                }
              }
              expect(end >= 0, `${f.visual.id} was shown before its phrase was spoken`).toBe(true);
              from = end + 1;
            }
          }
          said.push(...event.words);
        }
      }),
      { numRuns: 250 },
    );
  });

  it('shows each visual once, in the order of the plan, and everything when the lesson ends', () => {
    fc.assert(
      fc.property(scenario(lang), ([spec, events]) => {
        const { tracker, fires, entries } = run(spec, lang, events);
        const ids = fires.map((f) => f.id);
        expect(new Set(ids).size).toBe(ids.length);
        expect(ids).toEqual(entries.slice(0, ids.length).map((e) => e.id));
        const end = tracker.end(1e6);
        expect([...ids, ...end.map((f) => f.visual.id)]).toEqual(entries.map((e) => e.id));
        expect(end.every((f) => f.reason === 'step-end')).toBe(true);
        expect(tracker.finished).toBe(true);
        expect(tracker.end(1e6 + 1)).toEqual([]);
      }),
      { numRuns: 250 },
    );
  });
});
