/**
 * The cue-script printer. Printing is canonical and lossless: parsing the
 * printed text gives the same AST (P15). Narration text comes back as
 * written; inside cues, items are separated by one space, modifiers follow
 * the arguments in a fixed order (`@end`, offset, `~`), offsets and pauses
 * are in seconds, and only the escapes that are needed are written.
 * Nodes that no script could produce (an argument with a line break, a verb
 * that is not a name) are refused with the parser's error codes.
 */
import { didYouMean } from '@omni/core';
import { speechError } from '../errors.ts';
import {
  type CueNode,
  type MarkNode,
  NAME_RE,
  RESERVED_VERBS,
  type Script,
  type ScriptNode,
  SPEAKER_RE,
  TURN_AT,
  VERB_RE,
} from './ast.ts';
import { MAX_OFFSET, MAX_PAUSE, MIN_SECONDS } from './parse.ts';
import { isBreak } from './position.ts';

const BARE_UNSAFE = /[\s{}[\]"\\]/u;
const SIGNED_NUMBER = /^[+-](?:\d|\.\d)/;
const HAS_BREAK = /[\n\r\u2028\u2029]/;
const DIRECTION_UNSAFE = /[[\]{}\\\n\r\u2028\u2029]/;

function bad(code: Parameters<typeof speechError>[0], message: string, index: number): never {
  throw speechError(code, message, { path: `body[${index}]` });
}

/** An argument as a bare token when that reads back the same, else quoted. */
export function printArg(arg: string): string {
  if (arg !== '' && !BARE_UNSAFE.test(arg) && !arg.startsWith('@') && arg !== '~' && !SIGNED_NUMBER.test(arg)) {
    return arg;
  }
  return `"${arg.replace(/[\\"]/g, '\\$&')}"`;
}

function printOffset(offset: number): string {
  return `${offset < 0 ? '-' : '+'}${String(Math.abs(offset))}s`;
}

function modifiers(node: CueNode | MarkNode, index: number): string {
  let out = '';
  if (node.edge === 'end') out += ' @end';
  else if (node.edge !== 'start') bad('OMNI_SPEECH_BAD_MODIFIER', `edge must be "start" or "end".`, index);
  if (typeof node.offset !== 'number' || !Number.isFinite(node.offset)) {
    bad('OMNI_SPEECH_BAD_MODIFIER', 'offset must be a finite number of seconds.', index);
  }
  if (node.offset !== 0) {
    const magnitude = Math.abs(node.offset);
    if (magnitude < MIN_SECONDS || magnitude > MAX_OFFSET) {
      bad('OMNI_SPEECH_BAD_MODIFIER', `An offset must be 0 or between ${MIN_SECONDS} s and ${MAX_OFFSET} s.`, index);
    }
    out += ` ${printOffset(node.offset)}`;
  }
  if (node.span === true) out += ' ~';
  else if (node.span !== false) bad('OMNI_SPEECH_BAD_MODIFIER', 'span must be true or false.', index);
  return out;
}

/** Escape narration text. `lineStart` says whether the text starts a line; the result says whether it ends on one. */
function printText(value: string, atLineStart: boolean): { text: string; lineStart: boolean } {
  let out = '';
  let lineStart = atLineStart;
  for (let k = 0; k < value.length; k++) {
    const c = value[k] as string;
    if (c === '\\' || c === '{' || c === '}' || c === '[' || c === ']') {
      out += `\\${c}`;
      lineStart = false;
      continue;
    }
    if (c === '@' && lineStart) {
      TURN_AT.lastIndex = k;
      if (TURN_AT.test(value)) {
        out += '\\@';
        lineStart = false;
        continue;
      }
    }
    out += c;
    if (isBreak(c)) lineStart = true;
    else if (c !== ' ' && c !== '\t') lineStart = false;
  }
  return { text: out, lineStart };
}

function printNode(node: ScriptNode, index: number): string {
  switch (node.type) {
    case 'cue': {
      if (typeof node.verb !== 'string' || !VERB_RE.test(node.verb)) {
        bad('OMNI_SPEECH_BAD_CUE', `${JSON.stringify(node.verb)} is not a cue verb.`, index);
      }
      if ((RESERVED_VERBS as readonly string[]).includes(node.verb)) {
        bad('OMNI_SPEECH_BAD_CUE', `"${node.verb}" has its own node type; use a ${node.verb} node.`, index);
      }
      if (!Array.isArray(node.args)) bad('OMNI_SPEECH_BAD_CUE', 'args must be a list of strings.', index);
      const args = node.args.map((arg) => {
        if (typeof arg !== 'string' || HAS_BREAK.test(arg)) {
          bad('OMNI_SPEECH_BAD_CUE', 'A cue argument must be a string without line breaks.', index);
        }
        return ` ${printArg(arg)}`;
      });
      return `{${node.verb}${args.join('')}${modifiers(node, index)}}`;
    }
    case 'mark':
      if (typeof node.name !== 'string' || !NAME_RE.test(node.name)) {
        bad('OMNI_SPEECH_BAD_MARK', `${JSON.stringify(node.name)} is not a marker name.`, index);
      }
      return `{mark ${node.name}${modifiers(node, index)}}`;
    case 'pause':
      if (
        typeof node.seconds !== 'number' ||
        !Number.isFinite(node.seconds) ||
        node.seconds < MIN_SECONDS ||
        node.seconds > MAX_PAUSE
      ) {
        bad('OMNI_SPEECH_BAD_PAUSE', `A pause lasts from ${MIN_SECONDS} s to ${MAX_PAUSE} s.`, index);
      }
      return `{pause ${String(node.seconds)}}`;
    case 'direction':
      if (
        typeof node.value !== 'string' ||
        node.value.trim() !== node.value ||
        node.value === '' ||
        DIRECTION_UNSAFE.test(node.value)
      ) {
        bad(
          'OMNI_SPEECH_BAD_DIRECTION',
          'A direction is trimmed, non-empty text without brackets, braces, backslashes or line breaks.',
          index,
        );
      }
      return `[${node.value}]`;
    case 'turn':
      if (typeof node.speaker !== 'string' || !SPEAKER_RE.test(node.speaker)) {
        bad('OMNI_SPEECH_BAD_OPTIONS', `${JSON.stringify(node.speaker)} is not a speaker name.`, index);
      }
      return `@${node.speaker}:`;
    default: {
      const type = (node as { type?: unknown }).type;
      return bad(
        'OMNI_SPEECH_BAD_CUE',
        `Unknown script node type ${JSON.stringify(type)}.${typeof type === 'string' ? didYouMean(type, ['text', 'cue', 'pause', 'mark', 'direction', 'turn']) : ''}`,
        index,
      );
    }
  }
}

/** Print a script as canonical cue-script text. */
export function printScript(script: Script): string {
  let out = '';
  let lineStart = true;
  script.body.forEach((node, index) => {
    if (node.type === 'text') {
      if (typeof node.value !== 'string') bad('OMNI_SPEECH_BAD_CUE', 'A text node needs a string value.', index);
      const printed = printText(node.value, lineStart);
      out += printed.text;
      lineStart = printed.lineStart;
      return;
    }
    if (node.type === 'turn' && !lineStart) out += '\n';
    out += printNode(node, index);
    lineStart = false;
  });
  return out;
}
