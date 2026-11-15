/** French number words: cardinals (traditional spelling, with "et" and plural "vingts" and "cents"), ordinals and decimals. */

const UNITS = [
  'zéro',
  'un',
  'deux',
  'trois',
  'quatre',
  'cinq',
  'six',
  'sept',
  'huit',
  'neuf',
  'dix',
  'onze',
  'douze',
  'treize',
  'quatorze',
  'quinze',
  'seize',
];
const TENS: Record<number, string> = { 2: 'vingt', 3: 'trente', 4: 'quarante', 5: 'cinquante', 6: 'soixante' };

/** 0 to 99. `final`: nothing follows, so 80 takes its plural "s". */
function under100(n: number, final: boolean): string {
  if (n <= 16) return UNITS[n] as string;
  if (n < 20) return `dix-${UNITS[n - 10]}`;
  const tens = Math.floor(n / 10);
  const unit = n % 10;
  if (tens === 7) return unit === 1 ? 'soixante-et-onze' : `soixante-${under100(10 + unit, final)}`;
  if (tens === 8) return unit === 0 ? (final ? 'quatre-vingts' : 'quatre-vingt') : `quatre-vingt-${UNITS[unit]}`;
  if (tens === 9) return `quatre-vingt-${under100(10 + unit, final)}`;
  const word = TENS[tens] as string;
  if (unit === 0) return word;
  return unit === 1 ? `${word}-et-un` : `${word}-${UNITS[unit]}`;
}

/** 0 to 999. `final`: nothing (or a noun like "millions") follows, so "cents" and "vingts" take their "s". */
function under1000(n: number, final: boolean): string {
  const hundreds = Math.floor(n / 100);
  const rest = n % 100;
  if (hundreds === 0) return under100(rest, final);
  const head = hundreds === 1 ? 'cent' : `${UNITS[hundreds]} cent${rest === 0 && final ? 's' : ''}`;
  return rest === 0 ? head : `${head} ${under100(rest, final)}`;
}

const BIG: [number, string, string][] = [
  [1e12, 'billion', 'billions'],
  [1e9, 'milliard', 'milliards'],
  [1e6, 'million', 'millions'],
];

/** "mille deux cent trente-quatre". Integers from 0 to 10^15 - 1. */
export function cardinalFr(n: number): string {
  if (n === 0) return 'zéro';
  const parts: string[] = [];
  let rest = n;
  for (const [size, one, many] of BIG) {
    const count = Math.floor(rest / size);
    if (count > 0) {
      parts.push(count === 1 ? `un ${one}` : `${under1000(count, true)} ${many}`);
      rest -= count * size;
    }
  }
  const thousands = Math.floor(rest / 1000);
  if (thousands > 0) {
    // "mille" never takes "un" or a plural, and the number before it drops its "s".
    parts.push(thousands === 1 ? 'mille' : `${under1000(thousands, false)} mille`);
    rest -= thousands * 1000;
  }
  if (rest > 0) parts.push(under1000(rest, true));
  return parts.join(' ');
}

/** "premier", "deuxième", "vingt-et-unième". `feminine` gives "première" for 1. */
export function ordinalFr(n: number, feminine = false): string {
  if (n === 1) return feminine ? 'première' : 'premier';
  const words = cardinalFr(n);
  const match = /([a-zéèêàç]+)$/.exec(words);
  if (match === null) return words;
  const last = match[1] as string;
  const stem = words.slice(0, words.length - last.length);
  let ordinal: string;
  if (last === 'un') ordinal = 'unième';
  else if (last === 'cinq') ordinal = 'cinquième';
  else if (last === 'neuf') ordinal = 'neuvième';
  else if (last.endsWith('s') && (last === 'vingts' || last === 'cents')) ordinal = `${last.slice(0, -1)}ième`;
  else if (last.endsWith('e')) ordinal = `${last.slice(0, -1)}ième`;
  else ordinal = `${last}ième`;
  return stem + ordinal;
}

/** Digits after the comma, read as a number with its leading zeros: "virgule zéro cinq". */
export function decimalsFr(digits: string): string {
  const zeros = /^0*/.exec(digits)?.[0].length ?? 0;
  const rest = digits.slice(zeros);
  const words = [...Array.from({ length: zeros }, () => 'zéro'), ...(rest === '' ? [] : [cardinalFr(Number(rest))])];
  return `virgule ${words.join(' ')}`;
}

export const FR_WORDS = {
  minus: 'moins',
  percent: 'pour cent',
  and: 'et',
  plus: 'plus',
  equals: 'égale',
  degrees: 'degrés',
  currency: { $: ['dollar', 'dollars'], '€': ['euro', 'euros'], '£': ['livre', 'livres'] },
} as const;
