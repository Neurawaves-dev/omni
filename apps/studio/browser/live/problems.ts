/**
 * What a lesson says when something goes wrong, in words a person can act on.
 * The engines report errors as OmniErrors that wrap what the studio answered
 * (a model or voice call refused for budget, a rate limit, a dropped network);
 * `classify` reads through the wrapping, and `describe` writes the message. Pure
 * text and numbers, so a test checks every case.
 */
import { formatCap, formatLeftUsd, formatUsd } from '../money.ts';
import { type Budget, remainingUsd } from '../session.ts';

export type ProblemKind = 'budget' | 'connection' | 'rate' | 'unavailable' | 'turn' | 'mic' | 'start' | 'config';

export type Problem = {
  kind: ProblemKind;
  title: string;
  body: string;
  /** The last thing the viewer asked can be sent again. */
  retry?: boolean;
};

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
function whoseBudget(budget: Budget | null): string {
  if (budget === null) return 'The budget for this lesson is spent.';
  if (budget.user.remainingUsd <= 0) {
    return `Your limit of ${formatCap(budget.user.capUsd)} is spent. The owner can raise it.`;
  }
  if (budget.studio.remainingUsd <= 0) {
    return `The studio's total budget of ${formatUsd(budget.studio.capUsd)} is spent. The owner can raise it.`;
  }
  if (budget.session !== undefined && budget.session.remainingUsd <= 0) {
    return `This lesson reached its own limit of ${formatUsd(budget.session.capUsd)}. A new lesson starts fresh, with ${formatLeftUsd(remainingUsd(budget))} left.`;
  }
  const left = remainingUsd(budget);
  return `The next turn would cost more than the ${formatCap(left)} you have left.`;
}

/**
 * The problem to show for an error during a lesson, or null when it is not worth interrupting for (one dropped
 * cue, one picture that did not load, a session that ended, which the page handles by returning to sign-in).
 */
export function describe(error: unknown, budget: Budget | null): Problem | null {
  const code = codeOf(error);
  if (QUIET.has(code)) return null;
  const status = statusOf(error);
  if (status === 401) return null;
  if (status === 402) {
    return {
      kind: 'budget',
      title: spentOut(budget) ? 'The budget is used up' : 'Not enough budget for another turn',
      body: whoseBudget(budget),
    };
  }
  if (status === 429) {
    return {
      kind: 'rate',
      title: 'Slow down a little',
      body: 'The studio is limiting how fast voice questions can be sent. Wait a few seconds and ask again.',
      retry: true,
    };
  }
  if (status === 503) {
    return {
      kind: 'unavailable',
      title: 'The voice is not set up on this studio',
      body: 'The owner has not finished setting up the voice. You can still type questions, but the tutor cannot speak yet.',
    };
  }
  if (isNetworkError(error) || code === 'OMNI_LIVE_HOSTED') {
    return {
      kind: 'connection',
      title: 'The connection dropped',
      body: 'The lesson cannot reach the studio. Check your network; the lesson carries on when it is back.',
      retry: true,
    };
  }
  if (code === 'OMNI_LIVE_SPEECH' && /guard blocked/i.test(String((error as Wrapped).message))) return null;
  return {
    kind: 'turn',
    title: 'That reply did not finish',
    body: 'Something went wrong while the tutor was answering. Ask again, or try a shorter question.',
    retry: true,
  };
}

/** The message for a microphone that cannot be used. The lesson goes on with typed questions. */
export function micProblem(status: 'blocked' | 'missing' | 'unsupported'): Problem {
  if (status === 'blocked') {
    return {
      kind: 'mic',
      title: 'The microphone is blocked',
      body: 'Allow the microphone for this site in your browser, then reload the page. Until then, type your questions.',
    };
  }
  if (status === 'missing') {
    return {
      kind: 'mic',
      title: 'No microphone found',
      body: 'Plug one in or choose another input in your system settings. Until then, type your questions.',
    };
  }
  return {
    kind: 'mic',
    title: 'This browser cannot use the microphone here',
    body: 'Voice needs a secure page and a current browser. You can type your questions instead.',
  };
}
