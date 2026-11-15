/** The budget ledger on the runtime's D1: reservations, refusals by scope, settlement and overruns. */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { LocalStudio } from '../scripts/local-runtime.ts';
import {
  audioSeconds,
  estimateModel,
  estimateSpeech,
  estimateTranscription,
  inputTokenBound,
  priceRow,
} from '../src/budget/estimate.ts';
import { type Limits, reserve, settle, spend } from '../src/budget/ledger.ts';
import { readConfig, usdToMicros } from '../src/config.ts';
import { start } from './client.ts';

let studio: LocalStudio;
beforeAll(async () => {
  studio = await start();
});
afterAll(() => studio.dispose());
beforeEach(async () => {
  await studio.db.prepare('DELETE FROM budget_ledger').run();
});

const limits: Limits = { capMicros: 1000, userCapMicros: 600, sessionCapMicros: 300 };
let n = 0;
const r = (userId: string, sessionId: string | null, micros: number) => ({
  id: `r${++n}`,
  userId,
  sessionId,
  kind: 'model' as const,
  detail: 'test',
  micros,
});

describe('reserve', () => {
  it('reserves under every cap and refuses the call that would cross one, naming the scope', async () => {
    const db = studio.db;
    expect((await reserve(db, limits, r('u1', 's1', 300), 1)).ok).toBe(true);
    const session = await reserve(db, limits, r('u1', 's1', 1), 2);
    expect(session).toMatchObject({ ok: false, scope: 'session', spentMicros: 300, capMicros: 300, neededMicros: 1 });
    expect((await reserve(db, limits, r('u1', 's2', 300), 3)).ok).toBe(true);
    expect(await reserve(db, limits, r('u1', null, 1), 4)).toMatchObject({
      ok: false,
      scope: 'user',
      spentMicros: 600,
    });
    expect((await reserve(db, limits, r('u2', null, 400), 5)).ok).toBe(true);
    expect(await reserve(db, limits, r('u3', null, 1), 6)).toMatchObject({
      ok: false,
      scope: 'studio',
      spentMicros: 1000,
    });
    expect(await spend(db, 'u1', 's1')).toEqual({ studio: 1000, user: 600, session: 300 });
  });

  it('lets a call take exactly what is left', async () => {
    expect((await reserve(studio.db, limits, r('u1', null, 600), 1)).ok).toBe(true);
    expect((await reserve(studio.db, limits, r('u2', null, 400), 1)).ok).toBe(true);
    expect((await spend(studio.db, 'u1', null)).studio).toBe(1000);
  });
});

describe('settle', () => {
  it('replaces the reservation with the actual cost, frees the rest, and settles once', async () => {
    const a = r('u1', null, 500);
    await reserve(studio.db, limits, a, 1);
    expect(await settle(studio.db, a.id, 120, 2)).toEqual({ chargedMicros: 120, overrun: false, settled: true });
    expect(await settle(studio.db, a.id, 400, 3)).toEqual({ chargedMicros: 120, overrun: false, settled: false });
    expect((await spend(studio.db, 'u1', null)).user).toBe(120);
    expect((await reserve(studio.db, limits, r('u1', null, 480), 4)).ok).toBe(true);
  });

  it('keeps the reservation when the cost is unknown, and charges nothing for a refused call', async () => {
    const a = r('u1', null, 200);
    const b = r('u1', null, 100);
    await reserve(studio.db, limits, a, 1);
    await reserve(studio.db, limits, b, 1);
    await settle(studio.db, a.id, null, 2);
    await settle(studio.db, b.id, 0, 2);
    expect((await spend(studio.db, 'u1', null)).user).toBe(200);
  });

  it('records an overrun at its real cost and refuses the next call', async () => {
    const a = r('u1', null, 100);
    await reserve(studio.db, limits, a, 1);
    expect(await settle(studio.db, a.id, 650, 2)).toEqual({ chargedMicros: 650, overrun: true, settled: true });
    const row = await studio.db
      .prepare('SELECT overrun, actual_micros FROM budget_ledger WHERE id = ?1')
      .bind(a.id)
      .first();
    expect(row).toEqual({ overrun: 1, actual_micros: 650 });
    expect(await reserve(studio.db, limits, r('u1', null, 1), 3)).toMatchObject({ ok: false, scope: 'user' });
  });
});

describe('estimates are upper bounds', () => {
  it('prices Ember input per byte at the dearest rate and output at the clamp', () => {
    const row = priceRow('meta/muse-ember-1.0');
    const request = {
      model: 'meta/muse-ember-1.0',
      system: 'Be brief.',
      messages: [{ role: 'user' as const, content: 'héllo' }],
    };
    // 64 base + 9 system bytes + 6 bytes + 16 per message.
    expect(inputTokenBound(request)).toBe(64 + 9 + 6 + 16);
    const e = estimateModel(request, row, 1000);
    expect(e.micros).toBe(Math.ceil(95 * 0.1 + 1000 * 0.5));
    expect(() => priceRow('@cf/unknown/model')).toThrow(/No price row/);
    expect(() =>
      inputTokenBound({
        model: 'x',
        messages: [{ role: 'user', content: [{ type: 'audio', data: 'AA', mime: 'audio/wav' }] }],
      }),
    ).toThrow(/does not take audio/);
  });

  it('prices speech per byte by voice model and transcription per started second', () => {
    const config = readConfig({});
    expect(estimateSpeech('abcd', 'standard', config.speechMicrosPerMByte)).toBe(60);
    expect(estimateSpeech('abcd', 'expressive', config.speechMicrosPerMByte)).toBe(260);
    expect(estimateSpeech('abcd', 'mystery', config.speechMicrosPerMByte)).toBe(260);
    expect(estimateTranscription(1.2, config.transcribeMicrosPerSecond)).toBe(200);
    expect(estimateTranscription(0, config.transcribeMicrosPerSecond)).toBe(100);
    expect(audioSeconds(new Uint8Array(5000), 'audio/webm')).toEqual({ seconds: 5, exact: false });
  });

  it('reads the D7 cap and the limits from config, with defaults', () => {
    const d = readConfig({});
    expect(d.capMicros).toBe(usdToMicros(50));
    expect(d.userCapMicros).toBe(usdToMicros(10));
    expect(d.sessionCapMicros).toBe(usdToMicros(2));
    expect(readConfig({ STUDIO_CAP_USD: '12.5' }).capMicros).toBe(12_500_000);
    expect(() => readConfig({ STUDIO_CAP_USD: '-1' })).toThrow(/STUDIO_CAP_USD/);
  });
});
