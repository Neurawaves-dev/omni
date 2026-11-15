/**
 * P11 for JSON scenes: IR and scenes round-trip. A random composition made
 * with the TS builders (its TS expressions swapped for Omni expressions,
 * which JSON can hold) prints to a scene that compiles back to the same IR
 * bytes, and printing that IR again gives the same scene text.
 */
import { type Composition, type Node, type Prop, parse, serialize } from '@omni/core';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { arbComposition } from '../../../core/test/arbitraries.ts';
import { checkProperty } from '../../../core/test/property.ts';
import '../index.ts';
import { compileScene } from './compile.ts';
import { printScene, sceneText } from './print.ts';
import { parseSceneText } from './text.ts';

/** An Omni expression for each prop the arbitraries give a TS expression. */
function omniFor(name: string): string {
  if (name === 'fill' || name === 'stroke') return "if(t < 1, '#ff0000', '#00ff88')";
  if (name === 'visible') return 'mod(frame, 2) == 0';
  if (name === 'opacity' || name === 'trimEnd') return '0.5 + 0.5 * sin(t)';
  if (name === 'height') return "prop('width') / 2";
  return 'sin(t * 3) * 50 + rng(frame) * 20';
}

function withOmniExpressions(ir: Composition): Composition {
  const plain = parse(serialize(ir)) as Composition;
  const nodes: Record<string, Node> = {};
  for (const [id, node] of Object.entries(plain.nodes)) {
    const props: Record<string, Prop> = {};
    for (const [name, prop] of Object.entries(node.props)) {
      const expr =
        prop !== null &&
        typeof prop === 'object' &&
        !Array.isArray(prop) &&
        (prop as { kind?: string }).kind === 'expr';
      props[name] = expr ? { kind: 'expr', lang: 'omni', src: omniFor(name) } : prop;
    }
    nodes[id] = { ...node, props };
  }
  return { ...plain, nodes };
}

describe('P11: JSON scenes round-trip', () => {
  it('print, compile and print again give identical IR bytes and scene text', () => {
    checkProperty(
      fc.property(arbComposition(), ({ ir }) => {
        const source = withOmniExpressions(ir);
        const text = sceneText(printScene(source));
        const parsed = parseSceneText(text);
        expect(parsed.ok).toBe(true);
        const result = compileScene(parsed.ok ? parsed.scene : null);
        if (!result.ok) throw new Error(result.errors.map((e) => `${e.code} ${e.path}: ${e.message}`).join('\n'));
        expect(serialize(result.ir)).toBe(serialize(source));
        expect(sceneText(printScene(result.ir))).toBe(text);
      }),
    );
  });

  it('serialize, parse, serialize of an IR with Omni expressions gives identical bytes', () => {
    checkProperty(
      fc.property(arbComposition({ depth: 1 }), ({ ir }) => {
        const text = serialize(withOmniExpressions(ir));
        expect(serialize(parse(text))).toBe(text);
      }),
    );
  });
});
