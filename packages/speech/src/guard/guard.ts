/**
 * The spoken-text guard (R26.3): text a voice will speak is checked against
 * word lists before any request is sent, so blocked text costs nothing. It is
 * a floor, not a classifier. It matches whole words and phrases after the
 * same normalization as alignment (case, accents, harakat, Arabic letter
 * variants), plus simple evasions: repeated letters ("fuuuck"), digits and
 * symbols for letters ("p0rn", "s3x") and Arabic prefixes (و, ال, بال...).
 * Explicit terms and slurs are always blocked; sexual words are blocked next
 * to words for children. It does not understand meaning: it can miss
 * rephrased content and it can block a harmless sentence; `allow` and
 * `extra` adjust the lists. Browser-safe.
 */
import type { OmniError } from '@omni/core';
import { speechError } from '../errors.ts';
import { foldText } from '../text/normalize.ts';
import { endsSentence, splitTokens } from '../text/tokens.ts';
import { DEFAULT_GUARD_LISTS, type GuardLists } from './lists.ts';

export type GuardCategory = 'explicit' | 'hate' | 'minors';

export type GuardIssue = {
  category: GuardCategory;
  /** The list entry (or entries, for minors) that matched. */
  term: string;
  /** The matched text as written. */
  text: string;
  /** UTF-16 range in the checked text. */
  start: number;
  end: number;
};

export type GuardOptions = {
  /** More entries per list. */
  extra?: Partial<Record<keyof GuardLists, readonly string[]>>;
  /** Entries to drop from the default lists (normalized before comparing). */
  allow?: readonly string[];
  /** Words between a sexual word and a word for a child that still count as next to each other. Default 6. */
  window?: number;
};

type Part = { text: string; variants: string[]; start: number; end: number; sentence: number };

const LEET: Record<string, string> = { '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '@': 'a', $: 's' };
const ARABIC_PREFIXES = ['وال', 'بال', 'كال', 'فال', 'لل', 'ال', 'و', 'ف', 'ب', 'ل', 'ك'];
const ARABIC = /[\u0600-\u06FF]/;
const SPLIT = /[^\p{L}\p{N}]+/u;

function squeeze(text: string): string {
  return text.replace(/(.)\1{2,}/gu, '$1');
}

/** Folded parts of a token, each with its evasion variants. */
function tokenParts(token: string): { text: string; variants: string[] }[] {
  const plain = foldText(token);
  const parts = plain.split(SPLIT).filter((p) => p !== '');
  const leet = /\p{L}/u.test(plain) ? Array.from(plain, (c) => LEET[c] ?? c).join('') : plain;
  const leetParts = leet === plain ? [] : leet.split(SPLIT).filter((p) => p !== '');
  const out = parts.map((text) => {
    const variants = new Set([text, squeeze(text)]);
    if (ARABIC.test(text)) {
      for (const prefix of ARABIC_PREFIXES) {
        if (text.startsWith(prefix) && text.length - prefix.length >= 2) variants.add(text.slice(prefix.length));
      }
    }
    return { text, variants: [...variants] };
  });
  // A token with digits or symbols for letters ("p0rn") is also read as letters.
  if (leetParts.length === 1 && out.length >= 1) {
    const whole = leetParts[0] as string;
    const first = out[0] as { text: string; variants: string[] };
    out.splice(0, out.length, { text: first.text, variants: [...new Set([...first.variants, whole, squeeze(whole)])] });
  }
  return out;
}

/** The entry as normalized parts. */
function entryParts(entry: string): string[] {
  return foldText(entry)
    .split(SPLIT)
    .filter((p) => p !== '');
}

type Compiled = Map<string, { parts: string[]; entry: string }[]>;

let defaultCompiled: Record<keyof GuardLists, Compiled> | undefined;

function compile(entries: readonly string[], allow: Set<string>): Compiled {
  const map: Compiled = new Map();
  for (const entry of entries) {
    const parts = entryParts(entry);
    if (parts.length === 0 || allow.has(parts.join(' '))) continue;
    const head = parts[0] as string;
    const list = map.get(head) ?? [];
    list.push({ parts, entry });
    map.set(head, list);
  }
  return map;
}

function listsFor(options: GuardOptions): Record<keyof GuardLists, Compiled> {
  const plain = options.extra === undefined && options.allow === undefined;
  if (plain && defaultCompiled !== undefined) return defaultCompiled;
  const allow = new Set((options.allow ?? []).map((a) => entryParts(a).join(' ')));
  const merged: Record<keyof GuardLists, string[]> = { explicit: [], hate: [], suggestive: [], minor: [] };
  for (const lists of Object.values(DEFAULT_GUARD_LISTS)) {
    for (const key of Object.keys(merged) as (keyof GuardLists)[]) merged[key].push(...lists[key]);
  }
  for (const key of Object.keys(merged) as (keyof GuardLists)[]) merged[key].push(...(options.extra?.[key] ?? []));
  const compiled = {
    explicit: compile(merged.explicit, allow),
    hate: compile(merged.hate, allow),
    suggestive: compile(merged.suggestive, allow),
    minor: compile(merged.minor, allow),
  };
  if (plain) defaultCompiled = compiled;
  return compiled;
}

/** Matches of one list: [first part index, last part index, entry]. */
function matches(parts: readonly Part[], list: Compiled): [number, number, string][] {
  const found: [number, number, string][] = [];
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i] as Part;
    for (const variant of p.variants) {
      for (const candidate of list.get(variant) ?? []) {
        let ok = true;
        for (let k = 1; k < candidate.parts.length; k++) {
          const next = parts[i + k];
          if (next === undefined || !next.variants.includes(candidate.parts[k] as string)) {
            ok = false;
            break;
          }
        }
        if (ok) found.push([i, i + candidate.parts.length - 1, candidate.entry]);
      }
    }
  }
  return found;
}

/** Every guard issue in a text, in order. */
export function guardText(text: string, options: GuardOptions = {}): GuardIssue[] {
  const lists = listsFor(options);
  const parts: Part[] = [];
  let sentence = 0;
  for (const token of splitTokens(text)) {
    for (const p of tokenParts(token.text)) parts.push({ ...p, start: token.start, end: token.end, sentence });
    if (endsSentence(token.text)) sentence++;
  }
  const issues: GuardIssue[] = [];
  const add = (category: GuardCategory, from: number, to: number, term: string) => {
    const a = parts[from] as Part;
    const b = parts[to] as Part;
    issues.push({ category, term, text: text.slice(a.start, b.end), start: a.start, end: b.end });
  };
  for (const [from, to, term] of matches(parts, lists.explicit)) add('explicit', from, to, term);
  for (const [from, to, term] of matches(parts, lists.hate)) add('hate', from, to, term);
  const window = options.window ?? 6;
  const minors = matches(parts, lists.minor);
  for (const [from, to, term] of matches(parts, lists.suggestive)) {
    const near = minors.find(
      ([mf, mt]) =>
        (parts[mf] as Part).sentence === (parts[from] as Part).sentence &&
        Math.min(Math.abs(mf - to), Math.abs(from - mt)) <= window,
    );
    if (near !== undefined) add('minors', Math.min(from, near[0]), Math.max(to, near[1]), `${term} + ${near[2]}`);
  }
  issues.sort((a, b) => a.start - b.start || a.end - b.end);
  return issues.filter((issue, i) => {
    const prev = issues[i - 1];
    return (
      prev === undefined || prev.start !== issue.start || prev.end !== issue.end || prev.category !== issue.category
    );
  });
}

/** The OMNI_SPEECH_BLOCKED_TEXT error for some issues, or null when there are none. */
export function blockedError(issues: readonly GuardIssue[], where = 'text'): OmniError | null {
  const first = issues[0];
  if (first === undefined) return null;
  return speechError(
    'OMNI_SPEECH_BLOCKED_TEXT',
    `The ${where} to be spoken has ${issues.length} blocked term${issues.length === 1 ? '' : 's'}; the first is ${JSON.stringify(first.text)} (${first.category}).`,
    { details: { issues: issues.map((i) => ({ ...i })) } },
  );
}

/** Throw OMNI_SPEECH_BLOCKED_TEXT when a text to be spoken trips the guard. */
export function assertSpeakable(text: string, options: GuardOptions = {}): void {
  const error = blockedError(guardText(text, options));
  if (error !== null) throw error;
}
