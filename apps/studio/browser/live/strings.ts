/**
 * The live lesson page's own words, in English and Arabic. An Arabic lesson reads in Arabic throughout, numbers
 * included: Arabic-Indic digits, as on the Arabic boards and in the Arabic gallery piece. The topics' own words are in
 * topics.ts and the problem messages in problems.ts; the shell around the page (top bar, menus) keeps the studio's
 * language. Plain text and numbers, so a test checks them.
 */
import type { LiveState } from '@omni/live';
import type { CueMark } from './lesson.ts';
import type { Lang } from './topics.ts';

const AR_DIGITS = '٠١٢٣٤٥٦٧٨٩';

/** A text's numbers in the lesson's digits: `2:05` and `0.04` stay as they are in English, and read `٢:٠٥` and `٠٫٠٤` in Arabic. */
export function digits(text: string, lang: Lang): string {
  if (lang !== 'ar') return text;
  return text
    .replace(/(\d),(?=\d{3})/g, '$1٬')
    .replace(/(\d)\.(?=\d)/g, '$1٫')
    .replace(/\d/g, (d) => AR_DIGITS[Number(d)] ?? d);
}

/** Money as money.ts writes it (`$0.04`, `under $0.01`), in the lesson's language: `٠٫٠٤ دولار`, `أقل من ٠٫٠١ دولار`. */
export function money(text: string, lang: Lang): string {
  if (lang !== 'ar') return text;
  return digits(text.replace(/under \$([\d.,]+)/g, 'أقل من $1 دولار').replace(/\$([\d.,]+)/g, '$1 دولار'), lang);
}

/** Minutes and seconds, `2:05`, in the lesson's digits. */
export const clock = (seconds: number, lang: Lang = 'en'): string => {
  const s = Math.max(0, Math.floor(seconds));
  return digits(`${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`, lang);
};

/** An Arabic count with its noun: one, two (the dual), three to ten (the plural), and eleven and up. */
function arCount(n: number, forms: { one: string; two: string; few: string; many: string }): string {
  if (n === 1) return forms.one;
  if (n === 2) return forms.two;
  const shown = digits(String(n), 'ar');
  return n >= 3 && n <= 10 ? `${shown} ${forms.few}` : `${shown} ${forms.many}`;
}

const VERBS: Record<Lang, Record<string, string>> = {
  en: { show: 'Show', hide: 'Hide', write: 'Draw', move: 'Move', set: 'Change', color: 'Color', pulse: 'Highlight' },
  ar: { show: 'إظهار', hide: 'إخفاء', write: 'رسم', move: 'تحريك', set: 'تغيير', color: 'تلوين', pulse: 'إبراز' },
};

/** The parts of the boards (boards.ts), by id. */
const PARTS: Record<string, Record<Lang, string>> = {
  title: { en: 'the title', ar: 'العنوان' },
  tri: { en: 'the triangle', ar: 'المثلث' },
  base: { en: 'the base', ar: 'القاعدة' },
  height: { en: 'the height', ar: 'الارتفاع' },
  formula: { en: 'the formula', ar: 'القانون' },
  'bar-1': { en: 'bar 1', ar: 'الشريط ١' },
  'bar-2': { en: 'bar 2', ar: 'الشريط ٢' },
  'bar-3': { en: 'bar 3', ar: 'الشريط ٣' },
  'fill-1': { en: 'one half', ar: 'النصف' },
  'fill-2': { en: 'one quarter', ar: 'الربع' },
  'fill-3': { en: 'three quarters', ar: 'ثلاثة الأرباع' },
  'label-1': { en: 'the label 1/2', ar: 'التسمية ١/٢' },
  'label-2': { en: 'the label 1/4', ar: 'التسمية ١/٤' },
  'label-3': { en: 'the label 3/4', ar: 'التسمية ٣/٤' },
  ticks: { en: 'the parts', ar: 'الأجزاء' },
  plus: { en: 'the plus sign', ar: 'إشارة الجمع' },
  equals: { en: 'the equals sign', ar: 'إشارة المساواة' },
  road: { en: 'the road', ar: 'الطريق' },
  car: { en: 'the car', ar: 'السيارة' },
  finish: { en: 'the finish', ar: 'خط النهاية' },
  'finish-label': { en: 'the finish label', ar: 'تسمية النهاية' },
  distance: { en: 'the distance', ar: 'المسافة' },
  'distance-label': { en: 'the distance label', ar: 'تسمية المسافة' },
  'time-label': { en: 'the time', ar: 'الزمن' },
};

/** What a cue did, in words: `Highlight bar 1`, `إبراز الشريط ١`. An id no board has keeps its own name. */
export function cueName(cue: Pick<CueMark, 'verb' | 'args'>, lang: Lang): string {
  const verb = VERBS[lang][cue.verb] ?? cue.verb;
  const target = cue.args[0];
  if (target === undefined) return verb;
  return `${verb} ${PARTS[target]?.[lang] ?? digits(target.replace(/-/g, ' '), lang)}`;
}

type Words = {
  title: string;
  state: Record<LiveState, string>;
  step(number: number, of: number): string;
  tryAgain: string;
  endLesson: string;
  dismiss: string;
  noStudio: { title: string; body: string };
  loading: string;
  canvas: string;
  progress: { opening: string; canvas: string; tutor: string; hosted: string };
  transcript: { title: string; empty: string; tutor: string; you: string };
  cues: {
    title: string;
    count(n: number): string;
    track: string;
    status: Record<CueMark['status'], string>;
    mark(name: string, status: string, at: string): string;
    empty: string;
    latest(name: string): string;
    key: string;
  };
  controls: {
    mic: Record<'idle' | 'asking' | 'ready' | 'blocked' | 'missing' | 'unsupported', string>;
    talk: string;
    talking: string;
    recording: string;
    hostedHint: string;
    interrupt: string;
    ask: string;
    askPlaceholder: string;
    send: string;
  };
  setup: {
    title: string;
    ended: string;
    turns(n: number): string;
    again: string;
    topic: string;
    language: string;
    tutor: string;
    hosted: string;
    hostedPlatform: string;
    hostedCustom: string;
    omni: string;
    omniNote: string;
    notSetUp: string;
    preparing: string;
    start: string;
    hostedPrice(perMinute: string, minutes: number, hold: string): string;
    lessonPrice(minutes: number, cap: string): string;
  };
};

const en: Words = {
  title: 'Live lessons',
  state: {
    idle: 'Ready',
    listening: 'Listening',
    thinking: 'Thinking…',
    speaking: 'Speaking',
    holding: 'Waiting for a picture',
    disposed: 'Ended',
  },
  step: (number, of) => `Step ${number} of ${of}:`,
  tryAgain: 'Try again',
  endLesson: 'End lesson',
  dismiss: 'Dismiss',
  noStudio: {
    title: 'The studio did not answer',
    body: 'Lessons need the studio. Check your connection and try again.',
  },
  loading: 'Loading…',
  canvas: 'The lesson canvas',
  progress: {
    opening: 'Opening the lesson…',
    canvas: 'Loading the canvas and fonts (about 10 MB, once)…',
    tutor: 'Starting the tutor…',
    hosted: 'Joining the hosted agent…',
  },
  transcript: {
    title: 'Transcript',
    empty: 'The tutor’s words appear here as they are spoken.',
    tutor: 'Tutor',
    you: 'You',
  },
  cues: {
    title: 'Cues',
    count: (n) => (n === 0 ? 'None yet' : `${n} so far`),
    track: 'Cues in the order they fired',
    status: { fired: 'applied', dropped: 'dropped', cancelled: 'cancelled by an interruption' },
    mark: (name, status, at) => `${name}, ${status}, at ${at}`,
    empty: 'Each picture or highlight the tutor makes lands here.',
    latest: (name) => `Latest: ${name}`,
    key: '◆ dropped · ○ cancelled',
  },
  controls: {
    mic: {
      idle: 'Microphone off',
      asking: 'Waiting for you to allow the microphone…',
      ready: 'Microphone ready',
      blocked: 'Microphone blocked. Type your questions.',
      missing: 'No microphone found. Type your questions.',
      unsupported: 'No microphone here. Type your questions.',
    },
    talk: 'Hold to talk',
    talking: 'Listening… let go to send',
    recording: 'Recording',
    hostedHint: '. The agent hears you only while you hold the button.',
    interrupt: 'Interrupt',
    ask: 'Ask the tutor a question',
    askPlaceholder: 'Ask a question…',
    send: 'Send',
  },
  setup: {
    title: 'Start a lesson',
    ended: 'The lesson ended',
    turns: (n) => (n === 1 ? 'It ran for 1 turn.' : `It ran for ${n} turns.`),
    again: 'Pick a topic to start another.',
    topic: 'Topic',
    language: 'Language',
    tutor: 'Tutor',
    hosted: 'Hosted voice agent',
    hostedPlatform:
      'A hosted platform runs the call over a live connection, and its own model teaches from a lesson plan. Its call client downloads only if you choose it.',
    hostedCustom:
      'A hosted platform runs the call over a live connection. Its call client downloads only if you choose it.',
    omni: 'Omni’s own tutor',
    omniNote: 'Thinks, speaks one sentence at a time, and draws on each word. Hold the button to talk.',
    notSetUp: 'Not set up on this studio yet.',
    preparing: 'Getting ready…',
    start: 'Start lesson',
    hostedPrice: (perMinute, minutes, hold) =>
      `A hosted lesson is billed by the minute, at about ${perMinute} a minute, and lasts up to ${minutes} minutes. ${hold} is held from your budget while it runs, and what it did not use is given back when it ends.`,
    lessonPrice: (minutes, cap) =>
      `A lesson lasts up to ${minutes} minutes and is held to ${cap}. Every turn uses a little of your budget.`,
  },
};

const minutesAr = (n: number) => arCount(n, { one: 'دقيقة واحدة', two: 'دقيقتين', few: 'دقائق', many: 'دقيقة' });

const ar: Words = {
  title: 'الدروس المباشرة',
  state: {
    idle: 'جاهز',
    listening: 'يستمع',
    thinking: 'يفكّر…',
    speaking: 'يتحدّث',
    holding: 'بانتظار صورة',
    disposed: 'انتهى',
  },
  step: (number, of) => `الخطوة ${digits(String(number), 'ar')} من ${digits(String(of), 'ar')}:`,
  tryAgain: 'حاول مجددًا',
  endLesson: 'إنهاء الدرس',
  dismiss: 'إغلاق',
  noStudio: {
    title: 'لم يستجب الاستوديو',
    body: 'تحتاج الدروس إلى الاستوديو. تحقّق من اتصالك ثم حاول مجددًا.',
  },
  loading: 'جارٍ التحميل…',
  canvas: 'لوحة الدرس',
  progress: {
    opening: 'جارٍ فتح الدرس…',
    canvas: 'جارٍ تحميل اللوحة والخطوط (نحو ١٠ ميغابايت، مرة واحدة)…',
    tutor: 'جارٍ تشغيل المعلّم…',
    hosted: 'جارٍ الانضمام إلى الوكيل المستضاف…',
  },
  transcript: {
    title: 'النص',
    empty: 'تظهر هنا كلمات المعلّم أثناء نطقها.',
    tutor: 'المعلّم',
    you: 'أنت',
  },
  cues: {
    title: 'الإشارات',
    count: (n) => (n === 0 ? 'لا شيء بعد' : `${digits(String(n), 'ar')} حتى الآن`),
    track: 'الإشارات بترتيب تنفيذها',
    status: { fired: 'نُفّذت', dropped: 'أُسقطت', cancelled: 'أُلغيت بسبب مقاطعة' },
    mark: (name, status, at) => `${name}، ${status}، عند ${at}`,
    empty: 'تظهر هنا كل صورة أو إبراز يضيفه المعلّم.',
    latest: (name) => `الأحدث: ${name}`,
    key: '◆ أُسقطت · ○ أُلغيت',
  },
  controls: {
    mic: {
      idle: 'الميكروفون متوقف',
      asking: 'بانتظار سماحك باستخدام الميكروفون…',
      ready: 'الميكروفون جاهز',
      blocked: 'الميكروفون محظور. اكتب أسئلتك.',
      missing: 'لم يُعثر على ميكروفون. اكتب أسئلتك.',
      unsupported: 'لا يتوفر ميكروفون هنا. اكتب أسئلتك.',
    },
    talk: 'اضغط مطوّلًا للتحدث',
    talking: 'أستمع… اترك الزر للإرسال',
    recording: 'جارٍ التسجيل',
    hostedHint: '. لا يسمعك الوكيل إلا وأنت تضغط على الزر.',
    interrupt: 'مقاطعة',
    ask: 'اطرح سؤالًا على المعلّم',
    askPlaceholder: 'اطرح سؤالًا…',
    send: 'إرسال',
  },
  setup: {
    title: 'ابدأ درسًا',
    ended: 'انتهى الدرس',
    turns: (n) => `استمر ${arCount(n, { one: 'جولة واحدة', two: 'جولتين', few: 'جولات', many: 'جولة' })}.`,
    again: 'اختر موضوعًا لتبدأ درسًا آخر.',
    topic: 'الموضوع',
    language: 'اللغة',
    tutor: 'المعلّم',
    hosted: 'وكيل صوتي مستضاف',
    hostedPlatform:
      'تدير منصة مستضافة المكالمة عبر اتصال مباشر، ويشرح نموذجها الخاص الدرس وفق خطة الدرس. لا يُنزَّل برنامج المكالمة إلا إذا اخترته.',
    hostedCustom: 'تدير منصة مستضافة المكالمة عبر اتصال مباشر. لا يُنزَّل برنامج المكالمة إلا إذا اخترته.',
    omni: 'معلّم Omni الخاص',
    omniNote: 'يفكّر ويتحدث جملةً جملة، ويرسم مع كل كلمة. اضغط على الزر مطوّلًا لتتحدث.',
    notSetUp: 'لم يُجهَّز في هذا الاستوديو بعد.',
    preparing: 'جارٍ التجهيز…',
    start: 'ابدأ الدرس',
    hostedPrice: (perMinute, minutes, hold) =>
      `يُحتسب الدرس المستضاف بالدقيقة، بنحو ${perMinute} للدقيقة، ويستمر حتى ${minutesAr(minutes)}. يُحجز ${hold} من ميزانيتك أثناء الدرس، ويُعاد إليك ما لم يُستخدم عند انتهائه.`,
    lessonPrice: (minutes, cap) =>
      `يستمر الدرس حتى ${minutesAr(minutes)} ولا يتجاوز ${cap}. كل جولة تستهلك قليلًا من ميزانيتك.`,
  },
};

/** The page's words in a lesson language. */
export const words = (lang: Lang): Words => (lang === 'ar' ? ar : en);
