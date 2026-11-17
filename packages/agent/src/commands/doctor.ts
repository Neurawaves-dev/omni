/** `omni doctor`: is this machine ready to render? Each check says what it found and how to fix it. */
import { existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { canvasKitInfo, findFfmpeg, loadCanvasKit } from '@omni/render';
import { FONT_MANIFEST, FONTS_DIR } from '@omni/text';
import { defineCommand } from '../framework/types.ts';

export type DoctorCheck = {
  id: 'node' | 'ffmpeg' | 'encoders' | 'canvaskit' | 'fonts' | 'browser';
  level: 'ok' | 'warn' | 'fail';
  detail: string;
  /** What to do, when the level is warn or fail. */
  fix?: string;
};

const MIN_NODE = [22, 18] as const;

/** Browsers the parity checks can drive, in order of preference (the same list @omni/parity uses). */
const BROWSERS = [
  '/usr/lib/brave-browser/brave',
  '/opt/brave.com/brave/brave',
  '/usr/bin/brave',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
];

function checkNode(): DoctorCheck {
  const [major = 0, minor = 0] = process.versions.node.split('.').map(Number);
  const ok = major > MIN_NODE[0] || (major === MIN_NODE[0] && minor >= MIN_NODE[1]);
  return ok
    ? { id: 'node', level: 'ok', detail: `Node ${process.versions.node} (needs ${MIN_NODE.join('.')} or newer)` }
    : {
        id: 'node',
        level: 'fail',
        detail: `Node ${process.versions.node} is older than ${MIN_NODE.join('.')}`,
        fix: 'Install Node 22.18 or newer: Omni runs TypeScript directly through Node type stripping.',
      };
}

const ENCODERS: [encoder: string, role: string, required: boolean][] = [
  ['libx264', 'h264 (software)', true],
  ['aac', 'AAC audio in MP4', true],
  ['libvpx-vp9', 'VP9 and alpha WebM', false],
  ['libopus', 'Opus audio in WebM', false],
  ['libsvtav1', 'AV1', false],
  ['prores_ks', 'ProRes', false],
  ['h264_nvenc', 'h264 on an NVIDIA GPU', false],
  ['hevc_nvenc', 'hevc on an NVIDIA GPU', false],
];

async function checkFfmpeg(): Promise<DoctorCheck[]> {
  try {
    const ffmpeg = await findFfmpeg();
    const has = (name: string) => ffmpeg.encoders.has(name);
    const missingRequired = ENCODERS.filter(([name, , required]) => required && !has(name));
    const list = ENCODERS.map(([name]) => `${name} ${has(name) ? 'yes' : 'no'}`).join(', ');
    return [
      { id: 'ffmpeg', level: 'ok', detail: `ffmpeg ${ffmpeg.version} at ${ffmpeg.path}` },
      missingRequired.length > 0
        ? {
            id: 'encoders',
            level: 'fail',
            detail: `missing ${missingRequired.map(([n]) => n).join(', ')}; ${list}`,
            fix: 'Install an ffmpeg build with libx264 and AAC (most distribution packages have them).',
          }
        : ENCODERS.some(([name, , required]) => !required && !has(name))
          ? {
              id: 'encoders',
              level: 'ok',
              detail: `${list}. Missing ones only limit the codec choices (hardware encoders fall back to software).`,
            }
          : { id: 'encoders', level: 'ok', detail: list },
    ];
  } catch (error) {
    return [
      {
        id: 'ffmpeg',
        level: 'fail',
        detail: (error as Error).message,
        fix: 'Install ffmpeg and put it on PATH, or set OMNI_FFMPEG to its path.',
      },
    ];
  }
}

async function checkCanvasKit(): Promise<DoctorCheck> {
  try {
    await loadCanvasKit();
    const info = canvasKitInfo();
    if (info === undefined) return { id: 'canvaskit', level: 'ok', detail: 'CanvasKit loaded' };
    const features = Object.entries(info.features)
      .map(([name, on]) => `${name} ${on ? 'yes' : 'no'}`)
      .join(', ');
    return {
      id: 'canvaskit',
      level: Object.values(info.features).every(Boolean) ? 'ok' : 'warn',
      detail: `canvaskit-wasm ${info.version} (${info.build}), ${(info.wasmBytes / 1e6).toFixed(1)} MB, loaded in ${Math.round(info.loadMs)} ms; ${features}`,
      ...(Object.values(info.features).every(Boolean)
        ? {}
        : {
            fix: 'Reinstall with `pnpm install`: Omni needs the full build with Paragraph, Skottie and runtime effects.',
          }),
    };
  } catch (error) {
    return {
      id: 'canvaskit',
      level: 'fail',
      detail: (error as Error).message,
      fix: 'Run `pnpm install` so canvaskit-wasm is present, and use Node 22.18 or newer.',
    };
  }
}

function checkFonts(): DoctorCheck {
  const missing: string[] = [];
  let faces = 0;
  for (const family of FONT_MANIFEST.families) {
    for (const face of family.faces) {
      faces++;
      const path = join(FONTS_DIR, face.file);
      if (!existsSync(path)) missing.push(`${face.file} (missing)`);
      else if (statSync(path).size !== face.bytes) missing.push(`${face.file} (wrong size)`);
    }
  }
  return missing.length === 0
    ? { id: 'fonts', level: 'ok', detail: `${FONT_MANIFEST.families.length} families, ${faces} faces in ${FONTS_DIR}` }
    : {
        id: 'fonts',
        level: 'fail',
        detail: `${missing.length} font files are wrong: ${missing.slice(0, 4).join(', ')}${missing.length > 4 ? ', ...' : ''}`,
        fix: 'Restore packages/text/fonts from git, or run `pnpm -F @omni/text fonts:verify` for the full report.',
      };
}

function checkBrowser(): DoctorCheck {
  const fromEnv = process.env.OMNI_CHROMIUM;
  const found = fromEnv !== undefined && fromEnv !== '' ? fromEnv : BROWSERS.find((path) => existsSync(path));
  return found !== undefined && existsSync(found)
    ? { id: 'browser', level: 'ok', detail: `${found} (for browser parity checks)` }
    : {
        id: 'browser',
        level: 'warn',
        detail: 'no Chromium-based browser found',
        fix: 'Only the browser parity checks need one: install Chromium or set OMNI_CHROMIUM to its path.',
      };
}

export async function runDoctor(): Promise<{ ok: boolean; checks: DoctorCheck[] }> {
  const checks = [checkNode(), ...(await checkFfmpeg()), await checkCanvasKit(), checkFonts(), checkBrowser()];
  return { ok: !checks.some((c) => c.level === 'fail'), checks };
}

export function doctorText(result: { ok: boolean; checks: readonly DoctorCheck[] }): string {
  const lines = result.checks.flatMap((c) => [
    `${c.level.padEnd(4)}  ${c.id.padEnd(9)} ${c.detail}`,
    ...(c.fix === undefined ? [] : [`      fix: ${c.fix}`]),
  ]);
  const fails = result.checks.filter((c) => c.level === 'fail').length;
  lines.push(result.ok ? 'ready to render' : `${fails} check${fails === 1 ? '' : 's'} failed`);
  return `${lines.join('\n')}\n`;
}

export const doctorCommand = defineCommand({
  name: 'doctor',
  summary: 'Check this machine: Node, ffmpeg and encoders, CanvasKit, fonts and a browser for parity.',
  usage: 'omni doctor [--json]',
  details: 'Exit code 1 when a required piece is missing. A missing browser or hardware encoder is only a warning.',
  args: [],
  flags: {},
  run: async ({ print }) => {
    const result = await runDoctor();
    print(result, doctorText(result));
    return result.ok ? 0 : 1;
  },
});
