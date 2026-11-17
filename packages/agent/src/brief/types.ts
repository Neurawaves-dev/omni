/**
 * The brief: nine layers that tell an agent what to make and how to check it
 * (R17.5, design section 17). The layers come from the motion research notes:
 * role, objective, format, story, art direction, motion language, banned
 * clichés, technical constraints and a QA loop. `schema/brief.schema.json` is
 * generated from these types (`pnpm -F @omni/agent gen:schema`); a test fails
 * when it is stale.
 */

/** The video shapes Omni has safe-zone presets for. */
export type BriefAspect = '16:9' | '9:16' | '1:1' | '4:5';

/** Layer 3: what file comes out. */
export type BriefFormat = {
  /** The frame shape. */
  aspect: BriefAspect;
  /** Length of the finished piece in seconds, 3 to 600. */
  durationSeconds: number;
  /** Frames per second. Default 30. */
  fps?: number;
  /** Where it will be published, for example "LinkedIn feed" or "YouTube Shorts". */
  platform?: string;
  /** An output preset id from `omni presets`, for example "9:16-1080p30". */
  preset?: string;
  /** The sound: a narration, music, both, or none. */
  sound?: 'narration' | 'music' | 'both' | 'none';
  /** BCP-47 language of text and narration. Default "en". */
  language?: string;
};

/** Layer 4: what happens, in order. */
export type BriefStory = {
  /** Who watches and what they already know. */
  audience: string;
  /** The shape of the piece, for example "hook, problem, solution, proof, call to action". */
  structure: string;
  /** The beats in order, one plain sentence each. At least three. */
  beats: string[];
  /** The narration text, or the path of its cue script. Leave out for a silent piece. */
  narration?: string;
  /** What the viewer should do at the end. */
  callToAction?: string;
};

/** Layer 5: how it looks. */
export type BriefArtDirection = {
  /** The feeling and look in a sentence or two. */
  mood: string;
  /** A theme id from `omni theme list`. Leave out and `omni storyboard` proposes three. */
  theme?: string;
  /** Colors in words or hex values. */
  palette?: string;
  /** Type direction: families, weight, scale. */
  typography?: string;
  /** Reference films, sites or images, as links or file paths. */
  references?: string[];
};

/** Layer 6: how it moves. */
export type BriefMotionLanguage = {
  /** The rhythm rules, for example "something changes every 1 to 2 seconds, no dead time over half a second". */
  rhythm: string;
  /** The easing family and when springs are allowed. */
  easing?: string;
  /** What the camera may do. */
  camera?: string;
  /** How scenes join. */
  transitions?: string;
  /** Tempo, when key events land on a beat. */
  bpm?: number;
};

/** Layer 8: what the scenes must respect. */
export type BriefTechnical = {
  /** Hard limits: sizes, safe zones, fonts, licenses, anything a check can test. At least two. */
  constraints: string[];
  /** Packs the scenes may use, for example "code" or "diagram". */
  packs?: string[];
  /** Burn captions into the video. */
  captions?: boolean;
  /** Notes on contrast, motion sensitivity or reading speed. */
  accessibility?: string;
};

/** Layer 9: the loop that makes the work good. The highest-value layer in the research. */
export type BriefQaLoop = {
  /** The steps in order, for example "storyboard, a still per scene, inspect, check, revise, render". At least three. */
  steps: string[];
  /** What to look at in every still: hierarchy, spacing, clipping, color, type. At least three. */
  checks: string[];
  /** Revision rounds before asking a person. Default 3. */
  maxRounds?: number;
};

/** A brief as written in `brief.json`. */
export type Brief = {
  /** The schema, for editors. */
  $schema?: string;
  /** A short name for the piece. */
  title: string;
  /** Layer 1: who the agent is and what it answers for. */
  role: string;
  /** Layer 2: what the piece must achieve, for whom. */
  objective: string;
  format: BriefFormat;
  story: BriefStory;
  artDirection: BriefArtDirection;
  motionLanguage: BriefMotionLanguage;
  /** Layer 7: looks and moves to avoid, each named so a check can find it. At least three. */
  bannedCliches: string[];
  technical: BriefTechnical;
  qaLoop: BriefQaLoop;
};

/** The nine layers, in the order the brief lists them. */
export const BRIEF_LAYERS = [
  'role',
  'objective',
  'format',
  'story',
  'artDirection',
  'motionLanguage',
  'bannedCliches',
  'technical',
  'qaLoop',
] as const;

export type BriefLayer = (typeof BRIEF_LAYERS)[number];
