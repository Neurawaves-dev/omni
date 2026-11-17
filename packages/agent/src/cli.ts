/**
 * The omni CLI: the command table and `main`. Each command lives in its own
 * file and is defined with the command framework (framework/); `omni help`
 * lists them and `omni <command> --help` shows one command's options.
 */
import { briefCheckCommand, briefInitCommand } from './commands/brief.ts';
import { cacheClearCommand, cacheInfoCommand } from './commands/cache.ts';
import { checkCommand } from './commands/check.ts';
import { docsCommand } from './commands/docs.ts';
import { doctorCommand } from './commands/doctor.ts';
import { initCommand } from './commands/init.ts';
import { inspectCommand, whyCommand } from './commands/inspect.ts';
import { mcpCommand } from './commands/mcp.ts';
import { newCommand } from './commands/new.ts';
import { scenePrintCommand } from './commands/scene-print.ts';
import { sheetCommand } from './commands/sheet.ts';
import { stillsCommand } from './commands/stills.ts';
import { storyboardCommand } from './commands/storyboard.ts';
import { themeCheckCommand, themeListCommand, themeShowCommand } from './commands/theme.ts';
import { themeNewCommand } from './commands/theme-new.ts';
import { createCli } from './framework/run.ts';
import type { Command } from './framework/types.ts';
import { presetsCommand, renderCommand } from './render-command.ts';
import { sceneCheckCommand } from './scene-commands.ts';
import { captionsCommand, voiceCommand } from './speech-commands.ts';

export type { Io } from './framework/types.ts';

const INTRO = 'omni: programmatic motion, video and audio for coding agents (a Neurawaves product).';

/** Every command, in the order `omni help` lists them. */
export const COMMANDS: readonly Command[] = [
  initCommand,
  docsCommand,
  briefInitCommand,
  briefCheckCommand,
  storyboardCommand,
  checkCommand,
  stillsCommand,
  sheetCommand,
  inspectCommand,
  whyCommand,
  renderCommand,
  sceneCheckCommand,
  scenePrintCommand,
  newCommand,
  cacheInfoCommand,
  cacheClearCommand,
  mcpCommand((argv, io) => cli.main(argv, io)),
  themeListCommand,
  themeShowCommand,
  themeCheckCommand,
  themeNewCommand,
  voiceCommand,
  captionsCommand,
  presetsCommand,
  doctorCommand,
];

const cli = createCli(COMMANDS, INTRO);

/** The text of `omni help`. */
export const USAGE = cli.usage;

/** Run the CLI. Returns the exit code: 0 on success, 1 when the work failed, 2 on a usage error. */
export const main = cli.main;

export { type AudioReport, parseRenderArgs, type RenderArgs, summary } from './render-command.ts';
