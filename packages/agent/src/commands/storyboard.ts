/** `omni storyboard`: a brief becomes scenes through structured model output. */
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { checkBrief } from '../brief/check.ts';
import type { Brief } from '../brief/types.ts';
import { COST_FLAGS, previewCost } from '../cost/gate.ts';
import { estimateStoryboard } from '../cost/steps.ts';
import { agentError } from '../errors.ts';
import { shown, writeFileDeep } from '../frames.ts';
import { defineCommand } from '../framework/types.ts';
import { chooseModel, MODEL_FLAGS } from '../model.ts';
import { generateStoryboard } from '../storyboard/generate.ts';
import type { Storyboard } from '../storyboard/types.ts';
import { readBriefFile } from './brief.ts';

const secs = (n: number): string => `${Number.isInteger(n) ? n : n.toFixed(1)} s`;

function storyboardText(file: string, s: Storyboard, usage: string): string {
  const total = s.scenes.reduce((a, scene) => a + scene.duration, 0);
  const width = Math.max(...s.scenes.map((scene) => scene.id.length));
  const lines = [`Wrote ${file}: ${s.scenes.length} scenes, ${secs(total)}`];
  for (const scene of s.scenes) {
    lines.push(`  ${scene.id.padEnd(width)}  ${secs(scene.duration).padStart(6)}  ${scene.intent}`);
  }
  if (s.themeProposals !== undefined) {
    lines.push(
      'The brief names no theme. Pick one, then set "theme" in the storyboard and artDirection.theme in the brief:',
    );
    for (const p of s.themeProposals) lines.push(`  ${p.id}: ${p.reason}`);
  } else if (s.theme !== undefined) lines.push(`theme: ${s.theme}`);
  for (const note of s.notes ?? []) lines.push(`note: ${note}`);
  lines.push(usage);
  return `${lines.join('\n')}\n`;
}

export const storyboardCommand = defineCommand({
  name: 'storyboard',
  summary: 'Turn a brief into a storyboard of scenes (intent, duration, anchors, assets) with a model.',
  usage: 'omni storyboard <brief.json> [-o storyboard.json] --provider <name> [--model id] [--json]',
  details:
    'Reads the brief, asks the model for scenes through structured output (one repair request when the answer does not match), and writes storyboard.json. Title, format and theme are copied from the brief. When the brief names no theme, the storyboard has three built-in themes with one-line reasons. A brief with a missing or invalid layer is refused: run `omni brief check` first. Calls a model, which costs money unless the provider is fake. The estimate (tokens and USD from the @omni/llm price table) is printed first; above --max-usd (default 0.50) the command stops unless you pass --yes.',
  args: [{ name: 'brief.json', description: 'A brief written by `omni brief init`.' }],
  flags: {
    output: {
      type: 'string',
      short: 'o',
      value: 'file',
      default: 'storyboard.json',
      description: 'The storyboard file to write.',
    },
    force: { type: 'boolean', description: 'Overwrite an existing storyboard.' },
    ...MODEL_FLAGS,
    ...COST_FLAGS,
  },
  examples: [
    'omni storyboard brief.json -o storyboard.json --provider cloudflare',
    'omni storyboard brief.json --provider fake --script replies.json',
  ],
  run: async ({ args, flags, io, json, print }) => {
    const file = args[0] as string;
    const output = resolve(io.cwd, flags.output);
    if (existsSync(output) && !flags.force) {
      throw agentError('OMNI_AGENT_EXISTS', `${flags.output} already exists, and it may hold your edits.`);
    }
    const { value } = readBriefFile(file, io.cwd);
    const report = checkBrief(value);
    const blocking = report.findings.filter((f) => f.status !== 'thin');
    if (blocking.length > 0) {
      throw agentError(
        'OMNI_AGENT_BAD_BRIEF',
        `The brief has ${blocking.length} missing or invalid ${blocking.length === 1 ? 'field' : 'fields'}: ${blocking
          .slice(0, 4)
          .map((f) => f.path)
          .join(', ')}${blocking.length > 4 ? ', ...' : ''}. Run \`omni brief check ${file}\`.`,
        { details: { findings: blocking } },
      );
    }
    for (const f of report.findings) io.stderr(`warning: brief ${f.path} is thin. ${f.fix}\n`);
    const brief = value as Brief;
    const chosen = chooseModel(
      {
        provider: flags.provider,
        model: flags.model,
        effort: flags.effort,
        baseUrl: flags['base-url'],
        script: flags.script,
      },
      io.cwd,
    );
    const estimate = previewCost(io, json, estimateStoryboard(brief, chosen), flags);
    const { storyboard, asked } = await generateStoryboard(brief, {
      provider: chosen.provider,
      model: chosen.model,
      ...(chosen.effort === undefined ? {} : { effort: chosen.effort }),
      briefFile: file,
    });
    await writeFileDeep(output, `${JSON.stringify(storyboard, null, 2)}\n`);
    const usage = `usage: ${asked.usage.inputTokens} input and ${asked.usage.outputTokens} output tokens, ${
      asked.cost.known ? `USD ${asked.cost.usd.toFixed(4)}` : 'cost unknown'
    } (${asked.provider}, ${asked.model}${asked.attempts === 2 ? ', one repair request' : ''})`;
    print(
      {
        output: shown(io.cwd, output),
        storyboard,
        estimate,
        attempts: asked.attempts,
        usage: asked.usage,
        cost: asked.cost,
        provider: asked.provider,
        model: asked.model,
      },
      storyboardText(shown(io.cwd, output), storyboard, usage),
    );
    return 0;
  },
});
