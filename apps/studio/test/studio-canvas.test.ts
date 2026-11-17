/** The studio canvas's pure parts: the clock text, the markers of a scene, and the shortcut keys. */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { compileScene } from '@omni/scene';
import '@omni/scene/node';
import { describe, expect, it } from 'vitest';
import { SCENES, sceneById } from '../browser/studio/catalog.ts';
import { clockText } from '../browser/studio/clock.ts';
import { markersOf } from '../browser/studio/markers.ts';
import type { StudioSession } from '../browser/studio/session.ts';
import { handleKey, SHORTCUTS } from '../browser/studio/shortcuts.ts';

const EXAMPLES = fileURLToPath(new URL('../../../examples/json/', import.meta.url));

describe('clockText', () => {
  it('writes minutes, seconds and hundredths, rounded to the nearest hundredth', () => {
    expect(clockText(0)).toBe('0:00.00');
    expect(clockText(1.2)).toBe('0:01.20');
    expect(clockText(1.1999999)).toBe('0:01.20');
    expect(clockText(61.5)).toBe('1:01.50');
    expect(clockText(3.999)).toBe('0:04.00');
    expect(clockText(-2)).toBe('0:00.00');
  });
});

describe('markers', () => {
  it('lists the anchors of the anchors example, in time order, with their kinds', () => {
    const result = compileScene(JSON.parse(readFileSync(`${EXAMPLES}anchors.json`, 'utf8')));
    if (!result.ok) throw new Error(result.errors.map((e) => e.message).join('\n'));
    expect(markersOf(result.ir).map((m) => [m.id, m.kind, m.time])).toEqual([
      ['intro', 'marker', 0.3],
      ['reveal', 'marker', 1.2],
      ['pop', 'event', 2.1],
      ['outro', 'marker', 3],
    ]);
  });

  it('leaves out anchors without a time and anchors on a node’s own clock', () => {
    const anchors = {
      a: { id: 'a', kind: 'marker', ref: 'a' },
      b: { id: 'b', kind: 'marker', ref: 'b', time: 1, scope: 'card' },
      c: { id: 'c', kind: 'word', ref: 'hello', time: 0.5 },
    } as const;
    expect(markersOf({ anchors }).map((m) => m.id)).toEqual(['c']);
  });
});

describe('the scene catalog', () => {
  it('has unique ids, a fallback for an unknown id, and a file in the examples for every JSON scene', () => {
    expect(new Set(SCENES.map((s) => s.id)).size).toBe(SCENES.length);
    expect(sceneById('nope').id).toBe(SCENES[0]?.id);
    for (const s of SCENES) {
      if (s.source.kind === 'json') {
        const file = s.source.url.split('/').pop();
        expect(() => readFileSync(`${EXAMPLES}${file}`, 'utf8'), s.id).not.toThrow();
      }
    }
  });
});

function fakeSession() {
  const calls: string[] = [];
  const session = {
    player: { duration: 4 },
    store: { get: () => ({ loop: true }) },
    toggle: () => calls.push('toggle'),
    step: (n: number) => calls.push(`step ${n}`),
    skip: (n: number) => calls.push(`skip ${n}`),
    seek: (t: number) => calls.push(`seek ${t}`),
    jumpMarker: (d: number) => calls.push(`marker ${d}`),
    setLoop: (v: boolean) => calls.push(`loop ${v}`),
  };
  return { session: session as unknown as StudioSession, calls };
}

const key = (k: string, extra: Partial<KeyboardEvent> = {}) =>
  ({ key: k, shiftKey: false, ctrlKey: false, metaKey: false, altKey: false, target: null, ...extra }) as KeyboardEvent;

describe('shortcuts', () => {
  it('maps each key to its action', () => {
    const { session, calls } = fakeSession();
    for (const k of [' ', 'k', 'ArrowRight', 'ArrowLeft', ',', '.', 'Home', 'End', '[', ']', 'l']) {
      expect(handleKey(session, key(k)), k).toBe(true);
    }
    expect(handleKey(session, key('ArrowRight', { shiftKey: true }))).toBe(true);
    expect(handleKey(session, key('ArrowLeft', { shiftKey: true }))).toBe(true);
    expect(calls).toEqual([
      'toggle',
      'toggle',
      'step 1',
      'step -1',
      'step -1',
      'step 1',
      'seek 0',
      'seek 4',
      'marker -1',
      'marker 1',
      'loop false',
      'skip 1',
      'skip -1',
    ]);
  });

  it('leaves other keys, and keys with a modifier, to the browser', () => {
    const { session, calls } = fakeSession();
    expect(handleKey(session, key('a'))).toBe(false);
    expect(handleKey(session, key('ArrowRight', { ctrlKey: true }))).toBe(false);
    expect(handleKey(session, key('k', { metaKey: true }))).toBe(false);
    expect(calls).toEqual([]);
  });

  it('does nothing before a scene is playing', () => {
    const { session } = fakeSession();
    (session as unknown as { player: null }).player = null;
    expect(handleKey(session, key(' '))).toBe(false);
  });

  it('lists every shortcut once for the page to show', () => {
    expect(SHORTCUTS.length).toBeGreaterThan(5);
    expect(new Set(SHORTCUTS.map((s) => s.label + s.keys.join())).size).toBe(SHORTCUTS.length);
  });
});
