/**
 * The model's prompt card (design 15): a compact card of the cue language,
 * the verbs this session understands, the scene summary, the theme tokens,
 * and the rules: short sentences, each cue just before the word it belongs
 * to, live values shown and not read out. Kept small, because it goes with
 * every turn and a small model must follow it.
 */
import type { Json } from '@omni/core';
import type { CueActions } from './scene/actions.ts';
import type { SceneSummary } from './scene/summary.ts';

export type PromptCardOptions = {
  actions: CueActions;
  summary: SceneSummary;
  theme?: Record<string, Json>;
  /** What the lesson is about and how to teach it. */
  instructions?: string;
  /** The reply language, as a BCP-47 tag. */
  lang?: string;
  /** After an interruption: what the viewer heard, where it stopped, and the scene then. */
  interrupted?: { interruptedAt: number; heard: string; sceneSummary: SceneSummary } | null;
};

/** The system prompt for one turn. */
export function promptCard(options: PromptCardOptions): string {
  const verbs = Object.values(options.actions)
    .map((a) => `- {${a.usage.replace(/:/, '}:')}`)
    .join('\n');
  const theme =
    options.theme === undefined || Object.keys(options.theme).length === 0 ? '' : JSON.stringify(options.theme);
  const lines = [
    'You are a live tutor. You speak, and the canvas draws as you speak.',
    ...(options.instructions === undefined ? [] : [options.instructions]),
    '',
    'Cue language:',
    '- Write plain narration. Put a cue in braces right before the word it belongs to: "Here is a {show tri}triangle."',
    '- {verb target args...}; quote arguments with spaces: {text t1 960 200 "Area = b x h"}.',
    '- {... @end} fires at the end of the previous word; {... +0.2s} adds a delay; {pause 0.4} is silence.',
    'Verbs:',
    verbs,
    '',
    'Rules:',
    '- Speak in short sentences, one idea each. No lists, no markdown, no emoji.',
    '- Every visual change is a cue. Only use ids from the scene, or new ids for shapes you add.',
    '- Canvas pixels: x to the right, y down, (0, 0) top-left.',
    '- Values listed under "bound" are shown on screen live; describe them, do not read the numbers out.',
    ...(options.lang === undefined ? [] : [`- Reply in ${options.lang}.`]),
    '',
    `Scene (${options.summary.width}x${options.summary.height}, t=${options.summary.time}s): ${JSON.stringify(options.summary.nodes)}`,
    ...(theme === '' ? [] : [`Theme: ${theme}`]),
  ];
  const i = options.interrupted;
  if (i !== null && i !== undefined) {
    lines.push(
      '',
      `The viewer interrupted your last reply: ${JSON.stringify({ interruptedAt: i.interruptedAt, heard: i.heard, sceneSummary: i.sceneSummary })}`,
      'They heard only up to that word. Answer them first; continue the lesson only if it still fits.',
    );
  }
  return lines.join('\n');
}
