/**
 * MathJax 4 (Apache-2.0) set up once, at import time, for synchronous TeX to
 * SVG conversion: the TeX input jax with a fixed package list, the SVG output
 * jax without a font cache (each glyph is an inline <path>), the lite DOM
 * adaptor (no browser DOM needed) and every bundled font range loaded up
 * front. Setup runs outside frame code; a conversion afterwards reads no clock,
 * no randomness and no timers (the purity tests check it), and its result
 * depends only on the TeX and the display flag.
 */

import type { LiteElement } from '@mathjax/src/js/adaptors/lite/Element.js';
import { liteAdaptor } from '@mathjax/src/js/adaptors/liteAdaptor.js';
import { RegisterHTMLHandler } from '@mathjax/src/js/handlers/html.js';
import { TeX } from '@mathjax/src/js/input/tex.js';
import '@mathjax/src/js/input/tex/ams/AmsConfiguration.js';
import '@mathjax/src/js/input/tex/base/BaseConfiguration.js';
import '@mathjax/src/js/input/tex/boldsymbol/BoldsymbolConfiguration.js';
import '@mathjax/src/js/input/tex/braket/BraketConfiguration.js';
import '@mathjax/src/js/input/tex/color/ColorConfiguration.js';
import '@mathjax/src/js/input/tex/html/HtmlConfiguration.js';
import { mathjax } from '@mathjax/src/js/mathjax.js';
import { SVG } from '@mathjax/src/js/output/svg.js';
import { mathError } from '../errors.ts';
import './fonts.ts';

/** The TeX packages Omni loads. Macro-defining packages (newcommand) are left out, so conversions never share state. */
export const TEX_PACKAGES: readonly string[] = ['base', 'ams', 'html', 'color', 'boldsymbol', 'braket'];

export type MathJaxNode = LiteElement;

type Converter = {
  adaptor: ReturnType<typeof liteAdaptor>;
  convert(tex: string, display: boolean): MathJaxNode;
};

class TexInputError extends Error {}

function setup(): Converter {
  // Every dynamic font file is imported statically (fonts.ts); "loading" one is then a no-op, and MathJax may do it
  // synchronously. Files that were not bundled stay marked as failed.
  mathjax.asyncLoad = () => undefined;
  mathjax.asyncIsSynchronous = true;
  const adaptor = liteAdaptor();
  RegisterHTMLHandler(adaptor);
  const input = new TeX({
    packages: [...TEX_PACKAGES],
    formatError: (_jax: unknown, error: { message: string }) => {
      throw new TexInputError(error.message);
    },
  });
  const output = new SVG({ fontCache: 'none' });
  const document = mathjax.document('', { InputJax: input, OutputJax: output });
  const font = output.font as unknown as {
    loadDynamicFilesSync(): void;
    variant: Record<string, { chars: Record<string, unknown> }>;
  };
  font.loadDynamicFilesSync();
  // Characters of font ranges that were not bundled still point at their (failed) dynamic file. Looking one up would
  // recurse through the variant chain, so they are dropped: MathJax then treats them as unknown characters.
  for (const variant of Object.values(font.variant)) {
    for (const [n, char] of Object.entries(variant.chars)) {
      if (char !== undefined && char !== null && !Array.isArray(char)) delete variant.chars[n];
    }
  }
  return {
    adaptor,
    convert(tex, display) {
      return document.convert(tex, { display }) as MathJaxNode;
    },
  };
}

const converter = setup();

/** The lite DOM adaptor MathJax's output lives in. */
export const adaptor = converter.adaptor;

/**
 * TeX to MathJax's SVG output: the `<svg>` element inside its `<mjx-container>`.
 * Throws OMNI_MATH_TEX for TeX errors and OMNI_MATH_UNSUPPORTED when a
 * character needs a font range Omni does not bundle.
 */
export function texToSvg(tex: string, display: boolean): MathJaxNode {
  let container: MathJaxNode;
  try {
    container = converter.convert(tex, display);
  } catch (error) {
    if (error instanceof TexInputError) {
      throw mathError('OMNI_MATH_TEX', `TeX error in "${excerpt(tex)}": ${error.message}`, {
        details: { tex },
      });
    }
    if ((error as { retry?: unknown }).retry !== undefined) {
      throw mathError(
        'OMNI_MATH_UNSUPPORTED',
        `"${excerpt(tex)}" uses a character from a font range Omni does not bundle.`,
        { details: { tex }, cause: error },
      );
    }
    throw error;
  }
  const svg = adaptor.firstChild(container) as MathJaxNode | null;
  if (svg === null || adaptor.kind(svg) !== 'svg') {
    throw mathError('OMNI_MATH_UNSUPPORTED', `MathJax gave no SVG for "${excerpt(tex)}".`, { details: { tex } });
  }
  return svg;
}

/** MathJax's own SVG markup for an expression, for comparisons and debugging. */
export function mathJaxSvg(tex: string, display = true): string {
  return adaptor.serializeXML(texToSvg(tex, display));
}

const excerpt = (tex: string): string => (tex.length > 60 ? `${tex.slice(0, 57)}...` : tex);
