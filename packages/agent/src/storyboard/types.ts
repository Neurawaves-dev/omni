/**
 * The storyboard (design section 17): the brief's story as scenes, each with
 * its intent, duration, anchors and assets. `omni storyboard` writes it,
 * `omni stills --storyboard` reads it, and the scene modules an agent writes
 * for it are named in `scene`. `schema/storyboard.schema.json` is generated
 * from these types (`pnpm -F @omni/agent gen:schema`).
 */

/** What a visual in a scene pins to, so nothing is timed by hand-computed seconds. */
export type StoryboardAnchor = {
  /** `word`: a spoken word; `cue`: a cue-script cue; `beat`: a beat of the music; `marker`: a named marker; `time`: seconds into the scene. */
  kind: 'word' | 'cue' | 'beat' | 'marker' | 'time';
  /** The word or cue text, the beat number, the marker name, or the seconds. */
  ref: string;
  /** What lands on it, for example "the title wipes in". */
  effect: string;
};

/** Something a scene needs that is not drawn from shapes and text alone. */
export type StoryboardAsset = {
  kind: 'image' | 'video' | 'audio' | 'font' | 'data' | 'icon';
  /** What it is, for example "product screenshot". */
  name: string;
  /** A file path or link, when it exists already. */
  source?: string;
};

export type StoryboardScene = {
  /** Lower case with hyphens; unique in the storyboard. */
  id: string;
  /** What this scene makes the viewer understand or feel, in one sentence. */
  intent: string;
  /** Length in seconds, 0.5 to 120. */
  duration: number;
  /** What is said during the scene. */
  narration?: string;
  /** What visuals pin to, in time order. At least one. */
  anchors: StoryboardAnchor[];
  assets: StoryboardAsset[];
  /** The scene module that draws it, relative to the storyboard file. `omni stills --storyboard` draws a key frame of every scene that names one. */
  scene?: string;
  /** The time in seconds, inside the scene module, of its key frame. Default: half the scene's duration. */
  keyAt?: number;
};

/** One of three built-in themes proposed when the brief names none. */
export type ThemeProposal = {
  /** A built-in theme id (`omni theme list`). */
  id: string;
  /** One line: why this look fits the brief. */
  reason: string;
};

/** A storyboard as written in `storyboard.json`. */
export type Storyboard = {
  /** The schema, for editors. */
  $schema?: string;
  version: 1;
  title: string;
  /** The brief file this was made from. */
  brief: string;
  format: { aspect: '16:9' | '9:16' | '1:1' | '4:5'; durationSeconds: number; fps?: number };
  /** The theme the brief names. */
  theme?: string;
  /** Three proposals when the brief names no theme. Pick one and set `theme`. */
  themeProposals?: ThemeProposal[];
  scenes: StoryboardScene[];
  /** What the generator noticed, for example a total duration that misses the brief's. */
  notes?: string[];
};
