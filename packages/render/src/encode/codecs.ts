/**
 * Codec presets: which ffmpeg encoder to use for each output codec, with
 * which arguments, in which container. Hardware encoders (NVENC) come first
 * in their codec's list and are used only after detection and a trial (see
 * hardware.ts); the software encoder after them is the fallback.
 */
import { extname } from 'node:path';
import { renderError } from '../errors.ts';

export const CODEC_IDS = [
  'h264',
  'h264-nvenc',
  'hevc',
  'hevc-nvenc',
  'av1',
  'av1-nvenc',
  'vp9',
  'prores',
  'gif',
  'png',
] as const;

export type CodecId = (typeof CODEC_IDS)[number];

export type Container = 'mp4' | 'mov' | 'webm' | 'gif' | 'png';

export type Quality = {
  /** Constant quality: CRF for x264, x265, SVT-AV1 and VP9; CQ for NVENC. Lower is better. */
  crf?: number;
  /** Mathematically lossless output (RGB H.264, lossless VP9): for tests and masters. Software only. */
  lossless?: boolean;
};

export type CodecSpec = {
  id: CodecId;
  container: Container;
  extensions: readonly string[];
  /** Output keeps the alpha channel. */
  alpha: boolean;
  /** Encoders in preference order: hardware first when the codec asks for it, then software. */
  encoders: readonly string[];
  /** The audio codec arguments for this container, or null when it has no audio. */
  audio: ((encoders: ReadonlySet<string>) => string[]) | null;
};

const AAC = (): string[] => ['-c:a', 'aac', '-b:a', '192k'];
const OPUS = (encoders: ReadonlySet<string>): string[] => [
  '-c:a',
  encoders.has('libopus') ? 'libopus' : 'opus',
  '-b:a',
  '128k',
];
const PCM = (): string[] => ['-c:a', 'pcm_s16le'];

export const CODECS: Readonly<Record<CodecId, CodecSpec>> = {
  h264: {
    id: 'h264',
    container: 'mp4',
    extensions: ['.mp4', '.mov', '.m4v'],
    alpha: false,
    encoders: ['libx264'],
    audio: AAC,
  },
  'h264-nvenc': {
    id: 'h264-nvenc',
    container: 'mp4',
    extensions: ['.mp4', '.mov', '.m4v'],
    alpha: false,
    encoders: ['h264_nvenc', 'libx264'],
    audio: AAC,
  },
  hevc: { id: 'hevc', container: 'mp4', extensions: ['.mp4', '.mov'], alpha: false, encoders: ['libx265'], audio: AAC },
  'hevc-nvenc': {
    id: 'hevc-nvenc',
    container: 'mp4',
    extensions: ['.mp4', '.mov'],
    alpha: false,
    encoders: ['hevc_nvenc', 'libx265'],
    audio: AAC,
  },
  av1: {
    id: 'av1',
    container: 'mp4',
    extensions: ['.mp4', '.webm', '.mkv'],
    alpha: false,
    encoders: ['libsvtav1'],
    audio: AAC,
  },
  'av1-nvenc': {
    id: 'av1-nvenc',
    container: 'mp4',
    extensions: ['.mp4', '.webm', '.mkv'],
    alpha: false,
    encoders: ['av1_nvenc', 'libsvtav1'],
    audio: AAC,
  },
  vp9: { id: 'vp9', container: 'webm', extensions: ['.webm'], alpha: true, encoders: ['libvpx-vp9'], audio: OPUS },
  prores: { id: 'prores', container: 'mov', extensions: ['.mov'], alpha: true, encoders: ['prores_ks'], audio: PCM },
  gif: { id: 'gif', container: 'gif', extensions: ['.gif'], alpha: false, encoders: ['gif'], audio: null },
  png: { id: 'png', container: 'png', extensions: ['.png', ''], alpha: true, encoders: ['png'], audio: null },
};

export const HARDWARE_ENCODERS: ReadonlySet<string> = new Set(['h264_nvenc', 'hevc_nvenc', 'av1_nvenc']);

/** The codec a file extension implies when none is given. */
export function codecForOutput(output: string): CodecId {
  const ext = extname(output).toLowerCase();
  if (output.endsWith('/') || ext === '' || ext === '.png') return 'png';
  switch (ext) {
    case '.mp4':
    case '.m4v':
      return 'h264';
    case '.mov':
      return 'prores';
    case '.webm':
      return 'vp9';
    case '.gif':
      return 'gif';
    case '.mkv':
      return 'h264';
    default:
      throw renderError('OMNI_RENDER_BAD_CODEC', `No codec matches the output extension "${ext}".`, {
        details: { output },
      });
  }
}

export function codecSpec(id: string): CodecSpec {
  const spec = (CODECS as Record<string, CodecSpec>)[id];
  if (spec === undefined) {
    throw renderError('OMNI_RENDER_BAD_CODEC', `Unknown codec "${id}". Use one of: ${CODEC_IDS.join(', ')}.`);
  }
  return spec;
}

/** Throws OMNI_RENDER_BAD_CODEC when the output file cannot hold the codec. */
export function checkOutput(spec: CodecSpec, output: string): void {
  const ext = extname(output).toLowerCase();
  if (spec.container === 'png') {
    if (output.endsWith('/') || ext === '' || ext === '.png') return;
    throw renderError('OMNI_RENDER_BAD_CODEC', `PNG frames go to a directory or a name.png pattern, not "${output}".`, {
      details: { codec: spec.id, output },
    });
  }
  if (!spec.extensions.includes(ext)) {
    throw renderError(
      'OMNI_RENDER_BAD_CODEC',
      `Codec ${spec.id} writes ${spec.extensions.join(' or ')} files, not "${ext || output}".`,
      { details: { codec: spec.id, output } },
    );
  }
}

/** RGB to YUV in BT.709 (limited range), tagged so players decode the colors as rendered. */
function yuv(pixFmt: string): string[] {
  return [
    '-vf',
    `scale=out_color_matrix=bt709:out_range=tv:flags=accurate_rnd,format=${pixFmt},` +
      'setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709:range=tv',
    '-color_primaries',
    'bt709',
    '-color_trc',
    'bt709',
    '-colorspace',
    'bt709',
    '-color_range',
    'tv',
  ];
}

/**
 * Video encoder arguments. `chunk` marks closed-GOP chunks that are joined
 * later with the concat demuxer, so every chunk starts with a keyframe and no
 * frame references another chunk.
 */
export function videoArgs(encoder: string, quality: Quality, threads: number | undefined): string[] {
  const crf = (fallback: number): string => String(quality.crf ?? fallback);
  const t = threads === undefined ? [] : ['-threads', String(threads)];
  switch (encoder) {
    case 'libx264':
      // rc-lookahead 20 (medium uses 40) and capped threads keep a 1080p encode under 500 MB (800 to 900 MB by default).
      return [
        '-c:v',
        'libx264',
        '-preset',
        'medium',
        '-crf',
        crf(18),
        '-profile:v',
        'high',
        '-flags',
        '+cgop',
        '-x264-params',
        'rc-lookahead=20',
        ...t,
        ...yuv('yuv420p'),
      ];
    case 'libx264rgb':
      return ['-c:v', 'libx264rgb', '-qp', '0', '-preset', 'veryfast', '-flags', '+cgop', ...t, '-pix_fmt', 'rgb24'];
    case 'h264_nvenc':
      return [
        '-c:v',
        'h264_nvenc',
        '-preset',
        'p5',
        '-tune',
        'hq',
        '-rc',
        'vbr',
        '-cq',
        crf(19),
        '-b:v',
        '0',
        '-profile:v',
        'high',
        ...yuv('yuv420p'),
      ];
    case 'libx265':
      return [
        '-c:v',
        'libx265',
        '-preset',
        'medium',
        '-crf',
        crf(22),
        '-tag:v',
        'hvc1',
        '-x265-params',
        `log-level=error:open-gop=0${quality.lossless === true ? ':lossless=1' : ''}`,
        ...t,
        ...yuv('yuv420p'),
      ];
    case 'hevc_nvenc':
      return [
        '-c:v',
        'hevc_nvenc',
        '-preset',
        'p5',
        '-tune',
        'hq',
        '-rc',
        'vbr',
        '-cq',
        crf(21),
        '-b:v',
        '0',
        '-tag:v',
        'hvc1',
        ...yuv('yuv420p'),
      ];
    case 'libsvtav1':
      return ['-c:v', 'libsvtav1', '-preset', '8', '-crf', crf(32), ...yuv('yuv420p10le')];
    case 'av1_nvenc':
      return ['-c:v', 'av1_nvenc', '-preset', 'p5', '-rc', 'vbr', '-cq', crf(30), '-b:v', '0', ...yuv('yuv420p')];
    case 'libvpx-vp9':
      return [
        '-c:v',
        'libvpx-vp9',
        ...(quality.lossless === true ? ['-lossless', '1'] : ['-crf', crf(32), '-b:v', '0']),
        '-deadline',
        'good',
        '-cpu-used',
        '4',
        '-row-mt',
        '1',
        ...t,
        ...yuv('yuva420p'),
      ];
    case 'prores_ks':
      return [
        '-c:v',
        'prores_ks',
        '-profile:v',
        '4444',
        '-vendor',
        'apl0',
        '-alpha_bits',
        '16',
        ...t,
        ...yuv('yuva444p10le'),
      ];
    case 'png':
      return ['-c:v', 'png', '-pix_fmt', 'rgba'];
    case 'ffv1':
      return ['-c:v', 'ffv1', '-level', '3', '-g', '1', '-slices', '4', '-pix_fmt', 'bgra'];
    default:
      throw renderError('OMNI_RENDER_BAD_CODEC', `No arguments are defined for encoder "${encoder}".`);
  }
}

const ISO_FILES = new Set(['.mp4', '.mov', '.m4v']);

/** Container arguments for an output file: MP4 and MOV files get their index at the front, chunks do not. */
export function containerArgs(output: string, chunk: boolean): string[] {
  if (chunk) return [];
  return ISO_FILES.has(extname(output).toLowerCase()) ? ['-movflags', '+faststart'] : [];
}

/**
 * The audio codec arguments for an output file, or null when the format has
 * no audio: Opus in WebM, PCM next to ProRes, AAC otherwise (MP4, MOV, MKV).
 */
export function audioCodecArgs(spec: CodecSpec, output: string, encoders: ReadonlySet<string>): string[] | null {
  if (spec.audio === null) return null;
  if (extname(output).toLowerCase() === '.webm') return OPUS(encoders);
  return spec.audio(encoders);
}

/** The file extension of closed-GOP chunks for a codec (joined with the concat demuxer). */
export function chunkExtension(spec: CodecSpec, output: string): string {
  if (spec.id === 'gif') return '.mkv';
  if (spec.container === 'mp4') {
    const ext = extname(output).toLowerCase();
    return ext === '.webm' || ext === '.mkv' ? '.mp4' : ext || '.mp4';
  }
  if (spec.container === 'mov') return '.mov';
  return '.webm';
}
