/** Content hashes of audio: BLAKE3 of the interleaved float32 samples, little-endian. */
import { blake3 } from '@noble/hashes/blake3.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { type AudioData, interleave } from './buffer.ts';

const LITTLE_ENDIAN = new Uint8Array(new Uint32Array([1]).buffer)[0] === 1;

/** BLAKE3 (hex) of the mix as interleaved float32 little-endian samples: L0 R0 L1 R1 ... */
export function mixHash(data: AudioData): string {
  const samples = interleave(data);
  let bytes: Uint8Array;
  if (LITTLE_ENDIAN) {
    bytes = new Uint8Array(samples.buffer, samples.byteOffset, samples.byteLength);
  } else {
    bytes = new Uint8Array(samples.length * 4);
    const view = new DataView(bytes.buffer);
    for (let i = 0; i < samples.length; i++) view.setFloat32(i * 4, samples[i] as number, true);
  }
  return bytesToHex(blake3(bytes));
}
