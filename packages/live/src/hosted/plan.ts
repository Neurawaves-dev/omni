/**
 * Lesson plans and keyword cues for the hosted engine on a platform model
 * (design 15b, T21d). When the platform's own model writes the replies, no
 * Omni route sees the text, so a cue cannot be cut out of it. The lesson plan
 * replaces inline cues: each step lists its visuals, and each visual lists
 * the phrases that show it, per language. The tracker watches the platform's
 * playback-paced transcript and fires a visual once, when its phrase has been
 * spoken. Nothing here depends on the model writing any markup, and nothing
 * reads a clock or a random number: the same transcript in any chunking gives
 * the same fires.
 *
 * - Phrases are matched over @omni/speech's normalization (case, accents,
 *   Arabic diacritics and letter variants, digits as words), and for Arabic
 *   also without the definite article and its one-letter prefixes.
 * - Visuals fire in the order of the plan. A visual waits for its phrase; the
 *   ones after it wait for it.
 * - A step ends when the lesson leaves it (`goto` to a later step, or `end`):
 *   every visual still unfired in the steps before is shown then, in order, so
 *   the board is complete.
 * - A word counts once a space follows it, or `settle()` says the transcript
 *   paused, so half a word never fires a visual.
 * Browser-safe.
 */
import { normalizeText } from '@omni/speech/core';
import { liveError } from '../errors.ts';

/** One cue of a visual: a verb of the cue card and its arguments, for example `['show', 'tri']`. */
export type PlanCue = readonly [verb: string, ...args: string[]];

export type PlanVisual = {
  /** Unique in the plan. */
  id: string;
  /** What the visual does, run together when it fires. */
  cues: readonly PlanCue[];
  /** Trigger phrases by language ("en", "ar"). The first is the one the model is asked to say; any of them fires. */
  say: Readonly<Record<string, readonly string[]>>;
  /** What appears, in a few words by language, for the model's plan. */
  note?: Readonly<Record<string, string>>;
};

export type PlanStep = {
  /** Unique in the plan. */
  id: string;
  /** The step's title by language. */
  title: Readonly<Record<string, string>>;
  visuals: readonly PlanVisual[];
};

export type LessonPlan = { steps: readonly PlanStep[] };

/** Why a visual fired: its phrase was heard, or its step ended before that. */
export type FireReason = 'phrase' | 'step-end';

export type PlanFire = {
  visual: PlanVisual;
  /** Index of its step. */
  step: number;
  /** Index among the step's visuals. */
  index: number;
  reason: FireReason;
  /** The phrase heard (as written in the plan), for `phrase`. */
  phrase?: string;
  /** Time the last word of the phrase finished arriving (for `step-end`: the time of the call). */
  time: number;
};

type Entry = {
  visual: PlanVisual;
  step: number;
  index: number;
  /** Phrase alternatives, normalized, with the text as written. */
  phrases: { tokens: string[]; text: string }[];
};

/** The primary language subtag, lower case: "ar-EG" is "ar". */
export const primaryLanguage = (tag: string): string => (tag.split(/[-_]/)[0] ?? 'en').toLowerCase();

/** What a language-keyed record says for a language tag (its own entry, else the primary subtag's). */
export function forLanguage<T>(record: Readonly<Record<string, T>> | undefined, lang: string): T | undefined {
  return record?.[lang] ?? record?.[primaryLanguage(lang)];
}

/** Arabic: the definite article and its one-letter prefixes, kept off the front of a word of three letters or more. */
const AR_ARTICLE = /^(?:[\u0648\u0641\u0628\u0643\u0644]?\u0627\u0644|\u0644\u0644)(?=\p{L}{2,})/u;

/** A normalized part as the matcher compares it. */
function stem(part: string, lang: string): string {
  return lang === 'ar' ? part.replace(AR_ARTICLE, '') : part;
}

/** The normalized, stemmed words of a text. */
export function phraseTokens(text: string, lang: string): string[] {
  const language = primaryLanguage(lang);
  return normalizeText(text, language).map((p) => stem(p, language));
}

/**
 * Check a plan for a language, throwing OMNI_LIVE_BAD_OPTIONS with the first problem: duplicate ids, a visual with
 * no cue, or one with no usable phrase in the language.
 */
export function validatePlan(plan: LessonPlan, lang: string): void {
  const bad = (why: string) => liveError('OMNI_LIVE_BAD_OPTIONS', `The lesson plan is invalid: ${why}.`);
  if (plan?.steps === undefined || plan.steps.length === 0) throw bad('it has no steps');
  const stepIds = new Set<string>();
  const visualIds = new Set<string>();
  for (const step of plan.steps) {
    if (typeof step.id !== 'string' || step.id === '' || stepIds.has(step.id))
      throw bad(`step id "${step.id}" is missing or repeated`);
    stepIds.add(step.id);
    for (const visual of step.visuals) {
      if (typeof visual.id !== 'string' || visual.id === '' || visualIds.has(visual.id)) {
        throw bad(`visual id "${visual.id}" is missing or repeated`);
      }
      visualIds.add(visual.id);
      if (visual.cues.length === 0 || visual.cues.some((c) => typeof c[0] !== 'string' || c[0] === '')) {
        throw bad(`visual "${visual.id}" has no cue, or a cue without a verb`);
      }
      const phrases = forLanguage(visual.say, lang) ?? [];
      if (!phrases.some((p) => phraseTokens(p, lang).length > 0)) {
        throw bad(`visual "${visual.id}" has no trigger phrase in "${lang}"`);
      }
    }
  }
}

/** A found phrase: where it ends in the tokens, and which one. */
function findPhrase(
  tokens: readonly string[],
  from: number,
  phrases: readonly { tokens: string[]; text: string }[],
): { end: number; text: string } | null {
  let best: { end: number; text: string } | null = null;
  for (const phrase of phrases) {
    const n = phrase.tokens.length;
    if (n === 0) continue;
    for (let i = from; i + n <= tokens.length; i++) {
      if (best !== null && i + n - 1 >= best.end) break;
      let same = true;
      for (let k = 0; k < n; k++) {
        if (tokens[i + k] !== phrase.tokens[k]) {
          same = false;
          break;
        }
      }
      if (same) {
        best = { end: i + n - 1, text: phrase.text };
        break;
      }
    }
  }
  return best;
}

/** Tokens kept before the cursor are dropped once this many have been consumed. */
const TRIM_AT = 512;

export class PlanTracker {
  readonly plan: LessonPlan;
  readonly lang: string;
  readonly #entries: Entry[];
  #next = 0;
  /** The step the lesson has been moved to: visuals of earlier steps are all shown. */
  #floor = 0;
  #tokens: string[] = [];
  #times: number[] = [];
  /** Tokens before this index belong to earlier steps or to phrases already matched. */
  #cursor = 0;
  /** The last word so far, with no space after it yet, and when it last grew. */
  #pending = '';
  #pendingAt = 0;

  constructor(plan: LessonPlan, lang: string) {
    validatePlan(plan, lang);
    this.plan = plan;
    this.lang = lang;
    this.#entries = plan.steps.flatMap((step, s) =>
      step.visuals.map((visual, index) => ({
        visual,
        step: s,
        index,
        phrases: (forLanguage(visual.say, lang) ?? [])
          .map((text) => ({ tokens: phraseTokens(text, lang), text }))
          .filter((p) => p.tokens.length > 0),
      })),
    );
  }

  /** The step the lesson is in: the later of the one moved to and the one of the last visual shown (0 before any). */
  get step(): number {
    const last = this.#entries[this.#next - 1];
    return Math.max(this.#floor, last?.step ?? 0);
  }

  /** Every visual has been shown. */
  get finished(): boolean {
    return this.#next >= this.#entries.length;
  }

  /** Visuals not shown yet. */
  get remaining(): number {
    return this.#entries.length - this.#next;
  }

  /** Visual ids shown so far, in order. */
  get fired(): string[] {
    return this.#entries.slice(0, this.#next).map((e) => e.visual.id);
  }

  /**
   * The step a `goto` names, as an index (the number of steps means "the end"): a number from 1, a numeric string,
   * a step id, or "end". Throws OMNI_LIVE_TOOL for anything else, so the model gets an error it can act on.
   */
  resolve(step: string | number): number {
    const steps = this.plan.steps;
    const range = `The lesson has steps 1 to ${steps.length} (${steps.map((s) => s.id).join(', ')}), or "end".`;
    const unknown = (what: string) => liveError('OMNI_LIVE_TOOL', `goto_step: no step ${what}. ${range}`);
    let n: number;
    if (typeof step === 'number') n = step;
    else {
      const text = step.trim().toLowerCase();
      if (/^(?:end|done|finish|finished|complete)$/.test(text)) return steps.length;
      if (/^\d+$/.test(text)) n = Number(text);
      else {
        const at = steps.findIndex((s) => s.id.toLowerCase() === text);
        if (at < 0) throw unknown(`"${step.slice(0, 40)}"`);
        return at;
      }
    }
    if (!Number.isInteger(n) || n < 1 || n > steps.length + 1) throw unknown(String(n));
    return n - 1;
  }

  /** Add transcript text that arrived at time `at`. Returns the visuals it showed, in order. */
  hear(text: string, at: number): PlanFire[] {
    if (text === '') return [];
    const joined = this.#pending + text;
    const boundary = /^([\s\S]*\s)(\S*)$/u.exec(joined);
    if (boundary === null) {
      this.#pending = joined;
      this.#pendingAt = at;
      return [];
    }
    const complete = boundary[1] as string;
    const rest = boundary[2] as string;
    // A word that was already whole before this chunk began (it starts with the space) finished arriving earlier.
    const first = this.#pending !== '' && /^\s/u.test(text) ? this.#pendingAt : at;
    this.#pending = rest;
    if (rest !== '') this.#pendingAt = at;
    this.#add(complete, first, at);
    return this.#scan();
  }

  /** The transcript paused or a segment ended: the last word counts. Returns the visuals it showed. */
  settle(): PlanFire[] {
    if (this.#pending === '') return [];
    const word = this.#pending;
    this.#pending = '';
    this.#add(word, this.#pendingAt, this.#pendingAt);
    return this.#scan();
  }

  /**
   * The lesson moves to step index `step` (the number of steps ends it). Moving forward, the transcript so far
   * counts as the steps before, and every visual still unfired in them is shown now, in order (`step-end`). Moving
   * back or staying changes nothing.
   */
  goto(step: number, at: number): PlanFire[] {
    const target = Math.min(Math.max(0, Math.trunc(step)), this.plan.steps.length);
    const out = this.settle();
    if (target <= this.step) return out;
    while (this.#next < this.#entries.length && (this.#entries[this.#next] as Entry).step < target) {
      out.push(this.#fire(this.#entries[this.#next++] as Entry, 'step-end', at));
    }
    this.#floor = Math.max(this.#floor, target);
    this.#cursor = this.#tokens.length;
    return out;
  }

  /** The lesson ends: every visual still unfired is shown now. */
  end(at: number): PlanFire[] {
    return this.goto(this.plan.steps.length, at);
  }

  #add(text: string, firstAt: number, at: number): void {
    const words = text.split(/\s+/u).filter((w) => w !== '');
    words.forEach((word, i) => {
      for (const token of phraseTokens(word, this.lang)) {
        this.#tokens.push(token);
        this.#times.push(i === 0 ? firstAt : at);
      }
    });
  }

  #scan(): PlanFire[] {
    const out: PlanFire[] = [];
    for (let entry = this.#entries[this.#next]; entry !== undefined; entry = this.#entries[this.#next]) {
      const hit = findPhrase(this.#tokens, this.#cursor, entry.phrases);
      if (hit === null) break;
      this.#next++;
      this.#cursor = hit.end + 1;
      out.push(this.#fire(entry, 'phrase', this.#times[hit.end] as number, hit.text));
    }
    if (this.#cursor >= TRIM_AT) {
      this.#tokens.splice(0, this.#cursor);
      this.#times.splice(0, this.#cursor);
      this.#cursor = 0;
    }
    return out;
  }

  #fire(entry: Entry, reason: FireReason, time: number, phrase?: string): PlanFire {
    return {
      visual: entry.visual,
      step: entry.step,
      index: entry.index,
      reason,
      time,
      ...(phrase === undefined ? {} : { phrase }),
    };
  }
}

export type PlanCardOptions = {
  /** BCP-47 tag of the lesson. */
  lang: string;
  /** The name of the lesson's language in English, for "Reply in ...". Default: the tag. */
  language?: string;
};

/**
 * The lesson plan as a section of the model's system prompt: the steps in order, the words that make each visual
 * appear, and when to call `goto_step`. The model is asked to say the words naturally, never to mention the board or
 * the plan, and to put no markup in its speech. Pair it with the topic's own instructions.
 */
export function planCard(plan: LessonPlan, options: PlanCardOptions): string {
  const lang = options.lang;
  const total = plan.steps.length;
  const lines: string[] = [
    `Lesson plan. Teach it in ${total} steps, in order, in short spoken sentences, one idea at a time. Reply in ${options.language ?? lang}.`,
    'The board draws itself while you talk: each key phrase below, spoken once in your own sentence, in this order, makes its picture appear. Say the exact words as written. Never read the plan aloud, never mention the board, key phrases or tools, and write only plain words to be spoken: no brackets, markup, lists or stage directions.',
  ];
  plan.steps.forEach((step, s) => {
    lines.push(`Step ${s + 1}: ${forLanguage(step.title, lang) ?? step.id}`);
    for (const visual of step.visuals) {
      const phrases = (forLanguage(visual.say, lang) ?? []).slice(0, 2).map((p) => `"${p}"`);
      const note = forLanguage(visual.note, lang);
      lines.push(`- say ${phrases.join(' or ')}${note === undefined ? '' : `: ${note}`}`);
    }
  });
  lines.push(
    `When a step is finished, call the tool goto_step with the next step's number (${total > 1 ? '2' : '1'}, and so on). After the last step call goto_step with "end", then ask whether the learner has questions. If the learner asks something, answer it in the current step and carry on.`,
  );
  return lines.join('\n');
}
