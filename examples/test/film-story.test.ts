/**
 * The live part of the demo film and the showreel is one connected story (owner, 2026-11-26): the tutor explains, a
 * viewer cuts in, the tutor is stopped, the question appears as it is transcribed, and the display changes to the
 * answer. These checks read the committed take and the compositions' timings, so a new take that breaks the story's
 * shape (a cut in the middle of a sentence, a film over three minutes, a Kiro scene that is not on screen long enough)
 * fails here instead of in a render.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

delete process.env.OMNI_LIVE_TAKE;
const { FACTS } = await import('../live-agent/film.ts');
const { SHOWREEL } = await import('../showreel/showreel.ts');
const { FILM } = await import('../film/film.ts');

const kiro = JSON.parse(
  readFileSync(fileURLToPath(new URL('../film/data/narration/f-kiro.json', import.meta.url)), 'utf8'),
) as { duration: number; cues: { verb: string; args: string[]; start: number }[] };

const done = FACTS.sentences.filter((s) => s.complete);
const near = (a: number, b: number) => Math.abs(a - b) < 1e-6;
const a = SHOWREEL.excerpts.a;
const b = SHOWREEL.excerpts.b;
const viewerStart = FACTS.viewerStart as number;
const answerWord = FACTS.answerWord as number;

describe('the take as sentences', () => {
  it('are in order, do not overlap, and an interrupted sentence is marked unfinished', () => {
    for (let i = 1; i < FACTS.sentences.length; i++) {
      expect((FACTS.sentences[i] as { start: number }).start).toBeGreaterThanOrEqual(
        (FACTS.sentences[i - 1] as { end: number }).end,
      );
    }
    expect(FACTS.sentences.some((s) => !s.complete)).toBe(true);
  });
});

describe('the live excerpts', () => {
  it('end the first one on the end of a sentence, and start the second two sentences before the viewer speaks', () => {
    expect(done.some((s) => near(s.end + 0.25, a.to))).toBe(true);
    const explained = done.filter((s) => s.end < viewerStart);
    expect(near((explained[explained.length - 2] as { start: number }).start - 0.15, b.from)).toBe(true);
    expect(b.from).toBeLessThan(viewerStart - 3);
  });

  it('end the second after the second sentence of the answer, so the display that answers is in it', () => {
    const answered = done.filter((s) => s.start >= answerWord - 0.1);
    expect(near((answered[1] as { end: number }).end + 0.3, b.to)).toBe(true);
    expect(b.cut).not.toBeNull();
    const cut = b.cut as { from: number; to: number };
    expect(cut.from).toBeGreaterThan(viewerStart);
    expect(cut.to).toBeLessThanOrEqual(answerWord);
    expect(b.to).toBeGreaterThan(cut.to + 5);
  });

  it('keep the tutor quiet only while the narrator bridges, and before the viewer speaks', () => {
    expect(SHOWREEL.quiet).toBeGreaterThan(1);
    expect(b.from + SHOWREEL.quiet).toBeLessThan(viewerStart);
  });
});

describe('the demo film', () => {
  const starts = FILM.starts as Record<string, number>;
  const order = Object.keys(starts);

  it('is under three minutes, with the Kiro scene right after the agent loop and no montage or stray excerpt', () => {
    expect(FILM.total).toBeLessThan(180);
    expect(FILM.total).toBeGreaterThan(170);
    expect(order.indexOf('kiro')).toBe(order.indexOf('loop') + 1);
    expect(order).not.toContain('montage');
    expect(order).not.toContain('exC');
  });

  it('plays the live story in order: explanation, viewer excerpt, then the numbers', () => {
    const i = (id: string) => order.indexOf(id);
    expect(i('live')).toBeLessThan(i('exA'));
    expect(i('exA')).toBeLessThan(i('exB'));
    expect(i('exB') + 1).toBe(i('after'));
  });

  it('names the four Kiro things, each on its word, and is long enough to show the hook strip finish', () => {
    const cue = (name: string) =>
      (kiro.cues.find((c) => c.verb === 'show' && c.args[0] === name) as { start: number }).start;
    const times = ['spec', 'steering', 'hooks', 'power'].map(cue);
    expect([...times].sort((x, y) => x - y)).toEqual(times);
    const scene = (starts.studio as number) - (starts.kiro as number);
    // The hook strip's result appears 2.6 s after the hooks cue; the scene holds it for at least a second.
    expect(0.35 + cue('hooks') + 2.6 + 1).toBeLessThanOrEqual(scene);
    expect(0.35 + kiro.duration).toBeLessThan(scene);
  });
});
