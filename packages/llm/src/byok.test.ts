import { describe, expect, it } from 'vitest';
import { BYOK_PRESETS, byok, byokFromEnv, realtimeVerdict } from './byok.ts';

describe('bring your own model', () => {
  it('local presets need no key and cost nothing; their URL can be overridden', () => {
    const local = byok({ preset: 'ollama' });
    expect(local.baseUrl).toBe('http://127.0.0.1:11434/v1');
    expect(local.provider.id).toBe('ollama');
    expect(byok({ preset: 'ollama', baseUrl: 'http://10.0.0.5:11434/v1' }).baseUrl).toBe('http://10.0.0.5:11434/v1');
  });

  it('cloud presets read their key from the environment and refuse without one', () => {
    expect(() => byok({ preset: 'groq' }, {})).toThrow(/GROQ_API_KEY/);
    const groq = byok({ preset: 'groq' }, { GROQ_API_KEY: 'gsk_test' });
    expect(groq.baseUrl).toBe('https://api.groq.com/openai/v1');
    expect(byok({ preset: 'anthropic' }, { ANTHROPIC_API_KEY: 'k' }).provider.id).toBe('anthropic');
    expect(() => byok({ preset: 'cloudflare' }, { CLOUDFLARE_API_TOKEN: 't' })).toThrow(/ACCOUNT_ID/);
  });

  it('a bare URL is a custom endpoint, and unknown presets are named in the error', () => {
    expect(byok({ baseUrl: 'https://gateway.example/v1' }).preset.id).toBe('custom');
    expect(() => byok({ preset: 'nope' })).toThrow(/ollama/);
  });

  it('reads the model from OMNI_MODEL_PRESET and OMNI_MODEL', () => {
    expect(byokFromEnv({})).toBeNull();
    expect(() => byokFromEnv({ OMNI_MODEL_PRESET: 'ollama' })).toThrow(/OMNI_MODEL/);
    const chosen = byokFromEnv({ OMNI_MODEL_PRESET: 'acp', OMNI_MODEL: 'claude-haiku-5.5' });
    expect(chosen?.model).toBe('claude-haiku-5.5');
    expect(chosen?.preset.kind).toBe('agent');
  });

  it('every preset has a label, a kind and a way to reach it', () => {
    for (const p of Object.values(BYOK_PRESETS)) {
      expect(p.label.length).toBeGreaterThan(1);
      expect(p.baseUrl !== undefined || p.native !== undefined || p.id === 'custom').toBe(true);
    }
  });

  it('realtime verdict: a model must write faster than the voice speaks', () => {
    expect(realtimeVerdict({ firstTextSeconds: 1.4, charsPerSecond: 150 }).factor).toBe(5);
    expect(realtimeVerdict({ firstTextSeconds: 2, charsPerSecond: 20 }).keepsUp).toBe(false);
  });
});
