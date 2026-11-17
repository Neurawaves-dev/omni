/**
 * The scenes the studio canvas can open: the JSON example scenes, which the build copies to /scenes/json/ as static
 * files, and the theme gallery scene, which is built in code (its chunk loads when it is picked). Light enough for
 * the main bundle: the choice store and the menus read it.
 */
export type SceneSource = { kind: 'json'; url: string } | { kind: 'gallery' };

export type SceneEntry = {
  id: string;
  title: string;
  blurb: string;
  source: SceneSource;
  /** The theme the scene opens in, or null to open as its file is written. */
  theme: string | null;
};

export const SCENES: readonly SceneEntry[] = [
  {
    id: 'gallery',
    title: 'Theme gallery',
    blurb: 'A label, a title, a formula, two shapes and a caption. Every look comes from the theme.',
    source: { kind: 'gallery' },
    theme: 'clay',
  },
  {
    id: 'anchors',
    title: 'Anchored timing',
    blurb: 'Four named anchors, and visuals that start on them. Markers show on the timeline.',
    source: { kind: 'json', url: '/scenes/json/anchors.json' },
    theme: null,
  },
  {
    id: 'shapes',
    title: 'Shapes and springs',
    blurb: 'Gradients, dashes, springs and a field of staggered dots.',
    source: { kind: 'json', url: '/scenes/json/shapes.json' },
    theme: null,
  },
  {
    id: 'layout',
    title: 'Layout by relation',
    blurb: 'A title, a paragraph and a chart card placed by relations, kept inside the safe zone.',
    source: { kind: 'json', url: '/scenes/json/layout.json' },
    theme: null,
  },
  {
    id: 'layout-vertical',
    title: 'Layout, vertical',
    blurb: 'The same layout scene at 9:16, re-flowed for a phone screen.',
    source: { kind: 'json', url: '/scenes/json/layout-vertical.json' },
    theme: null,
  },
];

export const sceneById = (id: string): SceneEntry => SCENES.find((s) => s.id === id) ?? (SCENES[0] as SceneEntry);
