/** `omni cache info` and `omni cache clear`: the disk cache under `.omni/cache/`. */
import { CACHE_KINDS, type CacheKind, CacheStore, cacheRoot, type KindInfo } from '../cache/store.ts';
import { shown } from '../frames.ts';
import { defineCommand, UsageError } from '../framework/types.ts';

const size = (bytes: number): string =>
  bytes < 1024
    ? `${bytes} B`
    : bytes < 1024 ** 2
      ? `${(bytes / 1024).toFixed(1)} KB`
      : `${(bytes / 1024 ** 2).toFixed(1)} MB`;

function kindLines(kinds: readonly KindInfo[]): string[] {
  return kinds.map(
    (k) =>
      `  ${k.kind.padEnd(7)} ${String(k.entries).padStart(4)} ${k.entries === 1 ? 'entry ' : 'entries'}  ${size(k.bytes)}`,
  );
}

export const cacheInfoCommand = defineCommand({
  name: 'cache info',
  summary: 'Show what the disk cache holds: speech results and rendered chunks.',
  usage: 'omni cache info [--json]',
  details:
    'The cache lives in .omni/cache/ of the working folder (OMNI_CACHE_DIR changes it). Speech results are kept by `omni voice` and `omni captions`; rendered chunks by `omni render --disk-cache`.',
  args: [],
  flags: {},
  run: ({ io, print }) => {
    const info = new CacheStore(cacheRoot(io.cwd)).info();
    const where = shown(io.cwd, info.root);
    const text =
      info.bytes === 0 && info.kinds.every((k) => k.entries === 0)
        ? `cache: ${where} is empty\n`
        : `cache: ${where}\n${kindLines(info.kinds).join('\n')}\n  total   ${size(info.bytes)}\n`;
    print(info, text);
    return 0;
  },
});

export const cacheClearCommand = defineCommand({
  name: 'cache clear',
  summary: 'Delete the disk cache, or only its speech results or rendered chunks.',
  usage: 'omni cache clear [speech|chunks|all] [--json]',
  details: 'Deletes only files under the cache folder. Nothing a render or a narration wrote as output is touched.',
  args: [{ name: 'kind', description: 'speech, chunks or all (default all).', optional: true }],
  flags: {},
  examples: ['omni cache clear', 'omni cache clear chunks'],
  run: async ({ args, io, print }) => {
    const wanted = args[0] ?? 'all';
    if (wanted !== 'all' && !(CACHE_KINDS as readonly string[]).includes(wanted)) {
      throw new UsageError(`Unknown cache kind "${wanted}". Use ${CACHE_KINDS.join(', ')} or all.`, 'cache clear');
    }
    const store = new CacheStore(cacheRoot(io.cwd));
    const removed = await store.clear(wanted === 'all' ? undefined : (wanted as CacheKind));
    const entries = removed.kinds.reduce((n, k) => n + k.entries, 0);
    print(
      { root: store.root, ...removed, entries },
      `Removed ${entries} ${entries === 1 ? 'entry' : 'entries'} (${size(removed.bytes)}) from ${shown(io.cwd, store.root)}\n`,
    );
    return 0;
  },
});
