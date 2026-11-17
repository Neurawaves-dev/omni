/**
 * The omni CLI: the command table and `main`. Each command lives in its own
 * file and is defined with the command framework (framework/); `omni help`
 * lists them and `omni <command> --help` shows one command's options.
 */
import { createCli } from './framework/run.ts';
import type { Command } from './framework/types.ts';
import { presetsCommand, renderCommand } from './render-command.ts';
import { sceneCheckCommand } from './scene-commands.ts';
import { captionsCommand, voiceCommand } from './speech-commands.ts';

export type { Io } from './framework/types.ts';

const INTRO = 'omni: programmatic motion, video and audio for coding agents (a Neurawaves product).';

/** Every command, in the order `omni help` lists them. */
export const COMMANDS: readonly Command[] = [
  renderCommand,
  sceneCheckCommand,
  voiceCommand,
  captionsCommand,
  presetsCommand,
];

const cli = createCli(COMMANDS, INTRO);

/** The text of `omni help`. */
export const USAGE = cli.usage;

/** Run the CLI. Returns the exit code: 0 on success, 1 when the work failed, 2 on a usage error. */
export const main = cli.main;

export { type AudioReport, parseRenderArgs, type RenderArgs, summary } from './render-command.ts';
