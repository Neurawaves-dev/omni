/**
 * `omni check`: everything we can say about a scene without drawing it,
 * collected in one pass: compile errors, IR validation, theme contrast,
 * missing glyphs and layout problems on sampled frames.
 */
import { type Composition, OmniError, prepare, validateComposition } from '@omni/core';
import { layoutIssues } from '@omni/layout';
import { findMissingGlyphsIn, textReady } from '@omni/text';
import { checkContrast, findTheme } from '@omni/themes';
import { defineCommand } from '../framework/types.ts';
import { loadSceneFile } from '../scene-source.ts';
import { EXPORT_FLAG } from './inspect.ts';

export type CheckStage = 'compile' | 'validate' | 'theme' | 'glyphs' | 'layout';

export type CheckProblem = {
  stage: CheckStage;
  severity: 'error' | 'warning' | 'info';
  code: string;
  message: string;
  hint: string;
  path?: string;
  /** The node it concerns, when there is one. */
  node?: string;
};

export type CheckSummary = {
  id: string;
  nodes: number;
  anchors: number;
  frames: number;
  seconds: number;
  width: number;
  height: number;
  fps: number;
  theme: string | null;
};

export type CheckResult = {
  ok: boolean;
  path: string;
  kind: 'ts' | 'json';
  /** The stages that ran, in order. */
  stages: CheckStage[];
  /** What the scene is, when it compiled. */
  summary?: CheckSummary;
  problems: CheckProblem[];
  /** Frames the layout check ran on. */
  layoutFrames: number[];
};

function fromError(stage: CheckStage, error: OmniError): CheckProblem {
  return {
    stage,
    severity: 'error',
    code: error.code,
    message: error.message,
    hint: error.hint,
    ...(error.path === undefined ? {} : { path: error.path }),
  };
}

/** `count` frames spread evenly over `total`, always including the first. */
export function sampleFrames(total: number, count: number): number[] {
  if (count <= 0 || total <= 0) return [];
  const n = Math.min(count, total);
  if (n === 1) return [0];
  return [...new Set(Array.from({ length: n }, (_, i) => Math.round((i * (total - 1)) / (n - 1))))];
}

function themeProblems(ir: Composition): CheckProblem[] {
  const id = ir.theme?.id;
  if (id === undefined) return [];
  const theme = findTheme(id);
  if (theme === undefined) {
    return [
      {
        stage: 'theme',
        severity: 'error',
        code: 'OMNI_THEME_UNKNOWN',
        message: `No theme "${id}" is registered.`,
        hint: 'Run `omni theme list` for the ids, or register the theme before the scene runs.',
        path: 'theme.id',
      },
    ];
  }
  return checkContrast(theme).failures.map((f) => ({
    stage: 'theme' as const,
    severity: 'error' as const,
    code: 'OMNI_THEME_CONTRAST',
    message: `Theme "${id}": ${f.id} has contrast ${f.ratio.toFixed(2)}, below ${f.min}.`,
    hint: 'Use repairContrast(theme) from @omni/themes, or lighten or darken the pair.',
    path: 'theme.colors',
  }));
}

/** Run every check on a scene file. Never throws for problems in the scene. */
export async function checkScene(
  file: string,
  cwd: string,
  options: { exportName?: string; layoutFrames?: number } = {},
): Promise<CheckResult> {
  const loaded = await loadSceneFile(
    file,
    cwd,
    options.exportName === undefined ? {} : { exportName: options.exportName },
  );
  if (!loaded.ok) {
    return {
      ok: false,
      path: loaded.path,
      kind: loaded.kind,
      stages: ['compile'],
      problems: loaded.errors.map((e) => fromError('compile', e)),
      layoutFrames: [],
    };
  }
  const { ir, path, kind } = loaded.scene;
  const problems: CheckProblem[] = [];
  const stages: CheckStage[] = ['compile', 'validate'];
  for (const issue of validateComposition(ir)) problems.push(fromError('validate', issue));
  const summary: CheckSummary = {
    id: ir.id,
    nodes: Object.keys(ir.nodes).length,
    anchors: Object.keys(ir.anchors).length,
    frames: ir.durationFrames,
    seconds: (ir.durationFrames * ir.fps.den) / ir.fps.num,
    width: ir.width,
    height: ir.height,
    fps: ir.fps.num / ir.fps.den,
    theme: ir.theme?.id ?? null,
  };
  let layoutFrames: number[] = [];
  if (problems.length === 0) {
    // The rest needs a composition that prepares: it reads text and layout.
    try {
      prepare(ir);
      stages.push('theme');
      problems.push(...themeProblems(ir));
      await textReady();
      stages.push('glyphs');
      for (const issue of findMissingGlyphsIn(ir)) {
        problems.push({
          stage: 'glyphs',
          severity: issue.severity,
          code: issue.code,
          message: issue.message,
          hint: 'Pick a font that has the glyph, or remove the character. `omni docs text` lists the bundled fonts.',
          path: `nodes.${issue.nodeId}.props.text`,
          node: issue.nodeId,
        });
      }
      layoutFrames = sampleFrames(ir.durationFrames, options.layoutFrames ?? 9);
      if (layoutFrames.length > 0) {
        stages.push('layout');
        for (const issue of layoutIssues(ir, layoutFrames)) {
          problems.push({
            stage: 'layout',
            severity: issue.severity,
            code: issue.code,
            message: `${issue.message} (first at frame ${issue.frame})`,
            hint: issue.hint,
            path: issue.path,
            node: issue.nodeId,
          });
        }
      }
    } catch (error) {
      if (!(error instanceof OmniError)) throw error;
      problems.push(fromError('validate', error));
    }
  }
  return {
    ok: !problems.some((p) => p.severity === 'error'),
    path,
    kind,
    stages,
    summary,
    problems,
    layoutFrames,
  };
}

/** The text of a check result: `ok: ...` or every problem, then a count. */
export function checkText(result: CheckResult): string {
  const lines: string[] = [];
  for (const p of result.problems) {
    lines.push(
      `${p.severity} ${p.code} at ${p.path ?? '(scene)'} [${p.stage}]`,
      `  ${p.message.replace(/\n/g, '\n  ')}`,
      `  hint: ${p.hint}`,
    );
  }
  const errors = result.problems.filter((p) => p.severity === 'error').length;
  const rest = result.problems.length - errors;
  if (result.problems.length > 0) {
    lines.push(
      `${errors} error${errors === 1 ? '' : 's'}${rest === 0 ? '' : `, ${rest} warning${rest === 1 ? '' : 's'} or notes`}`,
    );
  }
  const s = result.summary;
  if (result.ok && s !== undefined) {
    lines.push(
      `ok: ${s.id}, ${s.nodes} nodes, ${s.anchors} anchors, ${s.frames} frames (${Math.round(s.seconds * 100) / 100} s), ${s.width}x${s.height}${s.theme === null ? '' : `, theme ${s.theme}`}; checked ${result.stages.join(', ')}`,
    );
  }
  return `${lines.join('\n')}\n`;
}

export const checkCommand = defineCommand({
  name: 'check',
  summary: 'Check a scene without drawing it: compile, validation, theme contrast, missing glyphs, layout.',
  usage: 'omni check <scene> [--export <name>] [--frames <n>] [--json]',
  details:
    'Collects every problem in one run. Exit code 1 when any has severity "error"; warnings and notes are listed but exit 0. Layout is checked on evenly spaced frames.',
  args: [{ name: 'scene', description: 'A scene module (.ts) or a JSON scene (.json).' }],
  flags: {
    export: EXPORT_FLAG,
    frames: {
      type: 'int',
      min: 0,
      default: 9,
      value: 'n',
      description: 'Frames to run the layout check on, evenly spaced (0 skips it).',
    },
  },
  examples: ['omni check scene.ts', 'omni check examples/json/layout.json --json'],
  run: async ({ args, flags, io, print }) => {
    const result = await checkScene(args[0] as string, io.cwd, {
      layoutFrames: flags.frames,
      ...(flags.export === undefined ? {} : { exportName: flags.export }),
    });
    print(result, checkText(result));
    return result.ok ? 0 : 1;
  },
});
