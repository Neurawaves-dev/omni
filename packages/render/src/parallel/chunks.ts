/** Frame ranges and how they split across workers. */
import { renderError } from '../errors.ts';

/** Output frames [start, end). */
export type FrameRange = { start: number; end: number };

/**
 * Split a range into at most `parts` contiguous, non-overlapping chunks that
 * cover it exactly, with sizes that differ by at most one frame.
 */
export function splitRange(range: FrameRange, parts: number): FrameRange[] {
  const total = range.end - range.start;
  if (!(Number.isInteger(parts) && parts >= 1))
    throw renderError('OMNI_RENDER_BAD_OPTIONS', `parts must be a positive integer, got ${parts}.`);
  if (total <= 0) return [];
  const n = Math.min(parts, total);
  const chunks: FrameRange[] = [];
  for (let i = 0; i < n; i++) {
    chunks.push({
      start: range.start + Math.floor((total * i) / n),
      end: range.start + Math.floor((total * (i + 1)) / n),
    });
  }
  return chunks;
}

/**
 * Parse an inclusive "a-b" frame range (or a single frame "a") against a
 * frame count, as half-open [a, b + 1).
 */
export function parseFrameRange(text: string, frameCount: number): FrameRange {
  const match = /^\s*(\d+)\s*(?:-\s*(\d+)\s*)?$/.exec(text);
  if (match === null) {
    throw renderError('OMNI_RENDER_BAD_RANGE', `Frame range "${text}" is not "a-b" or "a".`);
  }
  const start = Number(match[1]);
  const last = match[2] === undefined ? start : Number(match[2]);
  return checkRange({ start, end: last + 1 }, frameCount);
}

/** Throws OMNI_RENDER_BAD_RANGE unless 0 <= start < end <= frameCount. */
export function checkRange(range: FrameRange, frameCount: number): FrameRange {
  const { start, end } = range;
  if (!(Number.isInteger(start) && Number.isInteger(end) && start >= 0 && start < end && end <= frameCount)) {
    throw renderError(
      'OMNI_RENDER_BAD_RANGE',
      `Frames ${start}-${end - 1} are not inside the composition's ${frameCount} frames (0-${frameCount - 1}).`,
      { details: { start, end, frameCount } },
    );
  }
  return range;
}
