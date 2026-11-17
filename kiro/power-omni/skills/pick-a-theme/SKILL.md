---
name: pick-a-theme
description: Choose a built-in Omni theme, or generate one from a brief or a reference image, and check it. Use when asked for a look, style, palette, brand colors or typography for an Omni scene.
---

# Pick or generate a theme

A theme holds the color roles, type, shape, texture, motion and caption style a scene draws with. Scenes ask for tokens (`token('color.accent')`), so switching theme restyles everything.

## Pick a built-in
1. `omni theme list` shows the ids: terminal, clay, swiss, blueprint, chalk, noir, newsroom, playful, scientific, paper.
2. `omni theme show <id>` prints the tokens of one. Choose by the mood of the brief, not by taste alone.
3. Set `theme: { id: 'clay' }` in the composition, then `omni check scene.ts` (contrast and glyphs) and `omni stills scene.ts --at 1` to look.

When a brief names no theme, `omni storyboard` proposes three. Show the person all three stills before you pick.

## Generate one
- From words: `omni theme new --brief "warm, hand-made look for a pottery class" --provider <name>`.
- From an image: `omni theme new --image moodboard.png --note "for a sailing channel" --provider <name>`.
- It writes a module under `themes/`, repaired to WCAG AA contrast, with a test. Import the folder's index in the scene so the theme is registered.
- A model call costs money. `omni theme new` prints an estimate and stops above USD 0.50 unless `--yes`; ask the person first. `--provider fake --script replies.json` runs offline.

## Check any theme
`omni theme check <id | file.json | folder | module>`: schema and AA contrast. Fix every failure before using it.

## Rules
- Fonts are limited to the bundled OFL families. A theme that needs another font is refused.
- Do not hard-code hex colors in scene nodes; a theme switch would miss them.
- `omni new theme <name>` scaffolds a theme by hand, starting from a built-in, with a passing test.

Details: `omni docs themes`, `omni docs pipeline`.
