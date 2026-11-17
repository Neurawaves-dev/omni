/** The files `omni new` writes for each kind: `index.ts`, `README.md`, `index.test.ts` (and `package.json` for a pack). */
import { checkFiles } from './check.ts';
import { effectFiles } from './effect.ts';
import type { Kind, Names, ScaffoldFiles } from './names.ts';
import { nodeFiles } from './node.ts';
import { packFiles } from './pack.ts';
import { soundFiles } from './sound.ts';
import { themeFiles } from './theme.ts';
import { transitionFiles } from './transition.ts';

const MAKERS: Record<Kind, (names: Names) => ScaffoldFiles> = {
  node: nodeFiles,
  effect: effectFiles,
  transition: transitionFiles,
  check: checkFiles,
  theme: themeFiles,
  sound: soundFiles,
  pack: packFiles,
};

/** The files of a module of `kind`, by file name. */
export function scaffoldFiles(kind: Kind, names: Names): ScaffoldFiles {
  return MAKERS[kind](names);
}
