/**
 * What a lesson says when something goes wrong, in words a person can act on, in the lesson's language.
 * The engines report errors as OmniErrors that wrap what the studio answered
 * (a model or voice call refused for budget, a rate limit, a dropped network);
 * `classify` reads through the wrapping, and `describe` writes the message. Pure
 * text and numbers, so a test checks every case.
 */
import { formatCap, formatLeftUsd, formatUsd } from '../money.ts';
import { type Budget, remainingUsd } from '../session.ts';
import { money } from './strings.ts';
import type { Lang } from './topics.ts';

export type ProblemKind = 'budget' | 'connection' | 'rate' | 'unavailable' | 'turn' | 'mic' | 'start' | 'config';

export type Problem = {
  kind: ProblemKind;
  title: string;
  body: string;
  /** The last thing the viewer asked can be sent again. */
  retry?: boolean;
};

type Text = { title: string; body: string };

/** Every message, in English and Arabic. Amounts arrive already written by money.ts and are put in the lesson's digits. */
const WORDS: Record<
  Lang,
  {
    spent: string;
    short: string;
    noBudget: string;
    user(cap: string): string;
    studio(cap: string): string;
    session(cap: string, left: string): string;
    next(left: string): string;
    rate: Text;
    unavailable: Text;
    connection: Text;
    turn: Text;
    mic: Record<'blocked' | 'missing' | 'unsupported', Text>;
    /** The lesson's own messages (lesson.ts). */
    reconnecting: Text;
    offline: Text;
    notSetUp: Text;
    engineRefused: Text;
    startBudget: Text;
    unreachable: Text;
    noJoin: Text;
    noStart: Text;
  }
> = {
  en: {
    spent: 'The budget is used up',
    short: 'Not enough budget for another turn',
    noBudget: 'The budget for this lesson is spent.',
    user: (cap) => `Your limit of ${cap} is spent. The owner can raise it.`,
    studio: (cap) => `The studio's total budget of ${cap} is spent. The owner can raise it.`,
    session: (cap, left) =>
      `This lesson reached its own limit of ${cap}. A new lesson starts fresh, with ${left} left.`,
    next: (left) => `The next turn would cost more than the ${left} you have left.`,
    rate: {
      title: 'Slow down a little',
      body: 'The studio is limiting how fast voice questions can be sent. Wait a few seconds and ask again.',
    },
    unavailable: {
      title: 'The voice is not set up on this studio',
      body: 'The owner has not finished setting up the voice. You can still type questions, but the tutor cannot speak yet.',
    },
    connection: {
      title: 'The connection dropped',
      body: 'The lesson cannot reach the studio. Check your network; the lesson carries on when it is back.',
    },
    turn: {
      title: 'That reply did not finish',
      body: 'Something went wrong while the tutor was answering. Ask again, or try a shorter question.',
    },
    mic: {
      blocked: {
        title: 'The microphone is blocked',
        body: 'Allow the microphone for this site in your browser, then reload the page. Until then, type your questions.',
      },
      missing: {
        title: 'No microphone found',
        body: 'Plug one in or choose another input in your system settings. Until then, type your questions.',
      },
      unsupported: {
        title: 'This browser cannot use the microphone here',
        body: 'Voice needs a secure page and a current browser. You can type your questions instead.',
      },
    },
    reconnecting: {
      title: 'The connection dropped',
      body: 'The lesson lost its link to the studio and is trying again. Cues that arrive late are applied when it is back.',
    },
    offline: {
      title: 'You are offline',
      body: 'The lesson cannot reach the studio. It carries on when your network is back.',
    },
    notSetUp: {
      title: 'This engine is not set up on the studio',
      body: 'The owner has not finished setting it up. Choose the other engine, or try again later.',
    },
    engineRefused: {
      title: 'The hosted agent could not start the call',
      body: 'It refused or did not answer in time. Try again in a moment, or run the lesson with Omni’s own engine.',
    },
    startBudget: { title: 'The budget is used up', body: 'There is not enough left to start a lesson.' },
    unreachable: { title: 'The studio cannot be reached', body: 'Check your connection, then start the lesson again.' },
    noJoin: {
      title: 'Could not join the hosted agent',
      body: 'The call did not connect. Check your network and try again, or run the lesson with Omni’s own engine.',
    },
    noStart: {
      title: 'The lesson did not start',
      body: 'Something went wrong while it was being prepared. Try again; if it keeps happening, tell the owner.',
    },
  },
  ar: {
    spent: 'نفدت الميزانية',
    short: 'الميزانية لا تكفي لجولة أخرى',
    noBudget: 'نفدت ميزانية هذا الدرس.',
    user: (cap) => `نفد حدّك البالغ ${cap}. يستطيع المالك رفعه.`,
    studio: (cap) => `نفدت ميزانية الاستوديو الكاملة البالغة ${cap}. يستطيع المالك رفعها.`,
    session: (cap, left) => `بلغ هذا الدرس حدّه الخاص البالغ ${cap}. يبدأ الدرس الجديد بحدّ جديد، ويتبقى لك ${left}.`,
    next: (left) => `ستكلّف الجولة التالية أكثر مما تبقى لك، وهو ${left}.`,
    rate: {
      title: 'تمهّل قليلًا',
      body: 'يحدّ الاستوديو من سرعة إرسال الأسئلة الصوتية. انتظر بضع ثوانٍ ثم اسأل مجددًا.',
    },
    unavailable: {
      title: 'الصوت غير مُعدّ في هذا الاستوديو',
      body: 'لم يُكمل المالك إعداد الصوت بعد. ما زال بإمكانك كتابة الأسئلة، لكن المعلّم لا يستطيع التحدث بعد.',
    },
    connection: {
      title: 'انقطع الاتصال',
      body: 'لا يصل الدرس إلى الاستوديو. تحقّق من شبكتك، وسيتابع الدرس عند عودتها.',
    },
    turn: {
      title: 'لم يكتمل هذا الرد',
      body: 'حدث خطأ أثناء إجابة المعلّم. اسأل مجددًا، أو جرّب سؤالًا أقصر.',
    },
    mic: {
      blocked: {
        title: 'الميكروفون محظور',
        body: 'اسمح لهذا الموقع باستخدام الميكروفون في متصفحك، ثم أعد تحميل الصفحة. وإلى ذلك الحين، اكتب أسئلتك.',
      },
      missing: {
        title: 'لم يُعثر على ميكروفون',
        body: 'وصّل ميكروفونًا أو اختر مدخلًا آخر في إعدادات النظام. وإلى ذلك الحين، اكتب أسئلتك.',
      },
      unsupported: {
        title: 'لا يستطيع هذا المتصفح استخدام الميكروفون هنا',
        body: 'يحتاج الصوت إلى صفحة آمنة ومتصفح حديث. يمكنك كتابة أسئلتك بدلًا من ذلك.',
      },
    },
    reconnecting: {
      title: 'انقطع الاتصال',
      body: 'فقد الدرس اتصاله بالاستوديو ويحاول مجددًا. الإشارات التي تصل متأخرة تُطبَّق عند عودته.',
    },
    offline: {
      title: 'أنت غير متصل',
      body: 'لا يصل الدرس إلى الاستوديو. سيتابع عند عودة شبكتك.',
    },
    notSetUp: {
      title: 'هذا المحرك غير مُعدّ في الاستوديو',
      body: 'لم يُكمل المالك إعداده بعد. اختر المحرك الآخر، أو حاول لاحقًا.',
    },
    engineRefused: {
      title: 'تعذّر على الوكيل المستضاف بدء المكالمة',
      body: 'رُفض الطلب أو لم تصل الإجابة في الوقت المحدد. حاول مجددًا بعد قليل، أو شغّل الدرس بمحرك Omni الخاص.',
    },
    startBudget: { title: 'نفدت الميزانية', body: 'لا يكفي المتبقي لبدء درس.' },
    unreachable: { title: 'تعذّر الوصول إلى الاستوديو', body: 'تحقّق من اتصالك، ثم ابدأ الدرس مجددًا.' },
    noJoin: {
      title: 'تعذّر الانضمام إلى الوكيل المستضاف',
      body: 'لم تتصل المكالمة. تحقّق من شبكتك وحاول مجددًا، أو شغّل الدرس بمحرك Omni الخاص.',
    },
    noStart: {
      title: 'لم يبدأ الدرس',
      body: 'حدث خطأ أثناء تجهيزه. حاول مجددًا، وإن تكرر ذلك فأخبر المالك.',
    },
  },
};

/** The lesson's own messages (a dropped link, offline, a failed start), in a language. */
export const lessonWords = (lang: Lang) => WORDS[lang];

/** An error as the engines produce it: a code, details, and the error it wraps. */
type Wrapped = { code?: unknown; name?: unknown; message?: unknown; details?: unknown; cause?: unknown };

/** Errors that only touch one cue or picture: the strip shows them, a banner would be noise. */
const QUIET = new Set(['OMNI_LIVE_CUE', 'OMNI_LIVE_ASSET', 'OMNI_LIVE_SCENE', 'OMNI_LIVE_TOOL', 'OMNI_LIVE_VAD']);

/** The HTTP status the studio answered somewhere in an error's chain: 402 for a spent budget, 0 for no network. */
export function statusOf(error: unknown): number | undefined {
  let at = error as Wrapped | undefined;
  for (let depth = 0; depth < 6 && at !== undefined && at !== null && typeof at === 'object'; depth++) {
    const status = (at.details as { status?: unknown } | undefined)?.status;
    if (typeof status === 'number') return status;
    at = at.cause as Wrapped | undefined;
  }
  return undefined;
}

/** True when a fetch could not reach the studio at all. */
export function isNetworkError(error: unknown): boolean {
  let at = error as Wrapped | undefined;
  for (let depth = 0; depth < 6 && at !== undefined && at !== null && typeof at === 'object'; depth++) {
    if (
      at.name === 'TypeError' ||
      /failed to fetch|network ?error|load failed|could not reach/i.test(String(at.message))
    ) {
      return true;
    }
    at = at.cause as Wrapped | undefined;
  }
  return statusOf(error) === 0;
}

const codeOf = (error: unknown): string => String((error as Wrapped | undefined)?.code ?? '');

/** Whether some limit is already spent (the title says so), or the next turn only would not fit. */
const spentOut = (b: Budget | null): boolean =>
  b === null || b.user.remainingUsd <= 0 || b.studio.remainingUsd <= 0 || (b.session?.remainingUsd ?? 1) <= 0;

/** Whose limit is spent, from the ledger as the page last read it. */
function whoseBudget(budget: Budget | null, lang: Lang): string {
  const w = WORDS[lang];
  const $ = (text: string) => money(text, lang);
  if (budget === null) return w.noBudget;
  if (budget.user.remainingUsd <= 0) return w.user($(formatCap(budget.user.capUsd)));
  if (budget.studio.remainingUsd <= 0) return w.studio($(formatUsd(budget.studio.capUsd)));
  if (budget.session !== undefined && budget.session.remainingUsd <= 0) {
    return w.session($(formatUsd(budget.session.capUsd)), $(formatLeftUsd(remainingUsd(budget))));
  }
  return w.next($(formatCap(remainingUsd(budget))));
}

/**
 * The problem to show for an error during a lesson, or null when it is not worth interrupting for (one dropped
 * cue, one picture that did not load, a session that ended, which the page handles by returning to sign-in).
 */
export function describe(error: unknown, budget: Budget | null, lang: Lang = 'en'): Problem | null {
  const w = WORDS[lang];
  const code = codeOf(error);
  if (QUIET.has(code)) return null;
  const status = statusOf(error);
  if (status === 401) return null;
  if (status === 402) {
    return { kind: 'budget', title: spentOut(budget) ? w.spent : w.short, body: whoseBudget(budget, lang) };
  }
  if (status === 429) return { kind: 'rate', ...w.rate, retry: true };
  if (status === 503) return { kind: 'unavailable', ...w.unavailable };
  if (isNetworkError(error) || code === 'OMNI_LIVE_HOSTED') return { kind: 'connection', ...w.connection, retry: true };
  if (code === 'OMNI_LIVE_SPEECH' && /guard blocked/i.test(String((error as Wrapped).message))) return null;
  return { kind: 'turn', ...w.turn, retry: true };
}

/** The message for a microphone that cannot be used. The lesson goes on with typed questions. */
export function micProblem(status: 'blocked' | 'missing' | 'unsupported', lang: Lang = 'en'): Problem {
  return { kind: 'mic', ...WORDS[lang].mic[status] };
}
