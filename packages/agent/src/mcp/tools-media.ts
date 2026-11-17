/** The MCP tools that write files: omni_render, omni_stills, omni_sheet and omni_voice. */
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, extname, join, relative } from 'node:path';
import type { RenderResult } from '@omni/render';
import { makeSheet } from '../commands/sheet.ts';
import { renderStills } from '../commands/stills.ts';
import { agentError } from '../errors.ts';
import { shown } from '../frames.ts';
import { summary } from '../render-command.ts';
import { requireScene } from '../scene-source.ts';
import { inProject } from './project.ts';
import { pngImages, runJson } from './results.ts';
import type { Tool } from './types.ts';

const sceneProperty = {
  type: 'string',
  minLength: 1,
  description: 'A scene file inside the project: a .ts module that default-exports a composition, or a .json scene.',
} as const;

const widthProperty = (fallback: number) =>
  ({ type: 'integer', minimum: 16, maximum: 4096, description: `Width in pixels (default ${fallback}).` }) as const;

const inlineProperty = {
  type: 'boolean',
  description: 'Return the PNG files as images in the reply as well as writing them (default true).',
} as const;

const stem = (path: string): string => basename(path, extname(path));

export const omniRender: Tool = {
  name: 'omni_render',
  description:
    'Render a scene file to a video (.mp4 .webm .mov .gif), a .wav of its audio mix, or PNG frames. Slow for long scenes: render a short range with `frames` first. Writes inside the project only.',
  inputSchema: {
    type: 'object',
    properties: {
      scene: sceneProperty,
      output: { type: 'string', minLength: 1, description: 'The file to write (default out/<scene name>.mp4).' },
      frames: { type: 'string', minLength: 3, description: 'Inclusive frame range, for example 0-89 (default: all).' },
      preset: { type: 'string', description: 'Output format, for example 9:16-1080p30 (see omni_assets formats).' },
      workers: { type: 'integer', minimum: 1, maximum: 2, description: 'Worker threads (default 1; at most 2).' },
      noAudio: { type: 'boolean', description: 'Render without sound.' },
      diskCache: {
        type: 'boolean',
        description:
          'Keep rendered 120-frame chunks in .omni/cache and reuse them: an unchanged scene, or a new voice track, is not drawn again. The reply has chunkCache with the hits and misses.',
      },
      confirm: {
        type: 'boolean',
        description:
          'Go on when the render-time estimate is over the limit (10 minutes by default, OMNI_MAX_RENDER_MINUTES). Without it a long render stops before it starts and the error carries the estimate: ask the person, then call again with confirm: true.',
      },
    },
    required: ['scene'],
    additionalProperties: false,
  },
  run: async (args, ctx) => {
    const scene = inProject(ctx.project, args.scene as string);
    const output = inProject(ctx.project, (args.output as string | undefined) ?? join('out', `${stem(scene)}.mp4`));
    const argv = ['render', scene, '-o', output];
    if (args.frames !== undefined) argv.push('--frames', args.frames as string);
    if (args.preset !== undefined) argv.push('--preset', args.preset as string);
    argv.push('--workers', String((args.workers as number | undefined) ?? 1));
    if (args.noAudio === true) argv.push('--no-audio');
    if (args.diskCache === true) argv.push('--disk-cache');
    if (args.confirm === true) argv.push('--yes');
    await mkdir(dirname(output), { recursive: true });
    const result = await runJson(ctx.run, ctx.project, argv);
    const text =
      'frames' in result
        ? summary(result as unknown as RenderResult, ctx.project, result.audio as never)
        : `Mixed ${shown(ctx.project, output)}\n`;
    return { text, data: { ...result, output: relative(ctx.project, output) } };
  },
};

export const omniStills: Tool = {
  name: 'omni_stills',
  description:
    'Draw PNG key frames of a scene at the times you give, and see them. Use it to check how a scene looks at its important moments.',
  inputSchema: {
    type: 'object',
    properties: {
      scene: sceneProperty,
      at: {
        type: 'array',
        items: { type: 'number', minimum: 0 },
        minItems: 1,
        maxItems: 12,
        description: 'Times in seconds.',
      },
      width: widthProperty(640),
      output: { type: 'string', minLength: 1, description: 'Folder for the PNG files (default out/stills).' },
      inline: inlineProperty,
      exportName: { type: 'string', description: 'The named export of a TS scene to use instead of the default.' },
    },
    required: ['scene', 'at'],
    additionalProperties: false,
  },
  run: async (args, ctx) => {
    const loaded = await requireScene(
      inProject(ctx.project, args.scene as string),
      ctx.project,
      args.exportName === undefined ? {} : { exportName: args.exportName as string },
    );
    const dir = inProject(ctx.project, (args.output as string | undefined) ?? join('out', 'stills'));
    const stills = await renderStills(loaded, args.at as number[], dir, {
      width: (args.width as number | undefined) ?? 640,
    });
    const text = stills
      .map((s) => `${shown(ctx.project, s.path)}  t=${s.t} s, frame ${s.frame}, ${s.width}x${s.height}`)
      .join('\n');
    return {
      text: `${text}\n`,
      data: { stills: stills.map((s) => ({ ...s, path: relative(ctx.project, s.path) })) },
      ...(args.inline === false ? {} : { images: await pngImages(stills.map((s) => s.path)) }),
    };
  },
};

export const omniSheet: Tool = {
  name: 'omni_sheet',
  description:
    'Make one PNG of labeled frames from a scene or a video, to look at the whole piece at once. Frames are evenly spaced unless `at` names the times.',
  inputSchema: {
    type: 'object',
    properties: {
      source: {
        type: 'string',
        minLength: 1,
        description: 'A scene file (.ts, .json) or a video (.mp4 .mov .webm .gif) inside the project.',
      },
      frames: { type: 'integer', minimum: 1, maximum: 48, description: 'How many frames (default 9).' },
      at: {
        type: 'array',
        items: { type: 'number', minimum: 0 },
        minItems: 1,
        maxItems: 48,
        description: 'Times in seconds, instead of evenly spaced frames.',
      },
      cols: { type: 'integer', minimum: 1, maximum: 12, description: 'Columns (default 3).' },
      width: widthProperty(480),
      output: { type: 'string', minLength: 1, description: 'The PNG to write (default out/sheet.png).' },
      inline: inlineProperty,
      exportName: { type: 'string', description: 'The named export of a TS scene to use instead of the default.' },
    },
    required: ['source'],
    additionalProperties: false,
  },
  run: async (args, ctx) => {
    const result = await makeSheet(inProject(ctx.project, args.source as string), ctx.project, {
      output: inProject(ctx.project, (args.output as string | undefined) ?? join('out', 'sheet.png')),
      frames: (args.frames as number | undefined) ?? 9,
      ...(args.at === undefined ? {} : { at: args.at as number[] }),
      cols: (args.cols as number | undefined) ?? 3,
      width: (args.width as number | undefined) ?? 480,
      ...(args.exportName === undefined ? {} : { exportName: args.exportName as string }),
    });
    return {
      text: `${shown(ctx.project, result.path)}  ${result.times.length} frames in ${result.cols}x${result.rows}, ${result.width}x${result.height}\ntimes: ${result.times.map((t) => Math.round(t * 100) / 100).join(', ')}\n`,
      data: { ...result, path: relative(ctx.project, result.path) },
      ...(args.inline === false ? {} : { images: await pngImages([result.path]) }),
    };
  },
};

export const omniVoice: Tool = {
  name: 'omni_voice',
  description:
    'Narrate a cue script to a WAV, with its word timings as JSON beside it. The Neurawaves provider calls a paid API: ask the person first, then pass confirm: true. provider "fake" is offline and free but also needs confirm: true.',
  inputSchema: {
    type: 'object',
    properties: {
      script: {
        type: 'string',
        minLength: 1,
        maxLength: 20_000,
        description: 'The cue script text (see omni_docs speech). Use this or `scriptPath`.',
      },
      scriptPath: {
        type: 'string',
        minLength: 1,
        description: 'A cue script file inside the project, instead of `script`.',
      },
      output: {
        type: 'string',
        minLength: 1,
        description: 'The .wav file to write, inside the project (for example assets/voice.wav).',
      },
      provider: {
        type: 'string',
        enum: ['neurawaves', 'fake'],
        description:
          'neurawaves (needs NEURAWAVES_API_KEY in the server environment) or fake (offline). Default: OMNI_VOICE_PROVIDER, else neurawaves.',
      },
      voice: { type: 'string', description: 'A Neurawaves voice id.' },
      lang: { type: 'string', description: 'BCP-47 language of the script (default en).' },
      speed: { type: 'number', minimum: 0.5, maximum: 2, description: 'Speaking speed (default 1).' },
      confirm: { type: 'boolean', enum: [true], description: 'Must be true: the person agreed to this call.' },
    },
    required: ['output', 'confirm'],
    additionalProperties: false,
  },
  confirm: (args) => {
    const chars = typeof args.script === 'string' ? `${args.script.length} characters` : 'the script file';
    return args.provider === 'fake'
      ? `omni_voice would narrate ${chars} with the fake provider (offline, free).`
      : `omni_voice would send ${chars} to the Neurawaves voice API, which uses credits.`;
  },
  run: async (args, ctx) => {
    if ((args.script === undefined) === (args.scriptPath === undefined)) {
      throw agentError('OMNI_AGENT_USAGE', 'Give either `script` or `scriptPath`, not both and not neither.');
    }
    const inline = args.script !== undefined;
    const scriptPath = inline
      ? join(ctx.project, '.omni', 'voice', `script-${process.pid}.txt`)
      : inProject(ctx.project, args.scriptPath as string);
    const output = inProject(ctx.project, args.output as string);
    await mkdir(dirname(output), { recursive: true });
    if (inline) {
      await mkdir(dirname(scriptPath), { recursive: true });
      await writeFile(scriptPath, args.script as string);
    }
    // `confirm: true` is the person's yes to this call, price included, so the cost gate of the CLI is let through.
    const argv = ['voice', scriptPath, '-o', output, '--yes'];
    if (args.provider !== undefined) argv.push('--provider', args.provider as string);
    if (args.voice !== undefined) argv.push('--voice', args.voice as string);
    if (args.lang !== undefined) argv.push('--lang', args.lang as string);
    if (args.speed !== undefined) argv.push('--speed', String(args.speed));
    let result: Record<string, unknown>;
    try {
      result = await runJson(ctx.run, ctx.project, argv);
    } finally {
      if (inline) await rm(scriptPath, { force: true });
    }
    const rel = relative(ctx.project, output);
    return {
      text: `Narrated ${rel} (${Number(result.duration).toFixed(2)} s, ${result.words} words, ${result.cues} cues, ${result.timing} timings, ${result.provider})\ntimings: ${relative(ctx.project, String(result.json))}\n`,
      data: { ...result, wav: rel, json: relative(ctx.project, String(result.json)) },
    };
  },
};
