/**
 * Checks the committed fonts against `fonts/manifest.json`: every face and
 * license file exists with its recorded size and SHA-256, the names, weights,
 * italic bits and axes inside the files match the manifest, every file in the
 * folder is listed, and the set stays inside its size budget. Node only.
 */
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import type { FontManifest } from './manifest.ts';
import { readSfnt } from './sfnt.ts';

/** The curated set must stay under about 25 MB. */
export const FONT_BUDGET_BYTES = 25 * 1024 * 1024;

export type FontCheck = { problems: string[]; files: number; totalBytes: number };

export function sha256Hex(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function listFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name);
    return entry.isDirectory() ? listFiles(full) : [full];
  });
}

function read(path: string, problems: string[], what: string): Uint8Array | undefined {
  try {
    return readFileSync(path);
  } catch {
    problems.push(`${what}: file is missing`);
    return undefined;
  }
}

const sameAxes = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/** Verify the fonts in `dir` against the manifest. An empty `problems` list means everything checks out. */
export function verifyFonts(dir: string, manifest: FontManifest): FontCheck {
  const problems: string[] = [];
  const listed = new Set<string>(['manifest.json', 'README.md']);
  const names = new Set<string>();
  let totalBytes = 0;
  if (manifest.version !== 1) problems.push(`manifest: version ${String(manifest.version)} is not 1`);
  for (const family of manifest.families) {
    const name = family.family;
    if (names.has(name)) problems.push(`${name}: listed twice`);
    names.add(name);
    const license = family.license;
    listed.add(license.file);
    if (license.id !== 'OFL-1.1') problems.push(`${name}: license ${license.id} is not OFL-1.1`);
    const text = read(join(dir, license.file), problems, license.file);
    if (text !== undefined) {
      if (sha256Hex(text) !== license.sha256) problems.push(`${license.file}: SHA-256 does not match the manifest`);
      if (!/SIL OPEN FONT LICENSE/i.test(new TextDecoder().decode(text))) {
        problems.push(`${license.file}: is not the SIL Open Font License text`);
      }
    }
    const styles = new Set<string>();
    for (const face of family.faces) {
      listed.add(face.file);
      totalBytes += face.bytes;
      if (styles.has(face.style)) problems.push(`${name}: two ${face.style} faces`);
      styles.add(face.style);
      const bytes = read(join(dir, face.file), problems, face.file);
      if (bytes === undefined) continue;
      if (bytes.byteLength !== face.bytes) {
        problems.push(`${face.file}: ${bytes.byteLength} bytes, manifest says ${face.bytes}`);
      }
      if (sha256Hex(bytes) !== face.sha256) problems.push(`${face.file}: SHA-256 does not match the manifest`);
      if (!/^https:\/\//.test(face.source)) problems.push(`${face.file}: source is not an https URL`);
      try {
        const info = readSfnt(bytes);
        if (info.family !== name)
          problems.push(`${face.file}: the font calls its family "${info.family}", not "${name}"`);
        if (info.italic !== (face.style === 'italic'))
          problems.push(`${face.file}: italic bit does not match "${face.style}"`);
        if (info.weight !== face.weight)
          problems.push(`${face.file}: weight ${info.weight}, manifest says ${face.weight}`);
        if (!sameAxes(info.axes, face.axes)) problems.push(`${face.file}: axes do not match the manifest`);
      } catch (error) {
        problems.push(`${face.file}: ${(error as Error).message}`);
      }
    }
    if (!styles.has('normal')) problems.push(`${name}: has no normal (upright) face`);
  }
  for (const name of manifest.fallback) {
    if (!names.has(name)) problems.push(`fallback: "${name}" is not a family in the manifest`);
  }
  if (totalBytes !== manifest.totalBytes) {
    problems.push(`manifest: totalBytes is ${manifest.totalBytes}, the faces add up to ${totalBytes}`);
  }
  if (totalBytes > FONT_BUDGET_BYTES)
    problems.push(`fonts: ${totalBytes} bytes is over the ${FONT_BUDGET_BYTES} budget`);
  const files = listFiles(dir).map((full) => relative(dir, full).split(sep).join('/'));
  for (const file of files) if (!listed.has(file)) problems.push(`${file}: not listed in the manifest`);
  return { problems, files: files.length, totalBytes };
}
