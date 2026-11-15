/**
 * P15: the cue parser round-trips (parse after print gives the same AST), and
 * malformed input yields positioned errors, never a crash.
 */
import { isOmniError } from '@omni/core';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { checkProperty } from '../../../core/test/property.ts';
import { scriptAst, scriptLike } from '../../test/arbitraries.ts';
import { stripLocs } from './ast.ts';
import { parseScript, tryParseScript } from './parse.ts';
import { positionOf } from './position.ts';
import { printScript } from './print.ts';

describe('P15: cue scripts round-trip and fail with positions', () => {
  it('parse(print(ast)) equals ast for every script a parser could produce', () => {
    checkProperty(
      fc.property(scriptAst, (ast) => {
        const printed = printScript(ast);
        const parsed = tryParseScript(printed);
        expect(parsed.errors, printed).toEqual([]);
        expect(stripLocs(parsed.script)).toEqual(ast);
        // Printing is canonical: the printed text prints back to itself.
        expect(printScript(parsed.script)).toBe(printed);
      }),
    );
  });

  it('malformed input never throws: it gives OMNI_SPEECH_* errors at positions inside the source', () => {
    let failures = 0;
    checkProperty(
      fc.property(scriptLike, (source) => {
        const result = tryParseScript(source);
        if (result.ok) {
          // What parses also round-trips.
          const again = parseScript(printScript(result.script));
          expect(stripLocs(again)).toEqual(stripLocs(result.script));
          return;
        }
        failures++;
        for (const error of result.errors) {
          expect(isOmniError(error)).toBe(true);
          expect(error.code).toMatch(/^OMNI_SPEECH_[A-Z_]+$/);
          const offset = error.details?.offset as number;
          expect(offset).toBeGreaterThanOrEqual(0);
          expect(offset).toBeLessThanOrEqual(source.length);
          const pos = positionOf(source, offset);
          expect(error.path).toBe(`script:${pos.line}:${pos.column}`);
          expect(error.hint.length).toBeGreaterThan(10);
        }
      }),
      { numRuns: 400 },
    );
    expect(failures).toBeGreaterThan(50);
  });
});
