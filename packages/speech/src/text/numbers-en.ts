/** English number words: cardinals, years, ordinals and decimals. */

const ONES = [
  'zero',
  'one',
  'two',
  'three',
  'four',
  'five',
  'six',
  'seven',
  'eight',
  'nine',
  'ten',
  'eleven',
  'twelve',
  'thirteen',
  'fourteen',
  'fifteen',
  'sixteen',
  'seventeen',
  'eighteen',
  'nineteen',
];
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
const SCALES = ['', 'thousand', 'million', 'billion', 'trillion'];

function under100(n: number): string {
  if (n < 20) return ONES[n] as string;
  const unit = n % 10;
  return `${TENS[Math.floor(n / 10)]}${unit === 0 ? '' : `-${ONES[unit]}`}`;
}

function under1000(n: number): string {
  const hundreds = Math.floor(n / 100);
  const rest = n % 100;
  const parts: string[] = [];
  if (hundreds > 0) parts.push(`${ONES[hundreds]} hundred`);
  if (rest > 0) parts.push(under100(rest));
  return parts.join(' ');
}

/** "one thousand two hundred thirty-four". Integers from 0 to 10^15 - 1. */
export function cardinalEn(n: number): string {
  if (n === 0) return 'zero';
  const groups: string[] = [];
  let rest = n;
  let scale = 0;
  while (rest > 0) {
    const group = rest % 1000;
    if (group > 0) groups.unshift(`${under1000(group)}${SCALES[scale] === '' ? '' : ` ${SCALES[scale]}`}`);
    rest = Math.floor(rest / 1000);
    scale++;
  }
  return groups.join(' ');
}

/** A four-digit year as it is read: 1990 "nineteen ninety", 1905 "nineteen oh five", 2024 "twenty twenty-four". */
export function yearEn(n: number): string | null {
  if (!((n >= 1100 && n <= 1999) || (n >= 2010 && n <= 2099))) return null;
  const high = Math.floor(n / 100);
  const low = n % 100;
  if (low === 0) return `${under100(high)} hundred`;
  return `${under100(high)} ${low < 10 ? `oh ${ONES[low]}` : under100(low)}`;
}

const IRREGULAR_ORDINALS: Record<string, string> = {
  one: 'first',
  two: 'second',
  three: 'third',
  five: 'fifth',
  eight: 'eighth',
  nine: 'ninth',
  twelve: 'twelfth',
};

/** "twenty-first", "one hundredth". */
export function ordinalEn(n: number): string {
  const words = cardinalEn(n);
  const match = /([a-z]+)$/.exec(words);
  if (match === null) return words;
  const last = match[1] as string;
  const ordinal = IRREGULAR_ORDINALS[last] ?? (last.endsWith('y') ? `${last.slice(0, -1)}ieth` : `${last}th`);
  return words.slice(0, words.length - last.length) + ordinal;
}

/** Digits after the decimal point, read one by one: "point one four". */
export function decimalsEn(digits: string): string {
  return `point ${Array.from(digits, (d) => ONES[Number(d)]).join(' ')}`;
}

export const EN_WORDS = {
  minus: 'minus',
  percent: 'percent',
  and: 'and',
  plus: 'plus',
  equals: 'equals',
  degrees: 'degrees',
  currency: { $: ['dollar', 'dollars'], '€': ['euro', 'euros'], '£': ['pound', 'pounds'] },
} as const;
