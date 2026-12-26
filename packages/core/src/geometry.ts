// Basic 2D/3D geometry. All units are millimetres.
// 2D boolean operations and offsetting use Clipper2 (clipper2-ts, BSL-1.0),
// which works on integers internally and is robust for touching edges.

import {
  ClipType, ClipperD, EndType, FillRule, JoinType, PolyTreeD, type PathD, type PathsD, type PolyPathD,
  booleanOpDWithPolyTree, inflatePathsD,
} from "clipper2-ts";

export type Vec2 = [number, number];
export type Vec3 = [number, number, number];
export type Axis = 0 | 1 | 2;

/** Axis-aligned box in 3D. */
export interface Cuboid {
  min: Vec3;
  max: Vec3;
}

/** Axis-aligned rectangle in 2D. */
export interface Rect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/**
 * A connected piece of material: one outer loop (counter-clockwise) and any
 * number of holes (clockwise). Material is always on the left of every loop.
 */
export interface Region {
  outer: Vec2[];
  holes: Vec2[][];
}

export const EPS = 1e-7;
/**
 * Below this area (mm²) a piece of an outline is rounding noise, not material:
 * a sliver a millionth of a millimetre wide, left where two cuts meet exactly.
 * Nothing you could cut or sand is this thin, and counting it as a piece of its
 * own would claim a panel came apart when it did not.
 */
const MIN_SPECK = 1e-4;
/** Decimal places used by Clipper2: 0.0001 mm. */
const PRECISION = 6;

export function intersectCuboids(a: Cuboid, b: Cuboid): Cuboid | null {
  const min: Vec3 = [0, 0, 0];
  const max: Vec3 = [0, 0, 0];
  for (let i = 0; i < 3; i++) {
    min[i] = Math.max(a.min[i], b.min[i]);
    max[i] = Math.min(a.max[i], b.max[i]);
    if (max[i] - min[i] <= EPS) return null;
  }
  return { min, max };
}

export function cuboidVolume(c: Cuboid): number {
  return (c.max[0] - c.min[0]) * (c.max[1] - c.min[1]) * (c.max[2] - c.min[2]);
}

export function signedArea(loop: Vec2[]): number {
  let a = 0;
  for (let i = 0; i < loop.length; i++) {
    const [x0, y0] = loop[i];
    const [x1, y1] = loop[(i + 1) % loop.length];
    a += x0 * y1 - x1 * y0;
  }
  return a / 2;
}

export function regionArea(r: Region): number {
  return signedArea(r.outer) + r.holes.reduce((s, h) => s + signedArea(h), 0);
}

export function loopBounds(loop: Vec2[]): Rect {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of loop) {
    x0 = Math.min(x0, x); y0 = Math.min(y0, y);
    x1 = Math.max(x1, x); y1 = Math.max(y1, y);
  }
  return { x0, y0, x1, y1 };
}

export function pointInLoop([px, py]: Vec2, loop: Vec2[]): boolean {
  let inside = false;
  for (let i = 0, j = loop.length - 1; i < loop.length; j = i++) {
    const [xi, yi] = loop[i];
    const [xj, yj] = loop[j];
    if (yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export function pointInRegion(p: Vec2, r: Region): boolean {
  return pointInLoop(p, r.outer) && !r.holes.some((h) => pointInLoop(p, h));
}

export function rectLoop(r: Rect): Vec2[] {
  return [[r.x0, r.y0], [r.x1, r.y0], [r.x1, r.y1], [r.x0, r.y1]];
}

/** Polygon approximation of a circle, counter-clockwise. */
export function circleLoop(cx: number, cy: number, r: number, segments = 48): Vec2[] {
  const out: Vec2[] = [];
  for (let i = 0; i < segments; i++) {
    const a = (i / segments) * Math.PI * 2;
    out.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
  }
  return out;
}

/** Polygon approximation of an ellipse, counter-clockwise. */
export function ellipseLoop(cx: number, cy: number, rx: number, ry: number, segments = 48): Vec2[] {
  const out: Vec2[] = [];
  for (let i = 0; i < segments; i++) {
    const a = (i / segments) * Math.PI * 2;
    out.push([cx + rx * Math.cos(a), cy + ry * Math.sin(a)]);
  }
  return out;
}

/** Rectangle with rounded corners (e.g. a handle slot), counter-clockwise. */
export function roundedRectLoop(r: Rect, radius: number, segments = 8): Vec2[] {
  const rad = Math.min(radius, (r.x1 - r.x0) / 2, (r.y1 - r.y0) / 2);
  const corners: [number, number, number][] = [
    [r.x1 - rad, r.y0 + rad, -Math.PI / 2],
    [r.x1 - rad, r.y1 - rad, 0],
    [r.x0 + rad, r.y1 - rad, Math.PI / 2],
    [r.x0 + rad, r.y0 + rad, Math.PI],
  ];
  const out: Vec2[] = [];
  for (const [cx, cy, a0] of corners)
    for (let i = 0; i <= segments; i++) {
      const a = a0 + (i / segments) * (Math.PI / 2);
      out.push([cx + rad * Math.cos(a), cy + rad * Math.sin(a)]);
    }
  return out;
}

const toPath = (loop: Vec2[]): PathD => loop.map(([x, y]) => ({ x, y }));
const fromPath = (path: PathD): Vec2[] => path.map((p) => [p.x, p.y] as Vec2);
const regionsToPaths = (regions: Region[]): PathsD => regions.flatMap((r) => [r.outer, ...r.holes].map(toPath));

/**
 * Splits a loop that touches itself at a vertex into simple loops. Clipper2
 * returns two pieces that meet only at a corner as one self-touching loop;
 * physically they are separate parts.
 */
function splitPinches(loop: Vec2[]): Vec2[][] {
  const key = ([x, y]: Vec2) => `${Math.round(x * 1e4)},${Math.round(y * 1e4)}`;
  const seen = new Map<string, number>();
  for (let j = 0; j < loop.length; j++) {
    const k = key(loop[j]);
    const i = seen.get(k);
    if (i !== undefined) {
      return [...splitPinches(loop.slice(i, j)), ...splitPinches([...loop.slice(j), ...loop.slice(0, i)])];
    }
    seen.set(k, j);
  }
  return loop.length >= 3 ? [loop] : [];
}

function treeToRegions(tree: PolyPathD): Region[] {
  const outers: Vec2[][] = [];
  const holes: Vec2[][] = [];
  // Loops keep material on their left, so after splitting, a counter-clockwise
  // piece is an outer outline and a clockwise piece is a hole, whatever loop
  // it came from.
  const add = (loop: Vec2[], isHole: boolean) => {
    for (const piece of splitPinches(orient(loop, !isHole))) {
      const a = signedArea(piece);
      if (Math.abs(a) > EPS) (a > 0 ? outers : holes).push(piece);
    }
  };
  const visit = (node: PolyPathD) => {
    for (let i = 0; i < node.count; i++) {
      const outer = node.child(i);
      add(orient(fromPath(outer.poly ?? []), true), false);
      for (let j = 0; j < outer.count; j++) {
        const hole = outer.child(j);
        add(orient(fromPath(hole.poly ?? []), false), true);
        visit(hole); // islands inside holes
      }
    }
  };
  visit(tree);

  const regions: Region[] = outers.map((o) => ({ outer: orient(o, true), holes: [] }));
  for (const h of holes) {
    const hole = orient(h, false);
    const probe = innerPoint(hole);
    let best: Region | null = null;
    for (const r of regions)
      if (pointInLoop(probe, r.outer) && (!best || signedArea(r.outer) < signedArea(best.outer))) best = r;
    best?.holes.push(hole);
  }
  return regions;
}

/** A point just inside a loop, next to the middle of its first edge. */
function innerPoint(loop: Vec2[]): Vec2 {
  const [ax, ay] = loop[0];
  const [bx, by] = loop[1];
  const len = Math.hypot(bx - ax, by - ay) || 1;
  const step = Math.min(len / 2, 1e-3);
  // Clockwise loop (hole): its inside is to the right of each edge.
  const right = signedArea(loop) < 0 ? 1 : -1;
  return [(ax + bx) / 2 + ((by - ay) / len) * step * right, (ay + by) / 2 - ((bx - ax) / len) * step * right];
}

function orient(loop: Vec2[], ccw: boolean): Vec2[] {
  return signedArea(loop) > 0 === ccw ? loop : [...loop].reverse();
}

function boolean(type: ClipType, subject: Vec2[][], clip: Vec2[][], rule = FillRule.NonZero): Region[] {
  const tree = new PolyTreeD();
  booleanOpDWithPolyTree(type, subject.map(toPath), clip.map(toPath), tree, rule, PRECISION);
  return treeToRegions(tree);
}

/** Loop with the requested orientation. */
export function orientLoop(loop: Vec2[], ccw: boolean): Vec2[] {
  return orient(loop, ccw);
}

/** subject minus the union of all cuts. Loops may have any orientation. */
export function subtractLoops(subject: Vec2[][], cuts: Vec2[][]): Region[] {
  // NonZero needs consistent orientation; normalise everything to CCW.
  return boolean(ClipType.Difference, subject.map((l) => orient(l, true)), cuts.map((l) => orient(l, true)));
}

/** Union of loops under a fill rule (SVG "nonzero" or "evenodd"). */
export function unionLoops(loops: Vec2[][], evenOdd = false): Region[] {
  const tree = new PolyTreeD();
  booleanOpDWithPolyTree(ClipType.Union, loops.map(toPath), null, tree, evenOdd ? FillRule.EvenOdd : FillRule.NonZero, PRECISION);
  return treeToRegions(tree);
}

/** Area covered by both, with even-odd filling on both sides. */
export function intersectLoops(subject: Vec2[][], clip: Vec2[][]): Region[] {
  return boolean(ClipType.Intersection, subject, clip, FillRule.EvenOdd);
}

/** Parts of open polylines inside the clip loops (even-odd). */
export function clipLines(lines: Vec2[][], clip: Vec2[][]): Vec2[][] {
  if (lines.length === 0 || clip.length === 0) return [];
  const c = new ClipperD(PRECISION);
  c.addOpenSubjectPaths(lines.map(toPath));
  c.addClipPaths(clip.map(toPath));
  const closed: PathsD = [];
  const open: PathsD = [];
  c.execute(ClipType.Intersection, FillRule.EvenOdd, closed, open);
  return open.map(fromPath);
}

/**
 * The outline of a part: its base shape, plus the cells it owns that reach
 * past its own edge (long fingers), minus the cells other panels own and its
 * own cut-outs. All loops may have any orientation.
 */
export function assembleRegion(base: Vec2[], fingers: Vec2[][], cuts: Vec2[][]): Region[] {
  const shapes = [base, ...fingers].filter((l) => l.length >= 3);
  let regions = shapes.length > 1
    // NonZero union: everything counter-clockwise so overlapping shapes add up.
    ? unionLoops(shapes.map((l) => orient(l, true)))
    : subtractLoops(shapes, []);
  if (cuts.length > 0) regions = subtractFromRegions(regions, cuts.map((l) => orient(l, true)));
  // A speck of a region - thinner than a hair - is rounding noise where two
  // cuts meet, not a piece of the panel.
  regions = regions.filter((r) => regionArea(r) > MIN_SPECK);
  return cuts.length > 0 ? dropHairlines(regions) : regions;
}

/** Below the rounding the boolean operations work to, and far below anything a laser cuts. */
const HAIRLINE = 1e-5;

/**
 * Closes gaps and drops webs thinner than a hair. A cut worked out from a
 * slanted panel's edge lands on that edge only to the last rounded digit, so it
 * can leave the edge standing a ten-millionth of a millimetre wide - a notch
 * turned into a hole - or part a finger from its panel by as little. Growing by
 * a hair and shrinking back closes the gaps; shrinking and growing back drops
 * the webs. Anything thicker comes back as it was.
 */
function dropHairlines(regions: Region[]): Region[] {
  if (!regions.length) return regions;
  const closed = offsetRegions(offsetRegions(regions, HAIRLINE), -HAIRLINE);
  const opened = offsetRegions(offsetRegions(closed, -HAIRLINE), HAIRLINE);
  return opened.filter((r) => regionArea(r) > MIN_SPECK);
}

/**
 * Regions minus regions. Unlike subtractFromRegions the cut-outs keep their
 * holes, so cutting a panel out of another leaves the other's own holes alone.
 */
export function subtractRegions(subject: Region[], cuts: Region[]): Region[] {
  if (!subject.length || !cuts.length) return subject;
  const loops = (rs: Region[]) => rs.flatMap((r) => [orient(r.outer, true), ...r.holes.map((h) => orient(h, false))]);
  return boolean(ClipType.Difference, loops(subject), loops(cuts));
}

/**
 * Put points along a loop every so often, so a loop that is about to be bent or
 * curved has something to bend between. Keeps the loop's first point where it is.
 */
export function subdivideLoop(loop: Vec2[], every: number): Vec2[] {
  if (loop.length < 2 || every <= 0) return loop;
  const out: Vec2[] = [];
  for (let i = 0; i < loop.length; i++) {
    const a = loop[i];
    const b = loop[(i + 1) % loop.length];
    out.push(a);
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const steps = Math.floor(Math.hypot(dx, dy) / every);
    for (let s = 1; s < steps; s++) out.push([a[0] + (dx * s) / steps, a[1] + (dy * s) / steps]);
  }
  return out;
}

/** Regions minus cut loops; holes in the regions are respected. */
export function subtractFromRegions(regions: Region[], cuts: Vec2[][]): Region[] {
  if (cuts.length === 0) return regions;
  const subject = regions.flatMap((r) => [orient(r.outer, true), ...r.holes.map((h) => orient(h, false))]);
  return boolean(ClipType.Difference, subject, cuts.map((l) => orient(l, true)));
}

/**
 * Concave corners of the material ("inner corners"), with the unit vector
 * pointing diagonally into the material. Loops keep material on their left,
 * so a concave corner is a right turn in any loop.
 */
export function innerCorners(regions: Region[]): { point: Vec2; into: Vec2 }[] {
  const out: { point: Vec2; into: Vec2 }[] = [];
  for (const r of regions)
    for (const loop of [r.outer, ...r.holes]) {
      const n = loop.length;
      for (let i = 0; i < n; i++) {
        const prev = loop[(i - 1 + n) % n], cur = loop[i], next = loop[(i + 1) % n];
        const ax = cur[0] - prev[0], ay = cur[1] - prev[1];
        const bx = next[0] - cur[0], by = next[1] - cur[1];
        const la = Math.hypot(ax, ay), lb = Math.hypot(bx, by);
        if (la < EPS || lb < EPS) continue;
        // Ignore near-straight vertices (e.g. polygonised arcs).
        if ((ax * by - ay * bx) / (la * lb) > -0.1) continue;
        // Left normals point into the material; their sum is the diagonal.
        const ix = -ay / la - by / lb, iy = ax / la + bx / lb;
        const li = Math.hypot(ix, iy);
        if (li < EPS) continue;
        out.push({ point: cur, into: [ix / li, iy / li] });
      }
    }
  return out;
}

/**
 * Dog-bone relief on a part outline: at every inner corner, removes a circle
 * of the tool radius centred one radius from the corner, out in the empty
 * space. That is where a round tool must stand to reach the corner, so the
 * corner gets fully cleared and a mating sharp corner can seat. The circle
 * bites small lobes into the material on both sides of the corner.
 * Apply to the true outline, before any kerf offset.
 */
export function cornerRelief(regions: Region[], radius: number): Region[] {
  if (!(radius > 0)) return regions;
  const segments = Math.min(48, Math.max(12, Math.ceil((2 * Math.PI * radius) / 0.05)));
  const circles = innerCorners(regions).map(({ point, into }) =>
    circleLoop(point[0] - into[0] * radius, point[1] - into[1] * radius, radius, segments),
  );
  return subtractFromRegions(regions, circles);
}

/**
 * Grows material by d (shrinks holes), keeping sharp corners. Used for kerf
 * compensation: the laser removes d on each side of the cut line.
 */
export function offsetRegions(regions: Region[], d: number): Region[] {
  if (d === 0) return regions;
  const grown = inflatePathsD(regionsToPaths(regions), d, JoinType.Miter, EndType.Polygon, 4, PRECISION);
  const tree = new PolyTreeD();
  booleanOpDWithPolyTree(ClipType.Union, grown, null, tree, FillRule.NonZero, PRECISION);
  return treeToRegions(tree);
}

/**
 * Grows material by d, or shrinks it when d is negative, with round corners
 * where it grows: shrinking by r + d and growing back by r rounds every corner
 * to radius r. `step` is the most a round corner's chord may stray, mm.
 */
export function offsetRegionsRound(regions: Region[], d: number, step = 0.05): Region[] {
  if (d === 0) return regions;
  const grown = inflatePathsD(regionsToPaths(regions), d, JoinType.Round, EndType.Polygon, 2, PRECISION, step);
  const tree = new PolyTreeD();
  booleanOpDWithPolyTree(ClipType.Union, grown, null, tree, FillRule.NonZero, PRECISION);
  return treeToRegions(tree);
}

/**
 * Open polylines drawn with a round pen `width` wide: their ends and bends
 * rounded, crossings merged into one area.
 */
export function strokeLines(lines: Vec2[][], width: number, step = 0.05): Region[] {
  const paths = lines.filter((l) => l.length > 1).map(toPath);
  if (paths.length === 0 || !(width > 0)) return [];
  const drawn = inflatePathsD(paths, width / 2, JoinType.Round, EndType.Round, 2, PRECISION, step);
  const tree = new PolyTreeD();
  booleanOpDWithPolyTree(ClipType.Union, drawn, null, tree, FillRule.NonZero, PRECISION);
  return treeToRegions(tree);
}

/** subject minus clip, both as regions. */
export function differenceRegions(subject: Region[], clip: Region[]): Region[] {
  const loops = (rs: Region[]) => rs.flatMap((r) => [r.outer, ...r.holes]);
  return boolean(ClipType.Difference, loops(subject), loops(clip), FillRule.NonZero);
}

// ---------------------------------------------------------------------------
// Prisms
//
// Every panel of a box is a prism: a convex outline in the (x, y) plane,
// extruded along z. A wall is a thin tall prism, a bottom a wide short one,
// and turning a wall by an angle just turns its outline. So one shape covers
// walls, bottoms, lids and tilted dividers alike, and two panels overlap
// wherever their outlines overlap and their heights do.

/** A convex polygon in world (x, y), extruded between two heights. */
export interface Prism {
  /** Convex outline, counter-clockwise, world coordinates. */
  poly: Vec2[];
  /** Bottom and top height. */
  z: [number, number];
}

/** Smallest overlap that still counts as material. */
const MIN_AREA = 1e-5;
const MIN_SPAN = 1e-6;

export function dot3(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

export function cross3(a: Vec3, b: Vec3): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

export function length3(a: Vec3): number {
  return Math.hypot(a[0], a[1], a[2]);
}

/** a scaled by s. */
export function scale3(a: Vec3, s: number): Vec3 {
  return [a[0] * s, a[1] * s, a[2] * s];
}

/** Unit vector along a, or null when a has no length. */
export function normalize3(a: Vec3): Vec3 | null {
  const l = length3(a);
  return l < EPS ? null : [a[0] / l, a[1] / l, a[2] / l];
}

/** Turn around the z axis by yaw radians. The origin stays put. */
export function rotateZ(p: Vec3, yaw: number): Vec3 {
  if (!yaw) return [...p] as Vec3;
  const c = Math.cos(yaw), s = Math.sin(yaw);
  return [p[0] * c - p[1] * s, p[0] * s + p[1] * c, p[2]];
}

/** The same turn for a 2D point. */
export function rotateXY(p: Vec2, yaw: number): Vec2 {
  if (!yaw) return [p[0], p[1]];
  const c = Math.cos(yaw), s = Math.sin(yaw);
  return [p[0] * c - p[1] * s, p[0] * s + p[1] * c];
}

export function prismVolume(p: Prism): number {
  return Math.abs(signedArea(p.poly)) * (p.z[1] - p.z[0]);
}

/** Axis-aligned box around a prism. */
export function prismCuboid(p: Prism): Cuboid {
  const b = loopBounds(p.poly);
  return { min: [b.x0, b.y0, p.z[0]], max: [b.x1, b.y1, p.z[1]] };
}

/** Middle of a prism. */
export function prismCentre(p: Prism): Vec3 {
  const c = prismCuboid(p);
  return [
    (c.min[0] + c.max[0]) / 2,
    (c.min[1] + c.max[1]) / 2,
    (c.min[2] + c.max[2]) / 2,
  ];
}

/** The biggest piece of a boolean result, or null if nothing of note is left. */
function largestOuter(regions: Region[]): Vec2[] | null {
  let best: Vec2[] | null = null;
  let area = MIN_AREA;
  for (const r of regions) {
    const a = Math.abs(signedArea(r.outer));
    if (a > area) {
      area = a;
      best = orient(r.outer, true);
    }
  }
  return best;
}

/** Where two prisms overlap, or null when they don't. Both outlines are convex, so the result is one prism. */
export function intersectPrisms(a: Prism, b: Prism): Prism | null {
  const z0 = Math.max(a.z[0], b.z[0]);
  const z1 = Math.min(a.z[1], b.z[1]);
  if (z1 - z0 <= MIN_SPAN) return null;
  const poly = largestOuter(intersectLoops([a.poly], [b.poly]));
  return poly ? { poly, z: [z0, z1] } : null;
}

/** How far a prism reaches along a unit direction. */
export function prismSpan(p: Prism, dir: Vec3): [number, number] {
  if (Math.abs(dir[2]) >= Math.hypot(dir[0], dir[1])) return [p.z[0], p.z[1]];
  let lo = Infinity, hi = -Infinity;
  for (const [x, y] of p.poly) {
    const s = x * dir[0] + y * dir[1];
    lo = Math.min(lo, s);
    hi = Math.max(hi, s);
  }
  return [lo, hi];
}

/** The band of a prism whose coordinate along dir lies in [s0, s1]. */
export function slicePrism(p: Prism, dir: Vec3, s0: number, s1: number): Prism | null {
  if (s1 - s0 <= MIN_SPAN) return null;
  if (Math.abs(dir[2]) >= Math.hypot(dir[0], dir[1])) {
    const z0 = Math.max(p.z[0], s0), z1 = Math.min(p.z[1], s1);
    return z1 - z0 > MIN_SPAN ? { poly: p.poly, z: [z0, z1] } : null;
  }
  const len = Math.hypot(dir[0], dir[1]);
  const d: Vec2 = [dir[0] / len, dir[1] / len];
  const q: Vec2 = [-d[1], d[0]];
  let reach = 0;
  for (const [x, y] of p.poly) reach = Math.max(reach, Math.abs(x * q[0] + y * q[1]));
  reach += 1;
  const corner = (s: number, r: number): Vec2 => [d[0] * s + q[0] * r, d[1] * s + q[1] * r];
  const band = [corner(s0, -reach), corner(s1, -reach), corner(s1, reach), corner(s0, reach)];
  const poly = largestOuter(intersectLoops([p.poly], [band]));
  return poly ? { poly, z: p.z } : null;
}

/** The part of a convex outline left of the line from a to b (or right of it). */
export function clipHalfPlane(poly: Vec2[], a: Vec2, b: Vec2, keepRight = false): Vec2[] {
  const side = (q: Vec2) => {
    const c = (b[0] - a[0]) * (q[1] - a[1]) - (b[1] - a[1]) * (q[0] - a[0]);
    return keepRight ? -c : c;
  };
  const out: Vec2[] = [];
  for (let k = 0; k < poly.length; k++) {
    const p = poly[k], q = poly[(k + 1) % poly.length];
    const sp = side(p), sq = side(q);
    if (sp >= 0) out.push(p);
    if ((sp > 0 && sq < 0) || (sp < 0 && sq > 0)) {
      const t = sp / (sp - sq);
      out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]);
    }
  }
  return out;
}

/**
 * A convex outline split by a convex counter-clockwise one: the piece inside
 * it, and the pieces outside, each convex. Pieces of no area are dropped.
 */
export function splitConvex(poly: Vec2[], by: Vec2[]): { inside: Vec2[] | null; outside: Vec2[][] } {
  const real = (q: Vec2[]) => q.length >= 3 && Math.abs(signedArea(q)) > MIN_AREA;
  const outside: Vec2[][] = [];
  let rest = poly;
  for (let k = 0; k < by.length && real(rest); k++) {
    const a = by[k], b = by[(k + 1) % by.length];
    const out = clipHalfPlane(rest, a, b, true);
    if (real(out)) outside.push(out);
    rest = clipHalfPlane(rest, a, b);
  }
  return { inside: real(rest) ? rest : null, outside };
}

/**
 * Smallest convex outline around these points, counter-clockwise (monotone
 * chain). Points on a straight run are dropped.
 */
export function convexHull(points: Vec2[]): Vec2[] {
  const pts = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (pts.length < 3) return pts;
  const turn = (o: Vec2, a: Vec2, b: Vec2) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const half = (from: number, to: number, step: number): Vec2[] => {
    const out: Vec2[] = [];
    for (let i = from; i !== to; i += step) {
      while (out.length >= 2 && turn(out[out.length - 2], out[out.length - 1], pts[i]) <= 0) out.pop();
      out.push(pts[i]);
    }
    out.pop(); // the other half starts where this one ends
    return out;
  };
  const hull = [...half(0, pts.length, 1), ...half(pts.length - 1, -1, -1)];
  return hull.length >= 3 ? hull : pts;
}

/**
 * Sweeps a prism along dir by amount: the shape it covers on the way. Used to
 * make fingers longer than the panel they join, so the excess can be sanded off.
 */
export function growPrism(p: Prism, dir: Vec3, amount: number): Prism {
  if (!(amount > 0)) return p;
  if (Math.abs(dir[2]) >= Math.hypot(dir[0], dir[1])) {
    const z: [number, number] = [...p.z];
    if (dir[2] > 0) z[1] += amount;
    else z[0] -= amount;
    return { poly: p.poly, z };
  }
  const len = Math.hypot(dir[0], dir[1]);
  const d: Vec2 = [(dir[0] / len) * amount, (dir[1] / len) * amount];
  // Both shapes are convex, so what the sweep covers is the outline around them.
  return { poly: convexHull([...p.poly, ...p.poly.map(([x, y]) => [x + d[0], y + d[1]] as Vec2)]), z: p.z };
}
