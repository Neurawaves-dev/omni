/**
 * A small reader for OpenType (sfnt) font files: the family name, the
 * OS/2 weight and italic bit, and the variation axes from `fvar`. Enough to
 * check the font manifest and to describe user fonts; shaping and drawing are
 * CanvasKit's job. Browser-safe: no Node modules.
 */

export type FontAxis = {
  /** Four-letter axis tag, for example "wght" or "opsz". */
  tag: string;
  min: number;
  default: number;
  max: number;
};

export type SfntInfo = {
  /** Typographic family name (name ID 16), else the legacy family name (ID 1). */
  family: string;
  /** Typographic subfamily (ID 17), else the legacy subfamily (ID 2). */
  subfamily: string;
  /** OS/2 usWeightClass (400 when there is no OS/2 table). */
  weight: number;
  /** OS/2 fsSelection italic bit, or the head macStyle italic bit. */
  italic: boolean;
  /** Variation axes, empty for static fonts. */
  axes: FontAxis[];
  /** Number of glyphs (maxp). */
  glyphs: number;
};

const TRUETYPE = 0x00010000;
const OTTO = 0x4f54544f;
const TRUE = 0x74727565;

function tagAt(view: DataView, offset: number): string {
  return String.fromCharCode(
    view.getUint8(offset),
    view.getUint8(offset + 1),
    view.getUint8(offset + 2),
    view.getUint8(offset + 3),
  );
}

/** Table offsets by tag. Throws when the bytes are not a single sfnt font. */
function tables(view: DataView): Map<string, { offset: number; length: number }> {
  if (view.byteLength < 12) throw new Error('The data is too short to be a font.');
  const version = view.getUint32(0);
  if (version !== TRUETYPE && version !== OTTO && version !== TRUE) {
    throw new Error(`Not a TrueType or OpenType font (sfnt version 0x${version.toString(16)}).`);
  }
  const count = view.getUint16(4);
  const out = new Map<string, { offset: number; length: number }>();
  for (let i = 0; i < count; i++) {
    const record = 12 + i * 16;
    if (record + 16 > view.byteLength) throw new Error('The font table directory is truncated.');
    const offset = view.getUint32(record + 8);
    const length = view.getUint32(record + 12);
    if (offset + length > view.byteLength) throw new Error(`Font table ${tagAt(view, record)} is truncated.`);
    out.set(tagAt(view, record), { offset, length });
  }
  return out;
}

function utf16be(view: DataView, offset: number, length: number): string {
  let s = '';
  for (let i = 0; i + 1 < length; i += 2) s += String.fromCharCode(view.getUint16(offset + i));
  return s;
}

function latin1(view: DataView, offset: number, length: number): string {
  let s = '';
  for (let i = 0; i < length; i++) s += String.fromCharCode(view.getUint8(offset + i));
  return s;
}

/** Names by ID, preferring Windows Unicode English (US), then any Unicode, then Mac Roman. */
function names(view: DataView, table: { offset: number }): Map<number, string> {
  const base = table.offset;
  const count = view.getUint16(base + 2);
  const storage = base + view.getUint16(base + 4);
  const best = new Map<number, { rank: number; value: string }>();
  for (let i = 0; i < count; i++) {
    const r = base + 6 + i * 12;
    const platform = view.getUint16(r);
    const encoding = view.getUint16(r + 2);
    const language = view.getUint16(r + 4);
    const id = view.getUint16(r + 6);
    const length = view.getUint16(r + 8);
    const offset = storage + view.getUint16(r + 10);
    let rank: number;
    let value: string;
    if (platform === 3 && (encoding === 1 || encoding === 10)) {
      rank = language === 0x409 ? 0 : 1;
      value = utf16be(view, offset, length);
    } else if (platform === 0) {
      rank = 2;
      value = utf16be(view, offset, length);
    } else if (platform === 1 && encoding === 0) {
      rank = 3;
      value = latin1(view, offset, length);
    } else {
      continue;
    }
    const current = best.get(id);
    if (current === undefined || rank < current.rank) best.set(id, { rank, value });
  }
  return new Map([...best].map(([id, entry]) => [id, entry.value]));
}

function fixed(view: DataView, offset: number): number {
  return view.getInt32(offset) / 65536;
}

function axes(view: DataView, table: { offset: number } | undefined): FontAxis[] {
  if (table === undefined) return [];
  const base = table.offset;
  const axesOffset = view.getUint16(base + 4);
  const axisCount = view.getUint16(base + 8);
  const axisSize = view.getUint16(base + 10);
  const out: FontAxis[] = [];
  for (let i = 0; i < axisCount; i++) {
    const r = base + axesOffset + i * axisSize;
    out.push({
      tag: tagAt(view, r),
      min: fixed(view, r + 4),
      default: fixed(view, r + 8),
      max: fixed(view, r + 12),
    });
  }
  return out;
}

/** Read the family, weight, italic bit and variation axes of a font file. */
export function readSfnt(bytes: Uint8Array): SfntInfo {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const t = tables(view);
  const name = t.get('name');
  const named = name === undefined ? new Map<number, string>() : names(view, name);
  const os2 = t.get('OS/2');
  const head = t.get('head');
  const maxp = t.get('maxp');
  const weight = os2 === undefined ? 400 : view.getUint16(os2.offset + 4);
  const italic =
    os2 !== undefined
      ? (view.getUint16(os2.offset + 62) & 1) === 1
      : head !== undefined && (view.getUint16(head.offset + 44) & 2) === 2;
  return {
    family: named.get(16) ?? named.get(1) ?? '',
    subfamily: named.get(17) ?? named.get(2) ?? '',
    weight,
    italic,
    axes: axes(view, t.get('fvar')),
    glyphs: maxp === undefined ? 0 : view.getUint16(maxp.offset + 4),
  };
}
