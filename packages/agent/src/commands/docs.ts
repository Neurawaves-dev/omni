/** `omni docs [topic]`: the index, or one topic page. */
import { docsIndex, docsPage, docsTopics } from '../docs.ts';
import { defineCommand } from '../framework/types.ts';

export const docsCommand = defineCommand({
  name: 'docs',
  summary: 'Print the docs index, or one topic page, or the entry of an error code.',
  usage: 'omni docs [topic|OMNI_CODE] [--json]',
  details:
    "With no topic it prints the one-page index. A topic is a page name from the index (core, render, text, speech, themes, errors, ...). An error code such as OMNI_CORE_BAD_ID prints that code's entry and its fix.",
  args: [{ name: 'topic', description: 'A topic page name, or an error code.', optional: true }],
  flags: {},
  examples: ['omni docs', 'omni docs render', 'omni docs OMNI_RENDER_BAD_PRESET'],
  run: ({ args, print }) => {
    if (args.length === 0) {
      print({ topic: 'index', file: 'INDEX.md', text: docsIndex(), topics: docsTopics() }, docsIndex());
      return 0;
    }
    const page = docsPage(args[0] as string);
    print(page, page.text.endsWith('\n') ? page.text : `${page.text}\n`);
    return 0;
  },
});
