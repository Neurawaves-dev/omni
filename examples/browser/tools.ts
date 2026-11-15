/** Helpers of the browser parity runner: PNGs, difference images, ffprobe, frame decoding and bit comparison. */
import { execFileSync } from 'node:child_process';
import type { CanvasKit } from '@omni/render';

/** A PNG of unpremultiplied RGBA, encoded with CanvasKit. */
export function png(ck: CanvasKit, rgba: Uint8Array, width: number, height: number): Uint8Array {
  const info = {
    width,
    height,
    colorType: ck.ColorType.RGBA_8888,
    alphaType: ck.AlphaType.Unpremul,
    colorSpace: ck.ColorSpace.SRGB,
  };
  const image = ck.MakeImage(info, rgba, width * 4);
  const bytes = image?.encodeToBytes() ?? null;
  image?.delete();
  if (bytes === null) throw new Error('could not encode a PNG');
  return bytes;
}

/** Eight times the absolute difference, on white: unchanged pixels stay white. */
export function diffImage(a: Uint8Array, b: Uint8Array): Uint8Array {
  const out = new Uint8Array(a.length);
  for (let p = 0; p < a.length; p += 4) {
    for (let c = 0; c < 3; c++) {
      out[p + c] = 255 - Math.min(255, 8 * Math.abs((a[p + c] as number) - (b[p + c] as number)));
    }
    out[p + 3] = 255;
  }
  return out;
}

/** ffprobe's view of a media file, counting decoded frames. */
export function ffprobe(file: string): Record<string, unknown> {
  const entries =
    'stream=index,codec_type,codec_name,profile,width,height,pix_fmt,r_frame_rate,avg_frame_rate,nb_frames,' +
    'nb_read_frames,duration,sample_rate,channels,color_space,color_primaries,color_transfer,color_range' +
    ':format=format_name,duration,size';
  const out = execFileSync('ffprobe', ['-v', 'error', '-count_frames', '-show_entries', entries, '-of', 'json', file], {
    encoding: 'utf8',
  });
  return JSON.parse(out) as Record<string, unknown>;
}

/** Decode one frame of a video file to RGBA with ffmpeg. */
export function decodeFrame(file: string, frame: number, width: number, height: number): Uint8Array {
  const args = ['-v', 'error', '-i', file, '-vf', `select=eq(n\\,${frame})`, '-frames:v', '1'];
  const out = execFileSync('ffmpeg', [...args, '-f', 'rawvideo', '-pix_fmt', 'rgba', '-'], {
    maxBuffer: width * height * 4 + 1024,
  });
  return new Uint8Array(out.buffer, out.byteOffset, out.byteLength);
}

/** Samples whose float32 bits differ between two planar buffers, and the largest difference among them. */
export function compareBits(
  a: readonly Float32Array[],
  b: readonly Float32Array[],
): { differing: number; maxAbs: number; channels: number } {
  let differing = 0;
  let maxAbs = 0;
  const channels = Math.max(a.length, b.length);
  for (let c = 0; c < channels; c++) {
    const x = a[c] ?? new Float32Array();
    const y = b[c] ?? new Float32Array();
    const n = Math.max(x.length, y.length);
    const bx = new Uint32Array(x.slice().buffer);
    const by = new Uint32Array(y.slice().buffer);
    for (let i = 0; i < n; i++) {
      if (bx[i] === by[i]) continue;
      differing++;
      maxAbs = Math.max(maxAbs, Math.abs((x[i] ?? Number.NaN) - (y[i] ?? Number.NaN)) || 0);
    }
  }
  return { differing, maxAbs, channels };
}
