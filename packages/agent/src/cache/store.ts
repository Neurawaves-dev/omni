/**
 * The disk cache under `<project>/.omni/cache/` (R17.7): one folder per kind
 * (`speech`, `chunks`), one folder per entry named by its content key (a
 * BLAKE3 hex of everything the result depends on). An entry is written to a
 * temporary folder and renamed into place, so a reader never sees half of
 * one and two writers of the same key leave one complete entry.
 */
import { existsSync, readdirSync, statSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

export const CACHE_KINDS = ['speech', 'chunks'] as const;
export type CacheKind = (typeof CACHE_KINDS)[number];

const KEY = /^[0-9a-f]{64}$/;

/** `OMNI_CACHE_DIR`, else `.omni/cache` in the working folder. */
export function cacheRoot(cwd: string, env: Readonly<Record<string, string | undefined>> = process.env): string {
  const set = env.OMNI_CACHE_DIR;
  return set !== undefined && set !== '' ? resolve(cwd, set) : join(cwd, '.omni', 'cache');
}

function sizeOf(path: string): number {
  const stat = statSync(path);
  if (!stat.isDirectory()) return stat.size;
  return readdirSync(path).reduce((sum, name) => sum + sizeOf(join(path, name)), 0);
}

export type KindInfo = { kind: CacheKind; entries: number; bytes: number };

export class CacheStore {
  readonly root: string;

  constructor(root: string) {
    this.root = root;
  }

  entryDir(kind: CacheKind, key: string): string {
    if (!KEY.test(key)) throw new Error(`A cache key is 64 hex characters, got "${key}".`);
    return join(this.root, kind, key);
  }

  has(kind: CacheKind, key: string): boolean {
    return existsSync(this.entryDir(kind, key));
  }

  /** A file of an entry, or undefined when the entry or the file is missing. */
  async read(kind: CacheKind, key: string, name: string): Promise<Buffer | undefined> {
    try {
      return await readFile(join(this.entryDir(kind, key), name));
    } catch {
      return undefined;
    }
  }

  /** A new empty folder next to the entries, to build an entry in before `commit`. */
  async scratch(): Promise<string> {
    const base = join(this.root, '.tmp');
    await mkdir(base, { recursive: true });
    return mkdtemp(join(base, 'entry-'));
  }

  /** Move a finished scratch folder into place as the entry for `key`. An entry that already exists is kept. */
  async commit(kind: CacheKind, key: string, scratch: string): Promise<void> {
    const target = this.entryDir(kind, key);
    await mkdir(join(this.root, kind), { recursive: true });
    try {
      await rename(scratch, target);
    } catch {
      // Another writer got there first (rename onto a non-empty folder fails): its entry is as good as ours.
      await rm(scratch, { recursive: true, force: true });
      if (!existsSync(target)) throw new Error(`Could not store the cache entry ${kind}/${key}.`);
    }
  }

  /** Remove one entry (a damaged one, before it is written again). */
  async remove(kind: CacheKind, key: string): Promise<void> {
    await rm(this.entryDir(kind, key), { recursive: true, force: true });
  }

  /** Write an entry from named files. */
  async write(kind: CacheKind, key: string, files: Readonly<Record<string, Uint8Array | string>>): Promise<void> {
    const scratch = await this.scratch();
    for (const [name, bytes] of Object.entries(files)) await writeFile(join(scratch, name), bytes);
    await this.commit(kind, key, scratch);
  }

  /** What is stored, by kind. Reads folder names and sizes only. */
  info(): { root: string; exists: boolean; kinds: KindInfo[]; bytes: number } {
    const kinds = CACHE_KINDS.map((kind): KindInfo => {
      const dir = join(this.root, kind);
      if (!existsSync(dir)) return { kind, entries: 0, bytes: 0 };
      const names = readdirSync(dir).filter((n) => KEY.test(n));
      return { kind, entries: names.length, bytes: names.reduce((sum, n) => sum + sizeOf(join(dir, n)), 0) };
    });
    return { root: this.root, exists: existsSync(this.root), kinds, bytes: kinds.reduce((sum, k) => sum + k.bytes, 0) };
  }

  /** Remove the entries of one kind, or of every kind; returns what was removed. */
  async clear(kind?: CacheKind): Promise<{ kinds: KindInfo[]; bytes: number }> {
    const before = this.info();
    const targets = before.kinds.filter((k) => kind === undefined || k.kind === kind);
    for (const k of targets) await rm(join(this.root, k.kind), { recursive: true, force: true });
    if (kind === undefined) await rm(join(this.root, '.tmp'), { recursive: true, force: true });
    return { kinds: targets, bytes: targets.reduce((sum, k) => sum + k.bytes, 0) };
  }
}
