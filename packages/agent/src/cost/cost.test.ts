import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { costFromRow, fakeLlm, findPrice } from '@omni/llm';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { filledBrief, json, memoryIo, tempDir, text } from '../../test/helpers.ts';
import type { ChosenModel } from '../model.ts';
import {
  combine,
  DEFAULT_MS_PER_MEGAPIXEL_FRAME,
  estimateLine,
  estimateModel,
  estimateRender,
  estimateSpeech,
} from './estimate.ts';
import { DEFAULT_MAX_RENDER_MINUTES, DEFAULT_MAX_USD, exceeds, previewCost, thresholdFor } from './gate.ts';
import { MIN_FRAMES_TO_MEASURE, readSpeeds, recordSpeed, speedFile } from './speed.ts';

const FIXTURES = fileURLToPath(new URL('../../test/fixtures/', import.meta.url));
const dir = tempDir('cost');
afterAll(() => rmSync(dir, { recursive: true, force: true }));
afterEach(() => vi.unstubAllEnvs());

const chosen = (over: Partial<ChosenModel> = {}): ChosenModel => ({
  provider: fakeLlm({ script: [] }),
  name: 'anthropic',
  model: 'claude-sonnet-5-5',
  family: 'anthropic',
  free: false,
  ...over,
});

describe('estimateModel', () => {
  it('counts tokens from characters and prices them from the @omni/llm table', () => {
    const e = estimateModel(chosen(), { chars: 3500 }, 500);
    expect(e).toMatchObject({ inputTokens: 1000, outputTokens: 500, priced: true });
    const row = findPrice('anthropic', 'claude-sonnet-5-5');
    if (row === undefined) throw new Error('the price row is gone');
    const usage = {
      inputTokens: 1000,
      cachedInputTokens: 0,
      cacheWriteTokens: 0,
      outputTokens: 500,
      reasoningTokens: 0,
      totalTokens: 1500,
      reported: true,
    };
    expect(e.usd).toBe(costFromRow(usage, row).usd);
    expect(e.usd).toBeCloseTo(0.007, 10);
  });

  it('grows the output with the reasoning effort, adds image tokens, and is free for the fake', () => {
    expect(estimateModel(chosen({ effort: 'high' }), { chars: 0 }, 500).outputTokens).toBe(2000);
    expect(estimateModel(chosen(), { chars: 0, images: 1 }, 1).inputTokens).toBe(1600);
    expect(estimateModel(chosen({ free: true, family: 'fake' }), { chars: 9999 }, 99)).toMatchObject({
      usd: 0,
      priced: true,
      basis: 'free',
    });
  });

  it('says so when the table has no row', () => {
    const e = estimateModel(chosen({ model: 'mystery-9' }), { chars: 100 }, 100);
    expect(e).toMatchObject({ usd: 0, priced: false });
    expect(e.basis).toContain('no price');
  });
});

describe('estimateSpeech', () => {
  const neurawaves = { id: 'neurawaves', kind: 'neurawaves' as const, model: undefined };

  it('prices UTF-8 bytes at the voice model rate', () => {
    const e = estimateSpeech(['é'.repeat(500_000), 'a'.repeat(0)], neurawaves, {});
    expect(e).toMatchObject({ characters: 500_000, bytes: 1_000_000, requests: 2, priced: true });
    expect(e.usd).toBeCloseTo(15, 10);
    expect(estimateSpeech(['a'.repeat(1_000_000)], { ...neurawaves, model: 'expressive' }, {}).usd).toBeCloseTo(65, 10);
  });

  it('takes a rate from the environment, and is unpriced for a model it has no rate for', () => {
    const rate = { OMNI_SPEECH_USD_PER_MBYTE_STANDARD: '30' };
    expect(estimateSpeech(['a'.repeat(1_000_000)], neurawaves, rate).usd).toBeCloseTo(30, 10);
    expect(estimateSpeech(['hello'], { ...neurawaves, model: 'new-voice' }, {})).toMatchObject({ priced: false });
  });

  it('is free for the fake provider and a provider module', () => {
    for (const kind of ['fake', 'module'] as const) {
      expect(estimateSpeech(['hello world'], { id: 'x', kind, model: undefined }, {})).toMatchObject({
        usd: 0,
        priced: true,
      });
    }
  });
});

describe('estimateRender', () => {
  const hd = { width: 1920, height: 1080 };

  it('uses a default speed until one is measured, and says so', () => {
    const e = estimateRender(300, hd, 1);
    expect(e.basis).toBe('default');
    const perFrame = DEFAULT_MS_PER_MEGAPIXEL_FRAME * 2.0736;
    expect(e.msPerFrame).toBeCloseTo(perFrame, 0);
    expect(e.seconds).toBeCloseTo((300 * perFrame) / 1000, 0);
  });

  it('uses the measured speed of the worker count, else the 1-worker speed (no speedup assumed)', () => {
    const speeds = { '1': 40, '2': 25 };
    expect(estimateRender(100, hd, 2, speeds)).toMatchObject({ basis: 'measured', msPerFrame: 51.9 });
    expect(estimateRender(100, hd, 4, speeds).msPerFrame).toBe(83);
  });
});

describe('thresholds', () => {
  it('defaults to USD 0.50 and 10 minutes, and flags beat the environment', () => {
    expect(thresholdFor({ yes: false }, {})).toEqual({
      usd: DEFAULT_MAX_USD,
      renderMinutes: DEFAULT_MAX_RENDER_MINUTES,
    });
    expect(DEFAULT_MAX_USD).toBe(0.5);
    expect(DEFAULT_MAX_RENDER_MINUTES).toBe(10);
    const env = { OMNI_MAX_USD: '2', OMNI_MAX_RENDER_MINUTES: '30' };
    expect(thresholdFor({ yes: false }, env)).toEqual({ usd: 2, renderMinutes: 30 });
    expect(thresholdFor({ yes: false, 'max-usd': 0.1, 'max-render-minutes': 1 }, env)).toEqual({
      usd: 0.1,
      renderMinutes: 1,
    });
    expect(thresholdFor({ yes: false }, { OMNI_MAX_USD: 'lots' }).usd).toBe(0.5);
  });

  it('lists why an estimate is over: dollars, an unknown price, render time', () => {
    const t = { usd: 0.5, renderMinutes: 10 };
    const speech = estimateSpeech(
      ['a'.repeat(100_000)],
      { id: 'neurawaves', kind: 'neurawaves', model: 'expressive' },
      {},
    );
    expect(exceeds(combine('voice', { speech }), t)).toEqual(['USD 6.50 is over the limit of USD 0.5']);
    const unknown = combine('storyboard', { model: estimateModel(chosen({ model: 'mystery-9' }), { chars: 10 }, 10) });
    expect(exceeds(unknown, t)[0]).toContain('no known price');
    const long = combine('render', { render: estimateRender(100_000, { width: 1920, height: 1080 }, 1) });
    expect(exceeds(long, t)[0]).toContain('minutes of render time is over the limit of 10');
    expect(exceeds(combine('render', { render: estimateRender(30, { width: 320, height: 180 }, 1) }), t)).toEqual([]);
  });
});

describe('previewCost', () => {
  const small = combine('render', { render: estimateRender(30, { width: 320, height: 180 }, 1) });
  const paid = combine('voice', {
    speech: estimateSpeech(['a'.repeat(10_000)], { id: 'neurawaves', kind: 'neurawaves', model: undefined }, {}),
  });
  const big = combine('render', { render: estimateRender(100_000, { width: 1920, height: 1080 }, 1) });

  it('says nothing for a light render, prints a paid step, and prints nothing with --json', () => {
    const quiet = memoryIo(dir);
    previewCost(quiet, false, small, { yes: false }, {});
    expect(quiet.err).toBe('');
    const loud = memoryIo(dir);
    previewCost(loud, false, paid, { yes: false }, {});
    expect(loud.err).toContain(
      'estimate (voice): 10,000 characters (10,000 bytes) in 1 request to neurawaves: USD 0.15',
    );
    const machine = memoryIo(dir);
    previewCost(machine, true, paid, { yes: false }, {});
    expect(machine.err).toBe('');
  });

  it('refuses above the threshold without --yes, with the estimate in the error, and goes on with it', () => {
    const io = memoryIo(dir);
    expect(() => previewCost(io, false, big, { yes: false }, {})).toThrowError(
      /OMNI_AGENT_COST|Stopped before anything/,
    );
    try {
      previewCost(io, false, big, { yes: false }, {});
    } catch (error) {
      const e = error as { code: string; details: { reasons: string[]; estimate: { step: string } } };
      expect(e.code).toBe('OMNI_AGENT_COST');
      expect(e.details.estimate.step).toBe('render');
      expect(e.details.reasons).toHaveLength(1);
    }
    expect(io.err).toBe('');
    expect(previewCost(io, false, big, { yes: true }, {})).toBe(big);
    expect(io.err).toContain('estimate (render): 100,000 frames at 1920x1080');
    expect(estimateLine(big)).toContain('a default speed: no render measured here yet');
  });
});

describe('the measured speed', () => {
  it('records the speed of renders long enough to measure, per worker count, and survives a bad file', async () => {
    const cwd = tempDir('speed');
    expect(readSpeeds(cwd)).toEqual({});
    await recordSpeed(cwd, { frames: MIN_FRAMES_TO_MEASURE - 1, width: 1000, height: 1000, workers: 1, wallMs: 1000 });
    expect(existsSync(speedFile(cwd))).toBe(false);
    await recordSpeed(cwd, { frames: 100, width: 1000, height: 1000, workers: 1, wallMs: 5000 });
    await recordSpeed(cwd, { frames: 100, width: 1000, height: 1000, workers: 2, wallMs: 3000 });
    expect(readSpeeds(cwd)).toEqual({ '1': 50, '2': 30 });
    writeFileSync(speedFile(cwd), '{ nope');
    expect(readSpeeds(cwd)).toEqual({});
    rmSync(cwd, { recursive: true, force: true });
  });
});

describe('the commands', () => {
  const script = 'Every shape starts from a {show dot}point. {pause 0.3}Two dots draw a {show line}line.\n';
  writeFileSync(join(dir, 'script.txt'), script);

  it('omni voice reports its estimate in --json and on stderr, and the fake is free', async () => {
    const result = await json<{
      estimate: { step: string; usd: number; priced: boolean; speech: { characters: number } };
    }>(['voice', 'script.txt', '-o', 'v.wav', '--provider', 'fake'], dir);
    expect(result.estimate).toMatchObject({ step: 'voice', usd: 0, priced: true });
    expect(result.estimate.speech.characters).toBeGreaterThan(40);
    const plain = await text(['voice', 'script.txt', '-o', 'v2.wav', '--provider', 'fake'], dir);
    expect(plain.code).toBe(0);
    expect(plain.err).toContain('estimate (voice):');
  });

  it('omni voice with a paid provider stops above --max-usd before any request, and names the way on', async () => {
    // Any request would go to a closed local port: nothing here can reach a real service.
    vi.stubEnv('NEURAWAVES_API_KEY', 'test-key-not-real');
    vi.stubEnv('NEURAWAVES_BASE_URL', 'http://127.0.0.1:9');
    const fetchSpy = vi.fn(() => Promise.reject(new Error('no network in tests')));
    vi.stubGlobal('fetch', fetchSpy);
    const refused = await json<{ error: { code: string; message: string; hint: string } }>(
      ['voice', 'script.txt', '-o', 'paid.wav', '--provider', 'neurawaves', '--max-usd', '0.0001'],
      dir,
      1,
    );
    vi.unstubAllGlobals();
    expect(refused.error.code).toBe('OMNI_AGENT_COST');
    expect(refused.error.message).toContain('Stopped before anything was sent or rendered');
    expect(refused.error.message).toContain('is over the limit of USD 0.0001');
    expect(refused.error.hint).toContain('--yes');
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(existsSync(join(dir, 'paid.wav'))).toBe(false);
  });

  it('omni storyboard stops for a model with no known price, and an over-limit price, before calling it', async () => {
    writeFileSync(join(dir, 'brief.json'), JSON.stringify(filledBrief(null)));
    const fetchSpy = vi.fn(() => Promise.reject(new Error('no network in tests')));
    vi.stubGlobal('fetch', fetchSpy);
    vi.stubEnv('ANTHROPIC_API_KEY', 'test-key-not-real');
    const dear = await json<{ error: { code: string; message: string } }>(
      ['storyboard', 'brief.json', '-o', 'a.json', '--provider', 'anthropic', '--max-usd', '0.0001'],
      dir,
      1,
    );
    expect(dear.error.code).toBe('OMNI_AGENT_COST');
    expect(dear.error.message).toContain('output tokens on anthropic claude-sonnet-5-5: USD ');
    const unknown = await json<{ error: { code: string; message: string } }>(
      [
        'storyboard',
        'brief.json',
        '-o',
        'b.json',
        '--provider',
        'openai-compatible',
        '--base-url',
        'http://127.0.0.1:9/v1',
        '--model',
        'local-1',
      ],
      dir,
      1,
    );
    expect(unknown.error.code).toBe('OMNI_AGENT_COST');
    expect(unknown.error.message).toContain('no known price');
    vi.unstubAllGlobals();
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(existsSync(join(dir, 'a.json')) || existsSync(join(dir, 'b.json'))).toBe(false);
  });

  it('omni storyboard through the fake prints the token estimate and adds it to --json', async () => {
    writeFileSync(join(dir, 'replies.json'), JSON.stringify([JSON.stringify({ scenes: [scene()] })]));
    const brief = { ...filledBrief('swiss'), format: { aspect: '16:9', durationSeconds: 4 } };
    writeFileSync(join(dir, 'fixed.json'), JSON.stringify(brief));
    const io = await text(
      ['storyboard', 'fixed.json', '-o', 'f.json', '--provider', 'fake', '--script', 'replies.json'],
      dir,
    );
    expect(io.code, io.err).toBe(0);
    expect(io.err).toMatch(
      /estimate \(storyboard\): about [\d,]+ input and [\d,]+ output tokens on fake fake-1: USD 0\.00/,
    );
  });

  it('omni render stops above --max-render-minutes before it draws a frame, and renders with --yes', async () => {
    const refused = await json<{ error: { code: string; details?: unknown; message: string } }>(
      ['render', join(FIXTURES, 'card.ts'), '-o', 'card.mp4', '--max-render-minutes', '0.0001'],
      dir,
      1,
    );
    expect(refused.error.code).toBe('OMNI_AGENT_COST');
    expect(refused.error.message).toContain('30 frames at 320x180');
    expect(existsSync(join(dir, 'card.mp4'))).toBe(false);
    const done = await json<{
      frames: number;
      estimate: { step: string; renderSeconds: number; render: { basis: string } };
    }>(['render', join(FIXTURES, 'card.ts'), '-o', 'card.mp4', '--max-render-minutes', '0.0001', '--yes'], dir);
    expect(done.frames).toBe(30);
    expect(done.estimate).toMatchObject({ step: 'render', render: { basis: 'default' } });
    expect(existsSync(join(dir, 'card.mp4'))).toBe(true);
  });

  it('omni render under the default limits is quiet and as before', async () => {
    const io = await text(['render', join(FIXTURES, 'card.ts'), '-o', 'quiet.mp4'], dir);
    expect(io.code, io.err).toBe(0);
    expect(io.err).toBe('');
    expect(readFileSync(join(dir, 'quiet.mp4')).length).toBeGreaterThan(1000);
  });
});

function scene() {
  return {
    id: 'only',
    intent: 'The viewer sees the whole idea at once',
    duration: 4,
    narration: '',
    anchors: [{ kind: 'time', ref: '0', effect: 'the title appears' }],
    assets: [],
  };
}
