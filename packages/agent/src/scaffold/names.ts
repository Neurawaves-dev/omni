/** The kinds `omni new` knows, where each one goes, and the types the templates share. */
export const KINDS = ['node', 'effect', 'transition', 'check', 'theme', 'sound', 'pack'] as const;
export type Kind = (typeof KINDS)[number];

/** Accepted spellings of each kind. */
export const KIND_ALIASES: Record<string, Kind> = {
  'node-type': 'node',
  nodetype: 'node',
  'sound-preset': 'sound',
  preset: 'sound',
};

/** The registry folder of each kind: where `omni new` puts the module and its barrel `index.ts`. */
export const REGISTRY_DIRS: Record<Kind, string> = {
  node: 'nodes',
  effect: 'effects',
  transition: 'transitions',
  check: 'checks',
  theme: 'themes',
  sound: 'sounds',
  pack: 'packs',
};

/** What each kind makes, in a phrase, for help and READMEs. */
export const KIND_SUMMARY: Record<Kind, string> = {
  node: 'a node type (registered in the node-type registry)',
  effect: 'a shader effect (fx.<name> and adjust.<name> nodes)',
  transition: 'a named transition between two scenes',
  check: 'a quality check: a function from a composition to issues',
  theme: 'a theme registered under its id, AA-checked',
  sound: 'a sound preset: a synth recipe',
  pack: 'a pack: a package that registers node types',
};

export type Names = {
  /** `my-card`. */
  name: string;
  /** `myCard`. */
  camel: string;
  /** `My Card`. */
  title: string;
  /** `MyCard`. */
  pascal: string;
};

export type ScaffoldFiles = Record<string, string>;

export const generated = (kind: string): string => `Scaffolded by \`omni new ${kind}\`.`;

export function testHeader(imports: string): string {
  return `${imports}\nimport { describe, expect, it } from 'vitest';\n`;
}
