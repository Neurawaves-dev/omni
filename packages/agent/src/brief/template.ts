/**
 * The template `omni brief init` writes. The layers an author must write
 * (objective, story, art direction) are empty, so `omni brief check` lists
 * them; the layers with a good default (role, motion rhythm, banned clichés,
 * technical constraints, the QA loop) come filled, from the motion research
 * notes (docs/research/2026-11-14-motion-research.md).
 */
import type { Brief } from './types.ts';

export const BRIEF_SCHEMA_ID = 'https://omni.neurawaves.dev/schema/brief.schema.json';

/** Looks and moves that read as generated. The research lists these as the usual offenders. */
export const DEFAULT_CLICHES: readonly string[] = [
  'random particle bursts',
  'excessive glow',
  'lens flares',
  'gradients with no reason',
  'RGB split',
  'constant camera shake',
  'bouncy easing everywhere',
  'meaningless 3D rotation',
  'generic SaaS illustrations',
];

export function briefTemplate(title = 'Untitled piece'): Brief {
  return {
    $schema: BRIEF_SCHEMA_ID,
    title,
    role: 'A motion designer who writes Omni scenes as code, looks at a still of every scene before rendering, and fixes what the stills show.',
    objective: '',
    format: { aspect: '16:9', durationSeconds: 30, fps: 30, sound: 'narration', language: 'en' },
    story: { audience: '', structure: '', beats: [] },
    artDirection: { mood: '' },
    motionLanguage: {
      rhythm:
        'Something meaningful changes every 1 to 2 seconds, there is no dead time longer than half a second, and key events land on a beat or a spoken word.',
      easing: 'One easing family for the whole piece; springs only for things that physically settle.',
      camera: 'Still unless a move explains something.',
      transitions: 'Cut or crossfade by default; one transition style for the whole piece.',
    },
    bannedCliches: [...DEFAULT_CLICHES],
    technical: {
      constraints: [
        'Every text pair passes WCAG AA contrast.',
        'Titles and key shapes stay inside the safe zone of the format.',
        'Fonts come from the bundled OFL families; no third-party logos or trademarked names.',
        'Scenes are deterministic: no wall clock and no unseeded randomness.',
      ],
      captions: true,
    },
    qaLoop: {
      steps: [
        'Write the storyboard and check it against the story beats.',
        'Draw one still per scene with `omni stills --storyboard`.',
        'Look at each still and read `omni inspect` for the scenes that look wrong.',
        'Run `omni check` on every scene and fix what it lists.',
        'Revise, then render a short range before the whole piece.',
      ],
      checks: [
        'Visual hierarchy: one thing leads in every frame.',
        'Spacing and alignment on a shared grid.',
        'Nothing clipped or outside the safe zone.',
        'Color contrast and a limited palette.',
        'Type size readable at the target screen.',
      ],
      maxRounds: 3,
    },
  };
}

/** The template as the file's exact text: 2-space JSON and a trailing newline. */
export function briefTemplateText(title?: string): string {
  return `${JSON.stringify(briefTemplate(title), null, 2)}\n`;
}
