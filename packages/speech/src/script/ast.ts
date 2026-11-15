/**
 * The cue-script AST (design section 14). A script is a flat list of nodes in
 * reading order: narration text, cues, pauses, markers, voice directions and
 * speaker turns. `loc` holds UTF-16 offsets into the parsed source; ASTs built
 * by hand have none, and `stripLocs` removes them before comparing.
 */

/** Source range of a node: UTF-16 offsets, end exclusive. */
export type Loc = { start: number; end: number };

/** Narration, with escapes already decoded. Two text nodes never sit next to each other. */
export type TextNode = { type: 'text'; value: string; loc?: Loc };

/** Which word edge a cue or marker fires on: the start of the next word, or (`@end`) the end of the previous one. */
export type CueEdge = 'start' | 'end';

/** `{verb target args... @end +0.2s ~}`. */
export type CueNode = {
  type: 'cue';
  verb: string;
  /** Positional arguments; the first is the target. */
  args: string[];
  edge: CueEdge;
  /** Seconds added to the edge time; 0 for none. */
  offset: number;
  /** `~`: the cue lasts until the next cue or marker. */
  span: boolean;
  loc?: Loc;
};

/** `{pause 0.4}`: silence between the words around it. */
export type PauseNode = { type: 'pause'; seconds: number; loc?: Loc };

/** `{mark name}`: a marker anchor, resolved like a cue. */
export type MarkNode = { type: 'mark'; name: string; edge: CueEdge; offset: number; span: boolean; loc?: Loc };

/** `[whispers]`: passed to providers that support directions, stripped for the others. */
export type DirectionNode = { type: 'direction'; value: string; loc?: Loc };

/** `@host:` at the start of a line: the following narration is spoken by `speaker`. */
export type TurnNode = { type: 'turn'; speaker: string; loc?: Loc };

export type ScriptNode = TextNode | CueNode | PauseNode | MarkNode | DirectionNode | TurnNode;

export type Script = { type: 'script'; body: ScriptNode[] };

/** Cue verbs with their own node types. */
export const RESERVED_VERBS = ['pause', 'mark'] as const;

/** A cue verb: starts with a letter or `_`, then letters, digits, `_`, `.`, `:` or `-`. */
export const VERB_RE = /^[\p{L}_][\p{L}\p{N}\p{M}_.:-]*$/u;

/** A marker name. */
export const NAME_RE = /^[\p{L}\p{N}_][\p{L}\p{N}\p{M}_.:-]*$/u;

/** A speaker name in a turn (no `:`, which ends the turn). */
export const SPEAKER_RE = /^[\p{L}\p{N}_][\p{L}\p{N}\p{M}_.-]*$/u;

/** Matches a turn `@name:` at the current position (sticky). */
export const TURN_AT = /@([\p{L}\p{N}_][\p{L}\p{N}\p{M}_.-]*):/uy;

/** Characters a text node escapes with a backslash. */
export const TEXT_ESCAPES = new Set(['{', '}', '[', ']', '\\', '@']);

/** A copy of the script (or node list) without `loc` fields. */
export function stripLocs(script: Script): Script {
  return {
    type: 'script',
    body: script.body.map((node) => {
      const { loc: _loc, ...rest } = node;
      return rest as ScriptNode;
    }),
  };
}

/** The cue and marker nodes of a script, in order. */
export function timedNodes(script: Script): (CueNode | MarkNode)[] {
  return script.body.filter((n): n is CueNode | MarkNode => n.type === 'cue' || n.type === 'mark');
}

/** A text node. */
export const textNode = (value: string): TextNode => ({ type: 'text', value });

/** A cue node with default modifiers. */
export function cueNode(
  verb: string,
  args: string[] = [],
  modifiers: { edge?: CueEdge; offset?: number; span?: boolean } = {},
): CueNode {
  return {
    type: 'cue',
    verb,
    args,
    edge: modifiers.edge ?? 'start',
    offset: modifiers.offset ?? 0,
    span: modifiers.span ?? false,
  };
}
