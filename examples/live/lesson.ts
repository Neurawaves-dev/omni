/**
 * The demo lesson: the board the tutor starts from, what the tutor is told,
 * and the scripted replies of the offline mode (a fake model that streams
 * them in chunks at a model-like pace). Shared by the page and the dev
 * server. Browser-safe.
 */
import { composition, path, rect } from '@omni/core';
import { liveScene } from '@omni/live';
import { fakeLlm, type LlmProvider, type StreamEvent } from '@omni/llm';
import { text } from '@omni/text';

export const WIDTH = 1280;
export const HEIGHT = 720;

export const THEME = { accent: '#f59e0b', text: '#f8fafc', muted: '#94a3b8', surface: '#111827' };

export const INSTRUCTIONS =
  'Teach the area of a triangle to a curious 12-year-old, in three or four short sentences per reply. ' +
  'The board has a triangle (tri), its base (base), its height (height), a formula (formula) and a live meter (meter).';

/** The board at time 0: hidden parts the cues reveal, and a meter bound to a live value. */
export function lessonScene() {
  const scene = liveScene({
    base: composition({
      id: 'triangle-lesson',
      width: WIDTH,
      height: HEIGHT,
      fps: 30,
      duration: 1,
      children: [
        rect({ id: 'bg', x: WIDTH / 2, y: HEIGHT / 2, width: WIDTH, height: HEIGHT, fill: '#0b1026' }),
        text({ id: 'title', x: WIDTH / 2, y: 70, text: 'Area of a triangle', size: 48, fill: THEME.text }),
        path({
          id: 'tri',
          d: 'M 340 560 L 940 560 L 640 240 Z',
          stroke: '#e2e8f0',
          strokeWidth: 6,
          strokeJoin: 'round',
          fill: null,
          trimEnd: 0,
        }),
        path({
          id: 'base',
          d: 'M 340 560 L 940 560',
          stroke: THEME.accent,
          strokeWidth: 10,
          strokeCap: 'round',
          opacity: 0,
        }),
        path({
          id: 'height',
          d: 'M 640 560 L 640 240',
          stroke: '#38bdf8',
          strokeWidth: 6,
          dash: [14, 10],
          trimEnd: 0,
          opacity: 0,
        }),
        text({
          id: 'formula',
          x: WIDTH / 2,
          y: 640,
          text: 'A = ½ × base × height',
          size: 44,
          fill: THEME.accent,
          opacity: 0,
        }),
        rect({ id: 'meter-bg', x: 1100, y: 660, width: 240, height: 16, radius: 8, fill: '#1e293b' }),
        rect({ id: 'meter', x: 1100, y: 660, width: 0, height: 16, radius: 8, fill: '#22c55e' }),
      ],
    }),
    theme: THEME,
  });
  // A live value (say, a slider for the base length) drives the meter; it is shown, not spoken (R15.4).
  scene.apply({ op: 'bind', at: 0, id: 'meter', prop: 'width', source: 'base-length', default: 0, smoothing: 0.15 });
  return scene;
}

/** The offline tutor's replies, in order. Cues sit right before their words. */
export const REPLIES = [
  'Every triangle has three sides. {write tri}Here is one on the board. ' +
    '{show base}The bottom side is called the base. ' +
    '{write height}The height goes straight up from the base to the top corner. ' +
    '{show formula}Its area is half of the base times the height. ' +
    '{pulse formula}Remember that formula, because every problem uses it.',
  'Good question. {write height}The height must meet the base at a right angle. ' +
    '{image pic tile.png 1090 300 180 180}Think of the corner of this square tile, ' +
    '{text note 1090 420 "right angle" 30 #38bdf8}which is a perfect right angle. ' +
    'So we always measure {pulse height}straight up, never along a {pulse tri}slanted side.',
  'Exactly. {color base #22c55e}A longer base gives a bigger area, {pulse meter}as the meter shows. ' +
    '{show formula}Half the {pulse base}base times the {pulse height}height. {pulse formula}That is the whole rule.',
];

/**
 * A scripted model that streams like a real one: the first text after
 * `firstToken` seconds, then a chunk every `perChunk` seconds.
 */
export function pacedModel(
  options: { firstToken?: number; perChunk?: number; chunkSize?: number } = {},
): LlmProvider & {
  readonly requests: { system: string | undefined }[];
} {
  const inner = fakeLlm({ script: REPLIES.map((r) => ({ text: r })), chunkSize: options.chunkSize ?? 12 });
  const sleep = (s: number) => new Promise((resolve) => setTimeout(resolve, s * 1000));
  return {
    id: 'paced-fake',
    capabilities: (model) => inner.capabilities(model),
    complete: (request) => inner.complete(request),
    get requests() {
      return inner.requests.map((r) => ({ system: r.system }));
    },
    async *stream(request): AsyncGenerator<StreamEvent, void, undefined> {
      let first = true;
      for await (const event of inner.stream(request)) {
        if (event.type === 'text') {
          await sleep(first ? (options.firstToken ?? 0.25) : (options.perChunk ?? 0.02));
          first = false;
          request.signal?.throwIfAborted();
        }
        yield event;
      }
    },
  };
}
