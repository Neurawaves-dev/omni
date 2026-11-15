/**
 * The dynamic ranges of MathJax's New Computer Modern font that Omni bundles.
 * MathJax normally fetches these files the first time a character needs one,
 * which makes a conversion asynchronous (a "retry"). Importing them here, as
 * plain static imports that Node and browser bundlers both accept, lets every
 * conversion run synchronously inside frame code.
 *
 * Bundled: what math needs (symbols, arrows, shapes, accents, calligraphic,
 * script, fraktur, double-struck, sans-serif, monospace, Latin with
 * accents), about 1.8 MB of glyph data. Left out (about 8.5 MB): Greek,
 * Cyrillic, Hebrew, Arabic, Devanagari, Cherokee, Braille, phonetics, the
 * private-use area and the bold, italic and extended forms of Latin, sans
 * and monospace. A character from those reports OMNI_MATH_UNSUPPORTED.
 */
import '@mathjax/mathjax-newcm-font/js/svg/dynamic/accents.js';
import '@mathjax/mathjax-newcm-font/js/svg/dynamic/arrows.js';
import '@mathjax/mathjax-newcm-font/js/svg/dynamic/calligraphic.js';
import '@mathjax/mathjax-newcm-font/js/svg/dynamic/double-struck.js';
import '@mathjax/mathjax-newcm-font/js/svg/dynamic/fraktur.js';
import '@mathjax/mathjax-newcm-font/js/svg/dynamic/latin.js';
import '@mathjax/mathjax-newcm-font/js/svg/dynamic/marrows.js';
import '@mathjax/mathjax-newcm-font/js/svg/dynamic/math.js';
import '@mathjax/mathjax-newcm-font/js/svg/dynamic/monospace.js';
import '@mathjax/mathjax-newcm-font/js/svg/dynamic/mshapes.js';
import '@mathjax/mathjax-newcm-font/js/svg/dynamic/sans-serif.js';
import '@mathjax/mathjax-newcm-font/js/svg/dynamic/script.js';
import '@mathjax/mathjax-newcm-font/js/svg/dynamic/shapes.js';
import '@mathjax/mathjax-newcm-font/js/svg/dynamic/symbols.js';
import '@mathjax/mathjax-newcm-font/js/svg/dynamic/variants.js';

/** The dynamic font files imported above, by MathJax's file name. */
export const BUNDLED_FONT_RANGES: readonly string[] = [
  'accents',
  'arrows',
  'calligraphic',
  'double-struck',
  'fraktur',
  'latin',
  'marrows',
  'math',
  'monospace',
  'mshapes',
  'sans-serif',
  'script',
  'shapes',
  'symbols',
  'variants',
];
