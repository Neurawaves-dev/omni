/** Scene text: JSON parsing with positioned errors, and compiling straight from text. */
import type { OmniError } from '@omni/core';
import { sceneError } from '../errors.ts';
import { position } from '../expr/lexer.ts';
import { type CompileOptions, type CompileResult, compileScene } from './compile.ts';

/** Parse scene text. JSON syntax errors carry the line and column. */
export function parseSceneText(text: string): { ok: true; scene: unknown } | { ok: false; errors: OmniError[] } {
  try {
    return { ok: true, scene: JSON.parse(text) };
  } catch (error) {
    const message = (error as Error).message;
    let offset: number | undefined;
    const pos = /position (\d+)/.exec(message);
    if (pos !== null) offset = Number(pos[1]);
    const lc = /line (\d+) column (\d+)/.exec(message);
    if (offset === undefined && lc !== null) {
      const lines = text.split('\n');
      offset = lines.slice(0, Number(lc[1]) - 1).reduce((n, l) => n + l.length + 1, 0) + Number(lc[2]) - 1;
    }
    offset ??= text.length;
    const where = position(text, offset);
    return {
      ok: false,
      errors: [
        sceneError(
          'OMNI_SCENE_NOT_JSON',
          `The scene is not valid JSON at line ${where.line}, column ${where.column}: ${message}`,
          {
            path: `(text):${where.line}:${where.column}`,
            details: { line: where.line, column: where.column },
          },
        ),
      ],
    };
  }
}

/** Parse and compile scene text, collecting every problem. */
export function compileSceneText(text: string, options: CompileOptions = {}): CompileResult {
  const parsed = parseSceneText(text);
  return parsed.ok ? compileScene(parsed.scene, options) : { ok: false, errors: parsed.errors };
}
