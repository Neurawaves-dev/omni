/**
 * Arabic number words in Modern Standard Arabic, in the form used for
 * counting (masculine, nominative): ثلاثة, خمسة وعشرون, مئة, ألفان. Gender and
 * case variants (ثلاث, عشرين) are one letter away, which alignment accepts as
 * a near match.
 */

const ONES = ['صفر', 'واحد', 'اثنان', 'ثلاثة', 'أربعة', 'خمسة', 'ستة', 'سبعة', 'ثمانية', 'تسعة', 'عشرة'];
const TEENS = ['', 'أحد عشر', 'اثنا عشر'];
const TENS: Record<number, string> = {
  2: 'عشرون',
  3: 'ثلاثون',
  4: 'أربعون',
  5: 'خمسون',
  6: 'ستون',
  7: 'سبعون',
  8: 'ثمانون',
  9: 'تسعون',
};
const HUNDREDS: Record<number, string> = {
  1: 'مئة',
  2: 'مئتان',
  3: 'ثلاثمئة',
  4: 'أربعمئة',
  5: 'خمسمئة',
  6: 'ستمئة',
  7: 'سبعمئة',
  8: 'ثمانمئة',
  9: 'تسعمئة',
};

function under100(n: number): string {
  if (n <= 10) return ONES[n] as string;
  if (n < 20) return n <= 12 ? (TEENS[n - 10] as string) : `${ONES[n - 10]} عشر`;
  const unit = n % 10;
  const tens = TENS[Math.floor(n / 10)] as string;
  return unit === 0 ? tens : `${ONES[unit]} و${tens}`;
}

function under1000(n: number): string {
  const hundreds = Math.floor(n / 100);
  const rest = n % 100;
  const parts: string[] = [];
  if (hundreds > 0) parts.push(HUNDREDS[hundreds] as string);
  if (rest > 0) parts.push(under100(rest));
  return parts.join(' و');
}

/** [one, two, 3 to 10, 11 and up] forms of each scale word. */
const SCALES: [number, [string, string, string, string]][] = [
  [1e12, ['تريليون', 'تريليونان', 'تريليونات', 'تريليون']],
  [1e9, ['مليار', 'ملياران', 'مليارات', 'مليار']],
  [1e6, ['مليون', 'مليونان', 'ملايين', 'مليون']],
  [1e3, ['ألف', 'ألفان', 'آلاف', 'ألف']],
];

/** "مئة وخمسة وعشرون". Integers from 0 to 10^15 - 1. */
export function cardinalAr(n: number): string {
  if (n === 0) return 'صفر';
  const parts: string[] = [];
  let rest = n;
  for (const [size, [one, two, few, many]] of SCALES) {
    const count = Math.floor(rest / size);
    if (count === 0) continue;
    if (count === 1) parts.push(one);
    else if (count === 2) parts.push(two);
    else if (count <= 10) parts.push(`${under1000(count)} ${few}`);
    else parts.push(`${under1000(count)} ${many}`);
    rest -= count * size;
  }
  if (rest > 0) parts.push(under1000(rest));
  return parts.join(' و');
}

/** Digits after the decimal separator, read as a number: "فاصلة خمسة". */
export function decimalsAr(digits: string): string {
  const zeros = /^0*/.exec(digits)?.[0].length ?? 0;
  const rest = digits.slice(zeros);
  const words = [...Array.from({ length: zeros }, () => 'صفر'), ...(rest === '' ? [] : [cardinalAr(Number(rest))])];
  return `فاصلة ${words.join(' ')}`;
}

export const AR_WORDS = {
  minus: 'سالب',
  percent: 'بالمئة',
  and: 'و',
  plus: 'زائد',
  equals: 'يساوي',
  degrees: 'درجة',
  currency: { $: ['دولار', 'دولار'], '€': ['يورو', 'يورو'], '£': ['جنيه', 'جنيه'] },
} as const;
