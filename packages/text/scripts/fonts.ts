/**
 * The curated font set.
 *
 *   node scripts/fonts.ts verify            check files against fonts/manifest.json (default)
 *   node scripts/fonts.ts verify --remote   also download every source URL and compare SHA-256
 *   node scripts/fonts.ts build             rewrite fonts/manifest.json from the files and SOURCES below
 *
 * Every family is OFL-1.1 and comes from one pinned commit of the google/fonts
 * repository. Files are renamed without brackets (the source URL keeps the
 * upstream name); the fonts themselves are unmodified.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { FontManifest, FontRole, ManifestFamily } from '../src/fonts/manifest.ts';
import { readSfnt } from '../src/fonts/sfnt.ts';
import { sha256Hex, verifyFonts } from '../src/fonts/verify.ts';

const FONTS = fileURLToPath(new URL('../fonts/', import.meta.url));
const MANIFEST = join(FONTS, 'manifest.json');
const REPOSITORY = 'https://github.com/google/fonts';
const COMMIT = 'cc39c4c2c304bc368c9b7c311ea2bcc6013299fe';
const RAW = `https://raw.githubusercontent.com/google/fonts/${COMMIT}`;

type Source = {
  family: string;
  role: FontRole;
  scripts: string[];
  dir: string;
  upstream: string;
  /** [local file, upstream file] for each face. */
  faces: [string, string][];
};

const SOURCES: Source[] = [
  {
    family: 'Inter',
    role: 'sans',
    scripts: ['Latn', 'Grek', 'Cyrl'],
    dir: 'inter',
    upstream: 'ofl/inter',
    faces: [
      ['Inter-VF.ttf', 'Inter[opsz,wght].ttf'],
      ['Inter-Italic-VF.ttf', 'Inter-Italic[opsz,wght].ttf'],
    ],
  },
  {
    family: 'Source Serif 4',
    role: 'serif',
    scripts: ['Latn', 'Grek', 'Cyrl'],
    dir: 'source-serif-4',
    upstream: 'ofl/sourceserif4',
    faces: [
      ['SourceSerif4-VF.ttf', 'SourceSerif4[opsz,wght].ttf'],
      ['SourceSerif4-Italic-VF.ttf', 'SourceSerif4-Italic[opsz,wght].ttf'],
    ],
  },
  {
    family: 'JetBrains Mono',
    role: 'mono',
    scripts: ['Latn', 'Grek', 'Cyrl'],
    dir: 'jetbrains-mono',
    upstream: 'ofl/jetbrainsmono',
    faces: [
      ['JetBrainsMono-VF.ttf', 'JetBrainsMono[wght].ttf'],
      ['JetBrainsMono-Italic-VF.ttf', 'JetBrainsMono-Italic[wght].ttf'],
    ],
  },
  {
    family: 'Noto Naskh Arabic',
    role: 'arabic-naskh',
    scripts: ['Arab'],
    dir: 'noto-naskh-arabic',
    upstream: 'ofl/notonaskharabic',
    faces: [['NotoNaskhArabic-VF.ttf', 'NotoNaskhArabic[wght].ttf']],
  },
  {
    family: 'Noto Kufi Arabic',
    role: 'arabic-kufi',
    scripts: ['Arab'],
    dir: 'noto-kufi-arabic',
    upstream: 'ofl/notokufiarabic',
    faces: [['NotoKufiArabic-VF.ttf', 'NotoKufiArabic[wght].ttf']],
  },
  {
    family: 'Caveat',
    role: 'handwritten',
    scripts: ['Latn', 'Cyrl'],
    dir: 'caveat',
    upstream: 'ofl/caveat',
    faces: [['Caveat-VF.ttf', 'Caveat[wght].ttf']],
  },
  {
    family: 'STIX Two Math',
    role: 'math',
    scripts: ['Zmth', 'Latn', 'Grek'],
    dir: 'stix-two-math',
    upstream: 'ofl/stixtwomath',
    faces: [['STIXTwoMath-Regular.ttf', 'STIXTwoMath-Regular.ttf']],
  },
  {
    family: 'Noto Sans',
    role: 'fallback',
    scripts: ['Latn', 'Grek', 'Cyrl'],
    dir: 'noto-sans',
    upstream: 'ofl/notosans',
    faces: [['NotoSans-VF.ttf', 'NotoSans[wdth,wght].ttf']],
  },
  {
    family: 'Noto Sans Arabic',
    role: 'fallback',
    scripts: ['Arab'],
    dir: 'noto-sans-arabic',
    upstream: 'ofl/notosansarabic',
    faces: [['NotoSansArabic-VF.ttf', 'NotoSansArabic[wdth,wght].ttf']],
  },
  {
    family: 'Noto Sans Hebrew',
    role: 'fallback',
    scripts: ['Hebr'],
    dir: 'noto-sans-hebrew',
    upstream: 'ofl/notosanshebrew',
    faces: [['NotoSansHebrew-VF.ttf', 'NotoSansHebrew[wdth,wght].ttf']],
  },
  {
    family: 'Noto Sans Devanagari',
    role: 'fallback',
    scripts: ['Deva'],
    dir: 'noto-sans-devanagari',
    upstream: 'ofl/notosansdevanagari',
    faces: [['NotoSansDevanagari-VF.ttf', 'NotoSansDevanagari[wdth,wght].ttf']],
  },
  {
    family: 'Noto Sans Math',
    role: 'fallback',
    scripts: ['Zmth'],
    dir: 'noto-sans-math',
    upstream: 'ofl/notosansmath',
    faces: [['NotoSansMath-Regular.ttf', 'NotoSansMath-Regular.ttf']],
  },
  {
    family: 'Noto Sans Symbols',
    role: 'fallback',
    scripts: ['Zsym'],
    dir: 'noto-sans-symbols',
    upstream: 'ofl/notosanssymbols',
    faces: [['NotoSansSymbols-VF.ttf', 'NotoSansSymbols[wght].ttf']],
  },
  {
    family: 'Noto Sans Symbols 2',
    role: 'fallback',
    scripts: ['Zsym'],
    dir: 'noto-sans-symbols-2',
    upstream: 'ofl/notosanssymbols2',
    faces: [['NotoSansSymbols2-Regular.ttf', 'NotoSansSymbols2-Regular.ttf']],
  },
  {
    family: 'Noto Emoji',
    role: 'fallback',
    scripts: ['Zsye'],
    dir: 'noto-emoji',
    upstream: 'ofl/notoemoji',
    faces: [['NotoEmoji-VF.ttf', 'NotoEmoji[wght].ttf']],
  },
];

const FALLBACK = [
  'Noto Sans',
  'Noto Sans Arabic',
  'Noto Sans Hebrew',
  'Noto Sans Devanagari',
  'Noto Sans Math',
  'Noto Sans Symbols',
  'Noto Sans Symbols 2',
  'Noto Emoji',
];

/** The raw URL of an upstream file, with brackets and commas escaped. */
function url(upstream: string, file: string): string {
  return `${RAW}/${upstream}/${encodeURIComponent(file)}`;
}

function build(): FontManifest {
  let totalBytes = 0;
  const families: ManifestFamily[] = SOURCES.map((s) => {
    const licenseFile = `${s.dir}/OFL.txt`;
    const faces = s.faces.map(([local, upstream]) => {
      const file = `${s.dir}/${local}`;
      const bytes = readFileSync(join(FONTS, file));
      const info = readSfnt(bytes);
      if (info.family !== s.family) throw new Error(`${file} calls its family "${info.family}", not "${s.family}".`);
      totalBytes += bytes.byteLength;
      return {
        file,
        style: info.italic ? ('italic' as const) : ('normal' as const),
        weight: info.weight,
        axes: info.axes,
        bytes: bytes.byteLength,
        sha256: sha256Hex(bytes),
        source: url(s.upstream, upstream),
      };
    });
    return {
      family: s.family,
      role: s.role,
      scripts: s.scripts,
      license: {
        id: 'OFL-1.1' as const,
        file: licenseFile,
        sha256: sha256Hex(readFileSync(join(FONTS, licenseFile))),
        source: url(s.upstream, 'OFL.txt'),
      },
      faces,
    };
  });
  return { version: 1, source: { repository: REPOSITORY, commit: COMMIT }, totalBytes, fallback: FALLBACK, families };
}

async function remote(manifest: FontManifest): Promise<string[]> {
  const problems: string[] = [];
  const files = manifest.families.flatMap((f) => [
    { file: f.license.file, source: f.license.source, sha256: f.license.sha256 },
    ...f.faces.map((face) => ({ file: face.file, source: face.source, sha256: face.sha256 })),
  ]);
  for (const entry of files) {
    const response = await fetch(entry.source);
    if (!response.ok) {
      problems.push(`${entry.file}: ${entry.source} answered ${response.status}`);
      continue;
    }
    const hash = sha256Hex(new Uint8Array(await response.arrayBuffer()));
    if (hash !== entry.sha256) problems.push(`${entry.file}: the source has SHA-256 ${hash}`);
    process.stdout.write(`${hash === entry.sha256 ? 'ok  ' : 'BAD '} ${entry.file}\n`);
  }
  return problems;
}

const [command = 'verify', ...flags] = process.argv.slice(2);
if (command === 'build') {
  const manifest = build();
  writeFileSync(MANIFEST, `${JSON.stringify(manifest, null, 2)}\n`);
  process.stdout.write(`Wrote ${MANIFEST}: ${manifest.families.length} families, ${manifest.totalBytes} bytes.\n`);
} else if (command === 'verify') {
  const manifest = JSON.parse(readFileSync(MANIFEST, 'utf8')) as FontManifest;
  const result = verifyFonts(FONTS, manifest);
  const problems = [...result.problems, ...(flags.includes('--remote') ? await remote(manifest) : [])];
  const faces = manifest.families.reduce((n, f) => n + f.faces.length, 0);
  process.stdout.write(
    `${manifest.families.length} families, ${faces} faces, ${result.files} files, ${(result.totalBytes / 1048576).toFixed(2)} MiB of fonts.\n`,
  );
  for (const problem of problems) process.stderr.write(`problem: ${problem}\n`);
  if (problems.length > 0) process.exit(1);
  process.stdout.write('All fonts match the manifest.\n');
} else {
  process.stderr.write('Usage: node scripts/fonts.ts [verify [--remote] | build]\n');
  process.exit(2);
}
