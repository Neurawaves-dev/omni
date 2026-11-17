/** The ten built-in themes, in the order the requirements list them. */
import type { Theme } from '../types.ts';
import { blueprint } from './blueprint.ts';
import { chalk } from './chalk.ts';
import { clay } from './clay.ts';
import { newsroom } from './newsroom.ts';
import { noir } from './noir.ts';
import { paper } from './paper.ts';
import { playful } from './playful.ts';
import { scientific } from './scientific.ts';
import { swiss } from './swiss.ts';
import { terminal } from './terminal.ts';

export { blueprint, chalk, clay, newsroom, noir, paper, playful, scientific, swiss, terminal };

export const BUILTIN_THEMES: readonly Theme[] = [
  terminal,
  clay,
  swiss,
  blueprint,
  chalk,
  noir,
  newsroom,
  playful,
  scientific,
  paper,
];

export const BUILTIN_THEME_IDS = BUILTIN_THEMES.map((t) => t.id);
