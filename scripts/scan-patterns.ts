/**
 * Patterns for the repo-wide secret scan (scripts/secret-scan.ts) and the
 * studio's bundle guard (apps/studio/scripts/bundle-guard.ts), R22.3 and
 * R26.1. Secret rules match key formats and secret-looking assignments; a
 * value that says it is fake (fake, test, example, dummy, placeholder,
 * redacted, or one repeated character) is not reported. Vendor rules are
 * written in pieces so this file does not spell the names it forbids;
 * OMNI_FORBIDDEN_NAMES adds more, comma-separated.
 */

export type Rule = { id: string; pattern: RegExp; secret: boolean };
export type Finding = { source: string; line: number; rule: string; excerpt: string };

export const SECRET_RULES: Rule[] = [
  { id: 'private-key', pattern: /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP |ENCRYPTED )?PRIVATE KEY-----/g },
  { id: 'aws-access-key', pattern: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g },
  { id: 'github-token', pattern: /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{60,})\b/g },
  { id: 'slack-token', pattern: /\bxox[abposr]-[A-Za-z0-9-]{10,}/g },
  { id: 'google-api-key', pattern: /\bAIza[0-9A-Za-z_-]{35}\b/g },
  { id: 'sk-key', pattern: /\bsk-(?:proj-|ant-[a-z]+\d{0,3}-|or-v1-)?[A-Za-z0-9_-]{32,}/g },
  { id: 'stripe-key', pattern: /\b(?:sk|rk)_live_[A-Za-z0-9]{20,}/g },
  // Neurawaves developer keys: nwk_live_ plus 43 base64url characters (developer-api.md).
  { id: 'neurawaves-key', pattern: /\bnwk_(?:live|test)_[A-Za-z0-9_-]{20,}/g },
  { id: 'jwt', pattern: /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g },
  { id: 'bearer-literal', pattern: /\bBearer\s+[A-Za-z0-9._~+/-]{24,}=*/g },
  {
    id: 'assigned-secret',
    pattern:
      /\b(?:api[_-]?key|apikey|secret|token|password|passwd|access[_-]?key|private[_-]?key)["']?\s*[:=]\s*["'`][A-Za-z0-9_\-+/=.]{24,}["'`]/gi,
  },
  { id: 'url-credentials', pattern: /\bhttps?:\/\/[^\s/:@'"`]+:[^\s/@'"`$]{8,}@/g },
].map((r) => ({ ...r, secret: true }));

const join = (...parts: string[]) => parts.join('');

/** Names of voice and voice-agent vendors that must never appear (the same list as @omni/live's test). */
export const VENDOR_RULES: Rule[] = [
  `${join('fi', 'sh')}[ ._-]?${join('au', 'dio')}`,
  join('eleven', 'labs'),
  join('vap', 'i\\.ai'),
  join('re', 'tell'),
  join('deep', 'gram'),
  join('carte', 'sia'),
].map((source) => ({ id: 'vendor-name', pattern: new RegExp(source, 'gi'), secret: false }));

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The vendor rules plus any names in OMNI_FORBIDDEN_NAMES. */
export function vendorRules(env: Record<string, string | undefined> = process.env): Rule[] {
  const extra = (env.OMNI_FORBIDDEN_NAMES ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s.length >= 3)
    .map((name) => ({ id: 'vendor-name', pattern: new RegExp(escapeRegExp(name), 'gi'), secret: false }));
  return [...VENDOR_RULES, ...extra];
}

const FAKE = /fake|test|example|dummy|placeholder|redacted|sample|not[-_ ]?a[-_ ]?real|your[-_ ]|<|\$\{/i;

/** Fixed prefixes of real key formats, removed before the hand-written-fixture check (their words are not a hint). */
const KEY_PREFIX =
  /^(?:nwk_(?:live|test)_|(?:sk|rk)_live_|sk-(?:proj-|ant-[a-z]+\d{0,3}-|or-v1-)?|gh[pousr]_|github_pat_|xox[abposr]-)/;

function looksFake(value: string): boolean {
  if (FAKE.test(value)) return true;
  const core = value
    .replace(/^[^=:'"`]*[=:]\s*['"`]?/, '')
    .replace(/['"`]$/, '')
    .replace(KEY_PREFIX, '');
  // Two or more plain lowercase words joined by - or _ ("zq9-local-secret-7d41") is a hand-written fixture; keys are random.
  if (core.split(/[-_]/).filter((part) => /^[a-z]{3,}$/.test(part)).length >= 2) return true;
  return core.length > 0 && new Set(core.replace(/[^A-Za-z0-9]/g, '')).size <= 2;
}

/** Mask a match for a report: its first characters only. */
export const mask = (value: string) =>
  `${value.slice(0, Math.min(8, Math.floor(value.length / 3)))}…(${value.length} chars)`;

/** Every rule match in `text`, with 1-based line numbers. */
export function scanText(text: string, source: string, rules: Rule[]): Finding[] {
  const findings: Finding[] = [];
  const lineStarts = [0];
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) lineStarts.push(i + 1);
  const lineOf = (at: number) => {
    let lo = 0;
    let hi = lineStarts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if ((lineStarts[mid] as number) <= at) lo = mid;
      else hi = mid - 1;
    }
    return lo + 1;
  };
  for (const rule of rules) {
    rule.pattern.lastIndex = 0;
    for (const m of text.matchAll(rule.pattern)) {
      if (rule.secret && looksFake(m[0])) continue;
      findings.push({ source, line: lineOf(m.index ?? 0), rule: rule.id, excerpt: rule.secret ? mask(m[0]) : m[0] });
    }
  }
  return findings.sort((a, b) => a.line - b.line);
}
