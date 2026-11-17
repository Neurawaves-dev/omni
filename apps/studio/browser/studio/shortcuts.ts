/**
 * Keyboard shortcuts of the studio canvas. One table drives both the handler and the list the page shows, so they
 * cannot drift apart. Shortcuts apply when focus is on the page, the canvas or the timeline; a control that uses a key
 * itself (a field, a select, a button, the node tree) keeps it.
 */
import type { StudioSession } from './session.ts';

export type Shortcut = {
  keys: string[];
  label: string;
  /** Whether the key press (with its modifiers) is this shortcut. */
  match(event: KeyboardEvent): boolean;
  run(session: StudioSession, event: KeyboardEvent): void;
};

const plain = (e: KeyboardEvent) => !e.ctrlKey && !e.metaKey && !e.altKey;
const backwards = (e: KeyboardEvent) => e.key === 'ArrowLeft' || e.key === ',' || e.key === '[';

export const SHORTCUTS: readonly Shortcut[] = [
  {
    keys: ['Space', 'K'],
    label: 'Play or pause',
    match: (e) => plain(e) && (e.key === ' ' || e.key.toLowerCase() === 'k'),
    run: (s) => s.toggle(),
  },
  {
    keys: ['←', '→'],
    label: 'Back or forward one frame',
    match: (e) => plain(e) && !e.shiftKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight'),
    run: (s, e) => s.step(backwards(e) ? -1 : 1),
  },
  {
    keys: [',', '.'],
    label: 'The same, as in video editors',
    match: (e) => plain(e) && (e.key === ',' || e.key === '.'),
    run: (s, e) => s.step(backwards(e) ? -1 : 1),
  },
  {
    keys: ['Shift ←', 'Shift →'],
    label: 'Back or forward one second',
    match: (e) => plain(e) && e.shiftKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight'),
    run: (s, e) => s.skip(backwards(e) ? -1 : 1),
  },
  {
    keys: ['Home', 'End'],
    label: 'First or last frame',
    match: (e) => plain(e) && (e.key === 'Home' || e.key === 'End'),
    run: (s, e) => s.seek(e.key === 'Home' ? 0 : (s.player?.duration ?? 0)),
  },
  {
    keys: ['[', ']'],
    label: 'Previous or next marker',
    match: (e) => plain(e) && (e.key === '[' || e.key === ']'),
    run: (s, e) => s.jumpMarker(backwards(e) ? -1 : 1),
  },
  {
    keys: ['L'],
    label: 'Loop on or off',
    match: (e) => plain(e) && e.key.toLowerCase() === 'l',
    run: (s) => s.setLoop(!s.store.get().loop),
  },
];

/** Fields take every key, and the node tree takes the keys that move around it. */
const TEXT_FIELD = 'input, select, textarea, [contenteditable="true"]';
const TREE_KEYS = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', ' ', 'Enter']);
/** A button or a link uses Space and Enter to act; letters stay out too, so a stray K on a menu button does not play. */
const PRESSABLE = 'button, a[href], summary';

/** Whether the control under focus uses this key itself. The timeline's slider is meant to share its keys. */
function uses(target: Element | null, key: string): boolean {
  if (target === null) return false;
  if (target.closest(TEXT_FIELD) !== null) return true;
  if (target.closest('[role="tree"]') !== null) return TREE_KEYS.has(key);
  if (target.closest(PRESSABLE) !== null) return key === ' ' || key === 'Enter' || /^[a-z]$/i.test(key);
  return false;
}

/**
 * Run the shortcut for a key press, if there is one and focus is not on a control that uses the key. Returns whether it
 * was handled, so the caller can stop the browser's own action (Space scrolling the page, arrows moving a box).
 */
export function handleKey(session: StudioSession, event: KeyboardEvent): boolean {
  if (session.player === null) return false;
  const target = typeof Element !== 'undefined' && event.target instanceof Element ? event.target : null;
  if (uses(target, event.key)) return false;
  const found = SHORTCUTS.find((s) => s.match(event));
  if (found === undefined) return false;
  found.run(session, event);
  return true;
}
