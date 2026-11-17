/** `omni docs [topic]`: the index, or one topic page. */
import { apiPage, docsIndex, docsPage, docsTopics } from '../docs.ts';
import { defineCommand, UsageError } from '../framework/types.ts';

export const docsCommand = defineCommand({
  name: 'docs',
  summary: 'Print the docs index, one topic page, an error code entry, or the API reference of a package.',
  usage: 'omni docs [topic|OMNI_CODE] [--json]  |  omni docs api [package]',
  details:
    "With no topic it prints the one-page index. A topic is a page name from the index (core, render, text, speech, themes, errors, ...). An error code such as OMNI_CORE_BAD_ID prints that code's entry and its fix.\n`omni docs api` lists the packages with a generated API reference (docs/api/, from TSDoc, made by `pnpm docs:api`); `omni docs api <package>` prints one package's signatures. The API pages are long: open one only when you need a signature.",
  args: [
    { name: 'topic', description: 'A topic page name, an error code, or `api`.', optional: true },
    { name: 'package', description: 'With `api`: a package such as core or render.', optional: true },
  ],
  flags: {},
  examples: ['omni docs', 'omni docs render', 'omni docs OMNI_RENDER_BAD_PRESET', 'omni docs api llm'],
  run: ({ args, print }) => {
    if (args.length === 0) {
      print({ topic: 'index', file: 'INDEX.md', text: docsIndex(), topics: docsTopics() }, docsIndex());
      return 0;
    }
    if (args[0] === 'api') {
      if (args.length > 2) throw new UsageError('omni docs api takes one package.', 'docs');
      const api = apiPage(args[1]);
      const note = api.stale
        ? `\n> This page was generated from older sources of ${api.package}: run \`pnpm docs:api\`.\n`
        : '';
      print(api, `${api.text.endsWith('\n') ? api.text : `${api.text}\n`}${note}`);
      return 0;
    }
    if (args.length > 1) throw new UsageError('omni docs takes one topic; only `api` takes a package.', 'docs');
    const page = docsPage(args[0] as string);
    print(page, page.text.endsWith('\n') ? page.text : `${page.text}\n`);
    return 0;
  },
});
