import { describe, expect, it } from 'vitest';
import { redactor } from './redact.ts';

describe('redactor', () => {
  it('replaces every occurrence of each secret, longest first', () => {
    const redact = redactor(['abcdef123456', 'abcdef', undefined, 'tiny']);
    expect(redact('key abcdef123456 and abcdef and abcdef123456')).toBe('key [redacted] and [redacted] and [redacted]');
    // Secrets shorter than six characters are not worth masking: they would eat ordinary text.
    expect(redact('a tiny word')).toBe('a tiny word');
  });

  it('masks credential-shaped text it was not told about', () => {
    const redact = redactor([]);
    expect(redact('Authorization: Bearer abcdefghij0123456789')).toBe('Authorization: Bearer [redacted]');
    expect(redact('bad key sk-live_abcdef123456')).toBe('bad key [redacted]');
    expect(redact('x-api-key: 0123456789abcdef')).toBe('x-api-key: [redacted]');
    expect(redact('plain text')).toBe('plain text');
  });
});
