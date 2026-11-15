/**
 * Term morphs between two TeX expressions. The idea is Manim's
 * TransformMatchingTex (ported, not its code):
 *
 * 1. Terms match by id. A glyph belongs to the innermost term around it whose
 *    id (after `matches` renames) appears in both expressions. Same-id groups
 *    with the same glyphs move glyph by glyph; groups that differ morph as one
 *    shape (@omni/vector's morph).
 * 2. The remaining glyphs match by the longest common subsequence of their
 *    characters, in reading order. A pair with the same outline moves (its
 *    points blend, which is exactly a slide and scale); one whose outline
 *    differs (a delimiter that grew, a rule that stretched) morphs.
 * 3. What is left fades out and in, or shrinks and grows about its center.
 *
 * Progress 0 and 1 give exactly the still pieces of each expression.
 */
import { type Contour, formatContours, type Morph, morph, type Seg } from '@omni/vector';
import { layoutTex, type TexGlyph, type TexLayout } from './layout.ts';
import {
  DECIMALS,
  glyphColor,
  PieceBuilder,
  type Placement,
  placeGlyph,
  placementMatrix,
  staticPieces,
  type TexPiece,
} from './pieces.ts';

export type Unmatched = 'fade' | 'scale';

export type TexMorphOptions = {
  /** Display style (default true). */
  display?: boolean;
  /** What unmatched glyphs do: fade (default) or scale about their center. */
  unmatched?: Unmatched;
  /** Term renames from the first expression to the second: `{ lhs: 'left' }` matches term lhs with term left. */
  matches?: Readonly<Record<string, string>>;
  /** Term colors, as on the tex node. */
  colors?: Readonly<Record<string, string>>;
  /** Font size in pixels per em (default 48) and anchor (default 0.5, 0.5), as on the tex node. */
  size?: number;
  anchorX?: number;
  anchorY?: number;
};

export type TexMorphPair = {
  /** How the pair was found. */
  by: 'id' | 'lcs';
  /** The term id (in the first expression) for id pairs. */
  term: string | null;
  /** Glyph indices in each expression. */
  from: number[];
  to: number[];
  /** move: same outlines, the points slide; morph: the outlines change. */
  mode: 'move' | 'morph';
};

export type TexMorphPlan = {
  from: TexLayout;
  to: TexLayout;
  pairs: TexMorphPair[];
  /** Glyphs of the first expression with no partner. */
  leaving: number[];
  /** Glyphs of the second expression with no partner. */
  arriving: number[];
};

export type TexMorph = ((progress: number) => TexPiece[]) & { readonly plan: TexMorphPlan };

/** The innermost id of a glyph that is shared, or null. */
function sharedTerm(g: TexGlyph, rename: (id: string) => string, shared: ReadonlySet<string>): string | null {
  for (let i = g.ids.length - 1; i >= 0; i--) {
    const name = rename(g.ids[i] as string);
    if (shared.has(name)) return name;
  }
  return null;
}

/** Longest common subsequence of two key lists, as index pairs in order. Ties prefer earlier matches. */
export function lcsPairs(a: readonly string[], b: readonly string[]): [number, number][] {
  const n = a.length;
  const m = b.length;
  const table = new Uint16Array((n + 1) * (m + 1));
  const at = (i: number, j: number): number => table[i * (m + 1) + j] as number;
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      table[i * (m + 1) + j] = a[i] === b[j] ? at(i + 1, j + 1) + 1 : Math.max(at(i + 1, j), at(i, j + 1));
    }
  }
  const out: [number, number][] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      out.push([i, j]);
      i++;
      j++;
    } else if (at(i + 1, j) >= at(i, j + 1)) i++;
    else j++;
  }
  return out;
}

/** Match the glyphs of two layouts. */
export function planTexMorph(
  from: TexLayout,
  to: TexLayout,
  matches: Readonly<Record<string, string>> = {},
): TexMorphPlan {
  const rename = (id: string): string => matches[id] ?? id;
  const fromNames = new Set(from.terms.map(rename));
  const shared = new Set(to.terms.filter((id) => fromNames.has(id)));
  const groups = new Map<string, { from: number[]; to: number[] }>();
  const group = (name: string) => {
    let g = groups.get(name);
    if (g === undefined) {
      g = { from: [], to: [] };
      groups.set(name, g);
    }
    return g;
  };
  const freeFrom: number[] = [];
  const freeTo: number[] = [];
  for (const g of from.glyphs) {
    const name = sharedTerm(g, rename, shared);
    if (name === null) freeFrom.push(g.index);
    else group(name).from.push(g.index);
  }
  for (const g of to.glyphs) {
    const name = sharedTerm(g, (id) => id, shared);
    if (name === null) freeTo.push(g.index);
    else group(name).to.push(g.index);
  }
  const pairs: TexMorphPair[] = [];
  const leaving: number[] = [];
  const arriving: number[] = [];
  const inverse = new Map(Object.entries(matches).map(([a, b]) => [b, a]));
  for (const [name, g] of groups) {
    const term = inverse.get(name) ?? name;
    if (g.from.length === 0 || g.to.length === 0) {
      leaving.push(...g.from);
      arriving.push(...g.to);
      continue;
    }
    const sameKeys =
      g.from.length === g.to.length &&
      g.from.every((i, k) => from.glyphs[i]?.key === to.glyphs[g.to[k] as number]?.key);
    if (sameKeys) {
      g.from.forEach((i, k) => {
        const j = g.to[k] as number;
        pairs.push({ by: 'id', term, from: [i], to: [j], mode: modeOf(from.glyphs[i], to.glyphs[j]) });
      });
    } else {
      pairs.push({ by: 'id', term, from: g.from, to: g.to, mode: 'morph' });
    }
  }
  const keysFrom = freeFrom.map((i) => (from.glyphs[i] as TexGlyph).key);
  const keysTo = freeTo.map((j) => (to.glyphs[j] as TexGlyph).key);
  const matchedFrom = new Set<number>();
  const matchedTo = new Set<number>();
  for (const [a, b] of lcsPairs(keysFrom, keysTo)) {
    const i = freeFrom[a] as number;
    const j = freeTo[b] as number;
    matchedFrom.add(i);
    matchedTo.add(j);
    pairs.push({ by: 'lcs', term: null, from: [i], to: [j], mode: modeOf(from.glyphs[i], to.glyphs[j]) });
  }
  for (const i of freeFrom) if (!matchedFrom.has(i)) leaving.push(i);
  for (const j of freeTo) if (!matchedTo.has(j)) arriving.push(j);
  pairs.sort((p, q) => (p.from[0] as number) - (q.from[0] as number));
  leaving.sort((p, q) => p - q);
  arriving.sort((p, q) => p - q);
  return { from, to, pairs, leaving, arriving };
}

const modeOf = (a: TexGlyph | undefined, b: TexGlyph | undefined): 'move' | 'morph' =>
  a !== undefined &&
  b !== undefined &&
  a.shape === b.shape &&
  a.contours.length === b.contours.length &&
  a.contours.every((c, i) => c.segs.length === b.contours[i]?.segs.length)
    ? 'move'
    : 'morph';

/** Blend two contour lists of the same structure point by point. */
function blendContours(a: readonly Contour[], b: readonly Contour[], u: number): Contour[] {
  return a.map((ca, i) => {
    const cb = b[i] as Contour;
    return {
      closed: ca.closed,
      segs: ca.segs.map((s, k) => {
        const t = cb.segs[k] as Seg;
        const out = new Array<number>(8) as Seg;
        for (let q = 0; q < 8; q++) out[q] = (s[q] as number) + ((t[q] as number) - (s[q] as number)) * u;
        return out;
      }),
    };
  });
}

/** Contours scaled by f about the center of their bounds. */
function scaleAbout(contours: readonly Contour[], g: TexGlyph, m: readonly number[], f: number): Contour[] {
  const cx = (m[0] as number) * ((g.bounds[0] + g.bounds[2]) / 2) + (m[4] as number);
  const cy = (m[3] as number) * ((g.bounds[1] + g.bounds[3]) / 2) + (m[5] as number);
  return contours.map((c) => ({
    closed: c.closed,
    segs: c.segs.map((s) => s.map((v, q) => (q % 2 === 0 ? cx + (v - cx) * f : cy + (v - cy) * f)) as Seg),
  }));
}

const mergedPath = (glyphs: readonly TexGlyph[], m: Parameters<typeof placeGlyph>[1]): string =>
  formatContours(
    glyphs.flatMap((g) => placeGlyph(g, m)),
    DECIMALS,
  );

/** A morph between two TeX expressions: call it with progress 0..1 to get the pieces to draw. */
export function morphTex(fromTex: string, toTex: string, options: TexMorphOptions = {}): TexMorph {
  const display = options.display ?? true;
  const plan = planTexMorph(layoutTex(fromTex, display), layoutTex(toTex, display), options.matches ?? {});
  return morphPlan(plan, {
    size: options.size ?? 48,
    anchorX: options.anchorX ?? 0.5,
    anchorY: options.anchorY ?? 0.5,
    unmatched: options.unmatched ?? 'fade',
    colors: options.colors ?? {},
  });
}

/** The morph of a plan at a placement. */
export function morphPlan(
  plan: TexMorphPlan,
  options: Placement & { unmatched: Unmatched; colors: Readonly<Record<string, string>> },
): TexMorph {
  const { from, to } = plan;
  const { colors, unmatched } = options;
  const ma = placementMatrix(from, options);
  const mb = placementMatrix(to, options);
  const placedA = from.glyphs.map((g) => placeGlyph(g, ma));
  const placedB = to.glyphs.map((g) => placeGlyph(g, mb));
  // Group morphs and outline-changing pairs are prepared once (vector's morph aligns the contours).
  const morphs = new Map<TexMorphPair, Morph>();
  for (const pair of plan.pairs) {
    if (pair.mode !== 'morph') continue;
    const a = mergedPath(
      pair.from.map((i) => from.glyphs[i] as TexGlyph),
      ma,
    );
    const b = mergedPath(
      pair.to.map((j) => to.glyphs[j] as TexGlyph),
      mb,
    );
    morphs.set(pair, morph(a, b, { decimals: DECIMALS }));
  }
  const fn = (progress: number): TexPiece[] => {
    if (!(progress > 0)) return staticPieces(from, options, colors);
    if (progress >= 1) return staticPieces(to, options, colors);
    const u = progress;
    const builder = new PieceBuilder();
    for (const pair of plan.pairs) {
      const ga = from.glyphs[pair.from[0] as number] as TexGlyph;
      const gb = to.glyphs[pair.to[0] as number] as TexGlyph;
      const ca = glyphColor(ga, colors);
      const cb = glyphColor(gb, colors);
      const m = morphs.get(pair);
      if (m === undefined) {
        builder.add(blendContours(placedA[ga.index] as Contour[], placedB[gb.index] as Contour[], u), ca, cb, u, 1);
      } else {
        builder.addPath(m(u), ca, cb, u, 1);
      }
    }
    for (const i of plan.leaving) {
      const g = from.glyphs[i] as TexGlyph;
      const c = glyphColor(g, colors);
      const placed = placedA[i] as Contour[];
      if (unmatched === 'fade') builder.add(placed, c, c, 0, 1 - u);
      else if (u < 1) builder.add(scaleAbout(placed, g, ma, 1 - u), c, c, 0, 1);
    }
    for (const j of plan.arriving) {
      const g = to.glyphs[j] as TexGlyph;
      const c = glyphColor(g, colors);
      const placed = placedB[j] as Contour[];
      if (unmatched === 'fade') builder.add(placed, c, c, 0, u);
      else builder.add(scaleAbout(placed, g, mb, u), c, c, 0, 1);
    }
    return builder.pieces();
  };
  return Object.assign(fn, { plan });
}
