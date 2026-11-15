import type { TextFilter } from '../../src/index.ts';

/**
 * A cue-stripping filter: removes `{...}` tokens and holds an unfinished one
 * until it closes, so a token split across chunks is removed too. An unclosed
 * `{` at the end of the stream is literal text and comes out at `flush`.
 */
export function cueStripper(removed: string[] = []): TextFilter {
  let held = '';
  return {
    push(chunk) {
      const text = held + chunk;
      held = '';
      let out = '';
      let i = 0;
      while (i < text.length) {
        const open = text.indexOf('{', i);
        if (open < 0) {
          out += text.slice(i);
          break;
        }
        out += text.slice(i, open);
        const close = text.indexOf('}', open);
        if (close < 0) {
          held = text.slice(open);
          break;
        }
        removed.push(text.slice(open, close + 1));
        i = close + 1;
      }
      return out;
    },
    flush() {
      const rest = held;
      held = '';
      return rest;
    },
  };
}
