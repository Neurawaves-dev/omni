/**
 * Studio configuration from the Worker's `vars` (wrangler.jsonc). Every value
 * is a string there; this turns them into checked numbers with defaults. Money
 * is kept in integer micro-dollars (1 USD = 1,000,000) so sums are exact.
 */
import { EFFORTS, type Effort } from '@omni/llm';
import { studioError } from './errors.ts';

export const MICROS_PER_USD = 1_000_000;

/** USD to micro-dollars, rounded up so a price is never under-counted. */
export const usdToMicros = (usd: number): number => Math.ceil(usd * MICROS_PER_USD - 1e-9);
export const microsToUsd = (micros: number): number => micros / MICROS_PER_USD;

export type StudioConfig = {
  /** The total spend cap for the studio (D7: USD 50). */
  capMicros: number;
  /** The most one user may spend. */
  userCapMicros: number;
  /** The most one live session may spend. */
  sessionCapMicros: number;
  /**
   * Models the proxy serves; the first is the default. None by default: the hosted platform's own model runs live
   * lessons, and Omni's own engine and the model proxy need a model set here (D3).
   */
  models: string[];
  /** AI Gateway id for the Workers AI binding. */
  gatewayId: string | undefined;
  /** Output tokens a call may use when it asks for none, and the most it may ask for. */
  defaultOutputTokens: number;
  maxOutputTokens: number;
  /** Login sessions last this long. */
  sessionMs: number;
  /** Live sessions last this long. */
  liveMs: number;
  /** Login failures allowed per username, and per IP address, in `loginWindowMs`. */
  loginMaxFailures: number;
  loginMaxFailuresPerIp: number;
  loginWindowMs: number;
  /** /transcribe: largest upload, and uploads per user per minute. */
  transcribeMaxBytes: number;
  transcribePerMinute: number;
  /** Speech rates, USD per million bytes of text, by voice model; transcription, USD per started second. */
  speechMicrosPerMByte: Record<string, number>;
  transcribeMicrosPerSecond: number;
  /** The Neurawaves API base URL, the default voice and the audio format sent to pages. */
  voiceBaseUrl: string;
  voice: string | undefined;
  speechFormat: 'wav' | 'mp3' | 'opus' | 'pcm';
  /** Largest render upload. */
  renderMaxBytes: number;
  /** The origin pages are served from; default: the request's own origin. */
  origin: string | undefined;
  /** The hosted engine's model effort (Muse Ember at `minimal` by default, for the first token). */
  engineEffort: Effort;
  /** Origins the page may connect to for the hosted engine's room, added to the CSP's connect-src. */
  engineConnectSrc: string[];
  /** Who writes a hosted lesson's replies: the platform's own model, or the studio's chat route (a configured model). */
  hostedModel: 'platform' | 'custom';
  /** What a minute of a hosted call costs, in micro-dollars: the platform's per-minute price, which includes its model. */
  hostedMicrosPerMinute: number;
};

/** The hosted platform's launch price per minute, USD, through 2026-12-31 (UTC), and its list price from then on. */
export const HOSTED_LAUNCH_USD_PER_MINUTE = 0.035;
export const HOSTED_LIST_USD_PER_MINUTE = 0.07;
export const HOSTED_LAUNCH_ENDS = Date.UTC(2027, 0, 1);

/** The per-minute price when `STUDIO_HOSTED_USD_PER_MINUTE` is not set: the launch price until the launch ends. */
export const defaultHostedUsdPerMinute = (now: number): number =>
  now < HOSTED_LAUNCH_ENDS ? HOSTED_LAUNCH_USD_PER_MINUTE : HOSTED_LIST_USD_PER_MINUTE;

export type StudioVars = Partial<Record<(typeof VAR_NAMES)[number], string>>;

export const VAR_NAMES = [
  'STUDIO_CAP_USD',
  'STUDIO_USER_CAP_USD',
  'STUDIO_SESSION_CAP_USD',
  'STUDIO_MODELS',
  'AI_GATEWAY_ID',
  'STUDIO_DEFAULT_OUTPUT_TOKENS',
  'STUDIO_MAX_OUTPUT_TOKENS',
  'STUDIO_SESSION_HOURS',
  'STUDIO_LIVE_MINUTES',
  'STUDIO_LOGIN_MAX_FAILURES',
  'STUDIO_LOGIN_MAX_FAILURES_PER_IP',
  'STUDIO_LOGIN_WINDOW_MINUTES',
  'STUDIO_TRANSCRIBE_MAX_BYTES',
  'STUDIO_TRANSCRIBE_PER_MINUTE',
  'STUDIO_SPEECH_USD_PER_MBYTE_STANDARD',
  'STUDIO_SPEECH_USD_PER_MBYTE_EXPRESSIVE',
  'STUDIO_TRANSCRIBE_USD_PER_SECOND',
  'NEURAWAVES_BASE_URL',
  'STUDIO_VOICE',
  'STUDIO_SPEECH_FORMAT',
  'STUDIO_RENDER_MAX_MB',
  'STUDIO_ORIGIN',
  'STUDIO_ENGINE_EFFORT',
  'STUDIO_ENGINE_CONNECT_SRC',
  'STUDIO_HOSTED_MODEL',
  'STUDIO_HOSTED_USD_PER_MINUTE',
] as const;

function number(vars: StudioVars, name: (typeof VAR_NAMES)[number], fallback: number, integer = false): number {
  const raw = vars[name];
  if (raw === undefined || raw.trim() === '') return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0 || (integer && !Number.isInteger(value))) {
    throw studioError(
      'OMNI_STUDIO_CONFIG',
      `${name} must be a positive ${integer ? 'integer' : 'number'}, got "${raw}".`,
      {
        details: { name },
      },
    );
  }
  return value;
}

const text = (vars: StudioVars, name: (typeof VAR_NAMES)[number]): string | undefined => {
  const raw = vars[name]?.trim();
  return raw === undefined || raw === '' ? undefined : raw;
};

/** Read and check the configuration at time `now` (for the date-dependent default price). Throws OMNI_STUDIO_CONFIG for a bad value. */
export function readConfig(vars: StudioVars, now: number = Date.now()): StudioConfig {
  const models = (text(vars, 'STUDIO_MODELS') ?? '')
    .split(',')
    .map((m) => m.trim())
    .filter((m) => m !== '');
  const format = text(vars, 'STUDIO_SPEECH_FORMAT') ?? 'wav';
  if (format !== 'wav' && format !== 'mp3' && format !== 'opus' && format !== 'pcm') {
    throw studioError('OMNI_STUDIO_CONFIG', `STUDIO_SPEECH_FORMAT must be wav, mp3, opus or pcm, got "${format}".`, {
      details: { name: 'STUDIO_SPEECH_FORMAT' },
    });
  }
  const maxOutputTokens = number(vars, 'STUDIO_MAX_OUTPUT_TOKENS', 2048, true);
  const effort = text(vars, 'STUDIO_ENGINE_EFFORT') ?? 'minimal';
  if (!(EFFORTS as readonly string[]).includes(effort)) {
    throw studioError(
      'OMNI_STUDIO_CONFIG',
      `STUDIO_ENGINE_EFFORT must be one of ${EFFORTS.join(', ')}, got "${effort}".`,
      {
        details: { name: 'STUDIO_ENGINE_EFFORT' },
      },
    );
  }
  const hostedModel = text(vars, 'STUDIO_HOSTED_MODEL') ?? 'platform';
  if (hostedModel !== 'platform' && hostedModel !== 'custom') {
    throw studioError('OMNI_STUDIO_CONFIG', `STUDIO_HOSTED_MODEL must be platform or custom, got "${hostedModel}".`, {
      details: { name: 'STUDIO_HOSTED_MODEL' },
    });
  }
  const connect = (text(vars, 'STUDIO_ENGINE_CONNECT_SRC') ?? '').split(/[\s,]+/).filter((s) => s !== '');
  for (const source of connect) {
    if (!/^(?:wss|https):\/\/[A-Za-z0-9.*-]+(?::\d+)?$/.test(source)) {
      throw studioError(
        'OMNI_STUDIO_CONFIG',
        `STUDIO_ENGINE_CONNECT_SRC takes wss:// or https:// origins, got "${source}".`,
        { details: { name: 'STUDIO_ENGINE_CONNECT_SRC' } },
      );
    }
  }
  return {
    capMicros: usdToMicros(number(vars, 'STUDIO_CAP_USD', 50)),
    userCapMicros: usdToMicros(number(vars, 'STUDIO_USER_CAP_USD', 10)),
    sessionCapMicros: usdToMicros(number(vars, 'STUDIO_SESSION_CAP_USD', 2)),
    models,
    gatewayId: text(vars, 'AI_GATEWAY_ID'),
    defaultOutputTokens: Math.min(maxOutputTokens, number(vars, 'STUDIO_DEFAULT_OUTPUT_TOKENS', 1024, true)),
    maxOutputTokens,
    sessionMs: number(vars, 'STUDIO_SESSION_HOURS', 12) * 3_600_000,
    liveMs: number(vars, 'STUDIO_LIVE_MINUTES', 60) * 60_000,
    loginMaxFailures: number(vars, 'STUDIO_LOGIN_MAX_FAILURES', 5, true),
    loginMaxFailuresPerIp: number(vars, 'STUDIO_LOGIN_MAX_FAILURES_PER_IP', 20, true),
    loginWindowMs: number(vars, 'STUDIO_LOGIN_WINDOW_MINUTES', 15) * 60_000,
    transcribeMaxBytes: number(vars, 'STUDIO_TRANSCRIBE_MAX_BYTES', 2_000_000, true),
    transcribePerMinute: number(vars, 'STUDIO_TRANSCRIBE_PER_MINUTE', 20, true),
    speechMicrosPerMByte: {
      standard: usdToMicros(number(vars, 'STUDIO_SPEECH_USD_PER_MBYTE_STANDARD', 15)),
      expressive: usdToMicros(number(vars, 'STUDIO_SPEECH_USD_PER_MBYTE_EXPRESSIVE', 65)),
    },
    transcribeMicrosPerSecond: usdToMicros(number(vars, 'STUDIO_TRANSCRIBE_USD_PER_SECOND', 0.0001)),
    voiceBaseUrl: text(vars, 'NEURAWAVES_BASE_URL') ?? 'https://neurawaves.dev',
    voice: text(vars, 'STUDIO_VOICE'),
    speechFormat: format,
    renderMaxBytes: Math.floor(number(vars, 'STUDIO_RENDER_MAX_MB', 95) * 1_000_000),
    origin: text(vars, 'STUDIO_ORIGIN'),
    engineEffort: effort as Effort,
    engineConnectSrc: connect,
    hostedModel,
    hostedMicrosPerMinute: usdToMicros(number(vars, 'STUDIO_HOSTED_USD_PER_MINUTE', defaultHostedUsdPerMinute(now))),
  };
}
