/**
 * @omni/text in browsers (`@omni/text/browser`, and what bundlers pick for
 * `@omni/text` under the "browser" condition). Importing it registers the
 * `text` node type and its drawer, as the Node entry does. Font files come
 * over HTTP: serve a copy of packages/text/fonts/ and fetch the families you
 * need before rendering:
 *
 *   await loadCanvasKit({ wasmUrl });                // @omni/render
 *   await loadFonts({ baseUrl: '/fonts/' });         // every curated family (14.4 MiB), or pass `families`
 *   await textReady();
 */
import { registerText } from './api.ts';
import { FetchFontSource, type FetchFontSourceOptions, type FontLoadReport } from './fonts/fetch-source.ts';
import { fontLibrary } from './fonts/library.ts';

registerText();

let source: FetchFontSource | undefined;

export type LoadFontsOptions = FetchFontSourceOptions & {
  /** Families to fetch. Default: every family in the library (styles name the fallback chain, so text needs most). */
  families?: Iterable<string>;
};

/**
 * Fetch and check font files, and make them the library's font source. The
 * first call sets the base URL; later calls add families from the same place.
 */
export async function loadFonts(options: LoadFontsOptions): Promise<FontLoadReport> {
  if (source === undefined || source.baseUrl !== new FetchFontSource(options).baseUrl) {
    source = new FetchFontSource(options);
    fontLibrary.setSource(source);
  }
  const families =
    options.families ??
    fontLibrary
      .list()
      .filter((f) => f.builtin)
      .map((f) => f.name);
  return source.load(fontLibrary, families);
}

/** The fetch-based source loadFonts() installed, if any. */
export function fetchedFonts(): FetchFontSource | undefined {
  return source;
}

export * from './api.ts';
export {
  FetchFontSource,
  type FetchFontSourceOptions,
  type FontFetch,
  type FontLoadReport,
} from './fonts/fetch-source.ts';
