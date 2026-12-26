// What bend cuts look like: the styles of flex.ts drawn as the paths the beam
// follows, in a strip's own (u, v) - u along the strip, v up the wall.
//
// Most styles start from the straight lines' staggered pieces (flexLines) and
// change each piece's shape: every line sways alike, so the strips between
// them keep their width, or a piece opens into a slot in its middle. Hex and
// spirals lay out lines of their own. Paths may share a point where cuts meet
// (a slot's two sides, a fork's branches); only an end that stops in the wood
// is a cut end, and only there do holes go.

import type { Rect, Vec2 } from "./geometry.js";
import {
  type CutShape, type CutStyle, type FlexPattern, BONE, HEX, MAX_SLOT, SLOT_STYLES, SPIRAL,
  cutLinePositions, cutShape, flexLines, spiralFits,
} from "./flex.js";

/** One cut: its path, and which of its two ends stop in the wood (not where it meets another cut). */
interface Cut {
  p: Vec2[];
  ends: [boolean, boolean];
}

/** The smallest spacing a style is drawn at, mm. */
const minSpacing = (style: CutStyle | undefined): number => (style === "spiral" || style === "hex" ? 1 : 0.3);

/** How far a pattern's cuts reach to either side of their line, mm. */
export function patternReach(s: FlexPattern): number {
  const S = Math.max(s.distance, minSpacing(s.style));
  const hole = (s.hole ?? 0) / 2;
  switch (s.style) {
    case "spiral":
      return (s.across ?? SPIRAL.diameter * S) / 2;
    case "hex":
      return (s.reach ?? HEX.spread * S) + hole;
    case "lens":
    case "diamond":
      return Math.min(s.amount ?? 0, MAX_SLOT * S) / 2 + hole;
    case "bone":
      return Math.max(Math.min(s.amount ?? 0, MAX_SLOT * S) / 2, Math.min(hole, (BONE.maxBulb / 2) * S));
    case "wave":
    case "zigzag":
    case "steps":
    case "arc":
      return (s.amount ?? 0) / 2 + hole;
    default:
      return hole;
  }
}

/** The styles whose lines sway: laid out as straight lines, and wrapped round where they sway past the ends. */
const SWAY_STYLES: readonly CutStyle[] = ["wave", "zigzag", "steps", "arc"];
const sways = (s: FlexPattern): boolean => SWAY_STYLES.includes(s.style ?? "straight");

/**
 * The stretch swaying lines are laid out on. Where they sway further than
 * half a spacing they wrap round from one end of the pattern to the other,
 * and an even number of lines keeps the lines' stagger alternating across
 * that seam: an odd number loses a line, half a spacing off either end.
 */
function swayStretch(from: number, to: number, s: FlexPattern): [number, number] {
  const S = Math.max(s.distance, 0.3);
  const n = cutLinePositions(from, to, S).length;
  return (s.amount ?? 0) / 2 > S / 2 - 1e-9 && n % 2 === 1 ? [from + S / 2, to - S / 2] : [from, to];
}

/** Where a pattern's lines go along a stretch of strip, as bendCutLines puts them. */
export function bendLinePositions(from: number, to: number, s: FlexPattern): number[] {
  const S = Math.max(s.distance, minSpacing(s.style));
  if (!sways(s)) return cutLinePositions(from, to, S, patternReach(s));
  const [a, b] = swayStretch(from, to, s);
  return cutLinePositions(a, b, S, (s.hole ?? 0) / 2);
}

/**
 * The line spacing that puts `lines` lines on a stretch, or the next number
 * up that the style can have; the widest that does, so they fill the stretch.
 * `at` gives the pattern as it is cut at a spacing: what else it has may depend on it.
 */
export function spacingForLines(from: number, to: number, at: (distance: number) => FlexPattern, lines: number): number {
  const enough = (distance: number) => bendLinePositions(from, to, at(distance)).length >= lines;
  let lo = minSpacing(at(1).style), hi = Math.max(to - from, lo);
  if (!enough(lo)) return lo;
  for (let i = 0; i < 50; i++) {
    const mid = (lo + hi) / 2;
    if (enough(mid)) lo = mid; else hi = mid;
  }
  return lo;
}

/**
 * The bend cuts across a stretch of a strip in the pattern's own style, in
 * the strip's (u, v). `kerf` is the laser's: lines run that far past both
 * edges, and holes are sized with it. `avoid` are patches of the strip that
 * must stay whole - where a tab joins it, say - in (u, v) as x and y: no cut
 * goes into one. Every line still runs, stopped short of them; a slot closes
 * before it gets there, and only a spiral that would reach into one leaves
 * its line out.
 */
export function bendCutLines(
  from: number, to: number, z0: number, z1: number, s: FlexPattern, kerf = 0, avoid: Rect[] = [],
): Vec2[][] {
  if (s.style === "spiral") return spiralLines(from, to, z0, z1, s.distance, kerf, avoid, s);
  const reach = patternReach(s);
  const hole = s.hole ?? 0;
  let cuts: Cut[];
  if (s.style === "hex") cuts = hexLines(from, to, z0, z1, s, kerf, reach);
  else if (sways(s)) {
    // Laid out as straight lines; what sways past one end of the pattern
    // comes back in at the other, so every height is cut alike.
    const [a, b] = swayStretch(from, to, s);
    const at = bendLinePositions(from, to, s), S = Math.max(s.distance, 0.3);
    cuts = flexLines(a, b, z0, z1, s, kerf, hole / 2)
      .flatMap((l) => shapePiece(l, s, z0, z1))
      .flatMap((c) => (at.length ? wrap(c, at[0] - S / 2, at.length * S) : [c]));
  } else {
    // A slot is shortened rather than cut off, so it still closes.
    const slots = SLOT_STYLES.includes(s.style ?? "straight");
    cuts = flexLines(from, to, z0, z1, s, kerf, reach)
      .flatMap((l) => (slots ? shorten(l, avoid, reach) : [l]))
      .flatMap((l) => shapePiece(l, s, z0, z1, kerf));
  }
  cuts = avoid.reduce((all, r) => all.flatMap((c) => outside(c, r)), cuts);
  // Bones carry their round ends in their own outline.
  return cuts.map((c) => (hole > 0 && s.style !== "bone" ? withHoles(c, z0 - kerf, z1 + kerf, hole, kerf) : c.p));
}

/** A straight piece with what lies in any patch to avoid taken out of it, `reach` either side of its line. */
function shorten(l: Vec2[], avoid: Rect[], reach: number): Vec2[][] {
  const u = l[0][0], a = l[0][1], b = l[1][1], up = b > a;
  let parts: [number, number][] = [[Math.min(a, b), Math.max(a, b)]];
  for (const r of avoid) {
    if (u + reach <= r.x0 || u - reach >= r.x1) continue;
    parts = parts.flatMap(([lo, hi]) => [[lo, Math.min(hi, r.y0)], [Math.max(lo, r.y1), hi]] as [number, number][])
      .filter(([lo, hi]) => hi - lo > 1e-6);
  }
  return parts.map(([lo, hi]) => (up ? [[u, lo], [u, hi]] : [[u, hi], [u, lo]]) as Vec2[]);
}

/**
 * A cut with what lies inside a rectangle taken out. Where it is cut short it
 * stops in the wood, so the new ends are cut ends.
 */
function outside(c: Cut, r: Rect): Cut[] {
  const out: Cut[] = [];
  const inRect = (q: Vec2) => q[0] > r.x0 && q[0] < r.x1 && q[1] > r.y0 && q[1] < r.y1;
  let cur: Vec2[] = inRect(c.p[0]) ? [] : [c.p[0]];
  let free = c.ends[0];
  for (let i = 1; i < c.p.length; i++) {
    const p = c.p[i - 1], q = c.p[i];
    // Where the segment runs inside the rectangle (Liang-Barsky).
    let t0 = 0, t1 = 1;
    const d = [q[0] - p[0], q[1] - p[1]];
    for (const [pd, lo, hi, x] of [[d[0], r.x0, r.x1, p[0]], [d[1], r.y0, r.y1, p[1]]] as const) {
      if (Math.abs(pd) < 1e-12) {
        if (x <= lo || x >= hi) { t0 = 1; t1 = 0; }
        continue;
      }
      const ta = (lo - x) / pd, tb = (hi - x) / pd;
      t0 = Math.max(t0, Math.min(ta, tb));
      t1 = Math.min(t1, Math.max(ta, tb));
    }
    if (t1 - t0 <= 1e-9) {
      if (!cur.length) cur = [p];
      cur.push(q);
      continue;
    }
    const at = (t: number): Vec2 => [p[0] + t * d[0], p[1] + t * d[1]];
    if (t0 > 1e-9) {
      if (!cur.length) cur = [p];
      cur.push(at(t0));
    }
    if (cur.length > 1) out.push({ p: cur, ends: [free, true] });
    cur = t1 < 1 - 1e-9 ? [at(t1), q] : [];
    free = true;
  }
  if (cur.length > 1) out.push({ p: cur, ends: [free, c.ends[1]] });
  return out.filter((x) => pathLength(x.p) > 1e-6);
}

// --- Pieces that sway or open --------------------------------------------

/** One straight piece of a line, reshaped in the pattern's style. */
function shapePiece(l: Vec2[], s: FlexPattern, z0: number, z1: number, kerf = 0): Cut[] {
  const style = s.style ?? "straight";
  if (style === "bone") return bone(l, s, z0 - kerf, z1 + kerf, kerf);
  if (SLOT_STYLES.includes(style)) return slot(l, s, style === "lens");
  const way = sway(style, s.amount ?? 0, cutShape(s, z1 - z0).repeat ?? 0, z0, z1);
  if (!way) return [{ p: l, ends: [true, true] }];
  const [u, a] = l[0], b = l[1][1];
  const lo = Math.min(a, b), hi = Math.max(a, b);
  // Every line followed at the same heights, so the lines are copies of one another.
  const grid: number[] = [];
  for (let k = Math.ceil((lo - z0) / way.step); z0 + k * way.step < hi; k++) grid.push(z0 + k * way.step);
  const vs = [lo, hi, ...grid, ...way.corners]
    .filter((v) => v >= lo && v <= hi)
    .sort((x, y) => x - y)
    .filter((v, i, all) => i === 0 || v - all[i - 1] > 1e-6);
  if (b < a) vs.reverse();
  return [{ p: vs.map((v) => [u + way.f(v), v] as Vec2), ends: [true, true] }];
}

/**
 * How a line sways from straight, as a function of v - the same for every
 * line - with how finely to follow it and any corners it has. Waves and steps
 * repeat every L (see cutShape: unless set by hand, fitted to the wall so it
 * starts and ends alike); an arc bows once up the whole wall, centred on its line.
 */
function sway(style: CutStyle, amount: number, L: number, z0: number, z1: number):
  { f: (v: number) => number; step: number; corners: number[] } | null {
  const H = z1 - z0, A = amount / 2;
  if (A <= 0 || H <= 0) return null;
  switch (style) {
    case "wave":
      return { f: (v) => A * Math.sin((2 * Math.PI * (v - z0)) / L), step: L / 32, corners: [] };
    case "zigzag": {
      const corners: number[] = [];
      for (let v = z0 - 0.75 * L; v < z1 + L; v += L / 2) corners.push(v);
      return { f: (v) => ((2 * A) / Math.PI) * Math.asin(Math.sin((2 * Math.PI * (v - z0)) / L)), step: L / 4, corners };
    }
    case "steps": {
      // Flat runs joined by smooth S-bends: a squared-off wave.
      const k = Math.tanh(2);
      return { f: (v) => (A * Math.tanh(2 * Math.cos((2 * Math.PI * (v - z0)) / L))) / k, step: L / 48, corners: [] };
    }
    case "arc":
      return { f: (v) => amount * (Math.sin((Math.PI * (v - z0)) / H) - 0.5), step: H / 48, corners: [] };
    default:
      return null;
  }
}

/**
 * A piece that opens into a slot over the middle of its length (three fifths
 * of it unless set by hand), the slot as wide as the pattern's amount: a lens, curved, or a diamond. The
 * piece is cut as its straight tails and one side of the slot in one path,
 * and the slot's other side as a second path between the same two points.
 */
function slot(l: Vec2[], s: FlexPattern, lens: boolean): Cut[] {
  const [u, a] = l[0], b = l[1][1];
  const S = Math.max(s.distance, 0.3);
  const w = Math.min(s.amount ?? 0, MAX_SLOT * S), len = Math.abs(b - a);
  if (w <= 0 || len < 3) return [{ p: l, ends: [true, true] }];
  const tail = (1 - (s.open ?? 0.6)) / 2;
  const s0 = a + (b - a) * tail, s1 = a + (b - a) * (1 - tail);
  const half = (t: number) => (lens ? (w / 2) * Math.sin(Math.PI * t) : (w / 2) * (1 - Math.abs(2 * t - 1)));
  const n = lens ? 24 : 2;
  const side = (sign: 1 | -1): Vec2[] =>
    Array.from({ length: n + 1 }, (_, i) => [u + sign * half(i / n), s0 + ((s1 - s0) * i) / n] as Vec2);
  const right = side(1);
  right[0] = [u, s0];
  right[n] = [u, s1];
  const left = side(-1);
  left[0] = right[0];
  left[n] = right[n];
  return [
    { p: [[u, a], ...right, [u, b]], ends: [true, true] },
    { p: left, ends: [false, false] },
  ];
}

/**
 * A cut wrapped round a pattern `width` wide that starts at `left`: what lies
 * past one end moves in by the width at the other, split where it crosses.
 * Where it is split it stops in the wood, so both new ends are cut ends.
 */
function wrap(c: Cut, left: number, width: number): Cut[] {
  const k = (q: Vec2) => Math.floor((q[0] - left) / width);
  if (c.p.every((q) => k(q) === 0)) return [c];
  const shift = (q: Vec2, n: number): Vec2 => [q[0] - n * width, q[1]];
  const out: Cut[] = [];
  let n = k(c.p[0]), free = c.ends[0];
  let cur: Vec2[] = [shift(c.p[0], n)];
  for (let i = 1; i < c.p.length; i++) {
    const p = c.p[i - 1], q = c.p[i], nq = k(q);
    while (nq !== n) {
      const step = nq > n ? 1 : -1;
      const x = left + (step > 0 ? n + 1 : n) * width;
      const at: Vec2 = [x, p[1] + ((x - p[0]) / (q[0] - p[0])) * (q[1] - p[1])];
      cur.push(shift(at, n));
      out.push({ p: cur, ends: [free, true] });
      n += step;
      cur = [shift(at, n)];
      free = true;
    }
    cur.push(shift(q, n));
  }
  out.push({ p: cur, ends: [free, c.ends[1]] });
  return out.filter((x) => pathLength(x.p) > 1e-6);
}

/**
 * A piece cut as one slot: a lens as wide as the pattern's amount, pinched
 * into a neck towards each end that stops in the wood, and a round end there
 * as wide as the pattern's hole, kerf included. Where the piece runs out
 * through the wall's edge the slot stays open, as though it went on past it
 * and was cut off at its middle.
 */
function bone(l: Vec2[], s: FlexPattern, lo: number, hi: number, kerf: number): Cut[] {
  const [u, a] = l[0], b = l[1][1];
  const S = Math.max(s.distance, 0.3), len = Math.abs(b - a), d = Math.sign(b - a);
  const w = Math.min(s.amount ?? 0, MAX_SLOT * S) / 2;
  const r = Math.max((Math.min(s.hole ?? 0, BONE.maxBulb * S) - kerf) / 2, 0.05);
  const inside = (v: number) => v > lo + 1e-6 && v < hi - 1e-6;
  const inA = inside(a), inB = inside(b);
  const neck = Math.min(w, r) * (s.neck ?? BONE.neck), gap = BONE.gap * r;
  // The lens starts a little past each round end, a short neck between them;
  // past an edge it goes on as far again, so it is widest at the edge.
  let from = r + gap, to = len - r - gap;
  if (!inA) from = -to;
  if (!inB) to = 2 * len - from;
  if (w <= 0 || to - from < 2 * r + 1) return [{ p: l, ends: [true, true] }];
  const bodyAt = (x: number) => {
    if (x >= from && x <= to) return neck + (w - neck) * Math.sin((Math.PI * (x - from)) / (to - from)) ** 0.8;
    return (inA && x >= r && x < from) || (inB && x > to && x <= len - r) ? neck : 0;
  };
  const endAt = (x: number, c: number) => Math.sqrt(Math.max(r * r - (x - c) * (x - c), 0));
  // Half the slot's width x along it: the lens and the round ends, blended
  // smoothly where they meet.
  const half = (x: number) => {
    const parts = [bodyAt(x), inA ? endAt(x, r) : 0, inB ? endAt(x, len - r) : 0];
    return parts.reduce((sum, p) => sum + p ** 6, 0) ** (1 / 6);
  };
  // Round the ends by angle, along the rest every quarter mm or finer.
  const xs = new Set<number>();
  const fine = Math.min(0.25, r / 3);
  for (let i = 0; i <= 12; i++) {
    const c = r - r * Math.cos((Math.PI / 2) * (i / 12));
    if (inA) xs.add(c);
    if (inB) xs.add(len - c);
  }
  const n = Math.ceil(len / fine);
  for (let i = 0; i <= n; i++) xs.add((len * i) / n);
  const along = [...xs].filter((x) => x >= 0 && x <= len).sort((p, q) => p - q);
  const right = along.map((x) => [u + half(x), a + d * x] as Vec2);
  const left = along.map((x) => [u - half(x), a + d * x] as Vec2);
  // Down one side and back up the other, through the round end between them:
  // closed where both ends stop in the wood, open where one runs out.
  const back = (side: Vec2[]) => [...side].reverse();
  const path = inB ? [...right, ...back(left).slice(1)] : [...back(left), ...right.slice(1)];
  return [{ p: path, ends: [false, false] }];
}

// --- Hex -----------------------------------------------------------------

/**
 * Hex cuts: on every line, pieces whose straight middle forks at both ends
 * into two branches reaching towards the neighbouring lines; neighbouring
 * lines half a step apart, so their forks reach past each other and the wood
 * between two branches running side by side is what twists. Lines in turn
 * have whole pieces at the wall's edges or run out through them.
 */
function hexLines(
  from: number, to: number, z0: number, z1: number, s: FlexPattern, kerf: number, reach: number,
): Cut[] {
  const S = Math.max(s.distance, 1), H = z1 - z0;
  if (H <= 0) return [];
  const shape = cutShape(s, H), n = shape.count!, P = H / n, a = shape.long! / 4, h = shape.reach!;
  const lo = z0 - kerf, hi = z1 + kerf;
  const out: Cut[] = [];
  cutLinePositions(from, to, S, reach).forEach((u, i) => {
    const centres = i % 2 === 0
      ? Array.from({ length: n }, (_, j) => z0 + (j + 0.5) * P)
      : Array.from({ length: n + 1 }, (_, j) => z0 + j * P);
    for (const c of centres) {
      const bot: Vec2 = [u, c - a], top: Vec2 = [u, c + a];
      const piece: Cut[] = [
        { p: [[u - h, c - 2 * a], bot, top, [u + h, c + 2 * a]], ends: [true, true] },
        { p: [bot, [u + h, c - 2 * a]], ends: [false, true] },
        { p: [top, [u - h, c + 2 * a]], ends: [false, true] },
      ];
      for (const q of piece) out.push(...clip(q, lo, hi));
    }
  });
  return out;
}

/** A cut trimmed to lo ≤ v ≤ hi; where it is trimmed, it runs out through the edge. */
function clip(c: Cut, lo: number, hi: number): Cut[] {
  const inside = (q: Vec2) => q[1] >= lo - 1e-9 && q[1] <= hi + 1e-9;
  const at = (p: Vec2, q: Vec2, v: number): Vec2 => {
    const t = (v - p[1]) / (q[1] - p[1]);
    return [p[0] + t * (q[0] - p[0]), v];
  };
  const out: Cut[] = [];
  let cur: Vec2[] = inside(c.p[0]) ? [c.p[0]] : [];
  let free = c.ends[0];
  for (let i = 1; i < c.p.length; i++) {
    const p = c.p[i - 1], q = c.p[i];
    const pin = inside(p), qin = inside(q);
    if (pin && qin) cur.push(q);
    else if (pin) {
      cur.push(at(p, q, q[1] > hi ? hi : lo));
      if (cur.length > 1) out.push({ p: cur, ends: [free, false] });
      cur = [];
    } else if (qin) {
      cur = [at(p, q, p[1] > hi ? hi : lo), q];
      free = false;
    } else if ((p[1] < lo && q[1] > hi) || (p[1] > hi && q[1] < lo)) {
      out.push({ p: [at(p, q, p[1] < lo ? lo : hi), at(p, q, p[1] < lo ? hi : lo)], ends: [false, false] });
    }
  }
  if (cur.length > 1) out.push({ p: cur, ends: [free, c.ends[1]] });
  return out;
}

// --- Holes -----------------------------------------------------------------

/** Points round a circle, about every 0.15 mm, from `start` (radians) all the way round. */
function circle(cx: number, cy: number, r: number, start: number): Vec2[] {
  const n = Math.max(12, Math.ceil((2 * Math.PI * r) / 0.15));
  return Array.from({ length: n + 1 }, (_, i) => {
    const t = start + (2 * Math.PI * i) / n;
    return [cx + r * Math.cos(t), cy + r * Math.sin(t)] as Vec2;
  });
}

const pathLength = (p: Vec2[]): number => p.slice(1).reduce((s, q, i) => s + Math.hypot(q[0] - p[i][0], q[1] - p[i][1]), 0);

/**
 * A cut with a round hole at each end that stops in the wood. The hole's far
 * side lies where the cut would have ended, so it reaches no further; the
 * beam leaves the cut where it meets the hole and goes once round it.
 */
function withHoles(c: Cut, lo: number, hi: number, hole: number, kerf: number): Vec2[] {
  const r = (hole - kerf) / 2;
  const inside = (q: Vec2) => q[1] > lo + 1e-6 && q[1] < hi - 1e-6;
  const capStart = c.ends[0] && inside(c.p[0]), capEnd = c.ends[1] && inside(c.p[c.p.length - 1]);
  const caps = Number(capStart) + Number(capEnd);
  if (r < 0.02 || caps === 0 || pathLength(c.p) < caps * 2 * r + 0.5) return c.p;
  let p = c.p;
  if (capEnd) p = cap(p, r);
  if (capStart) p = cap([...p].reverse(), r).reverse();
  return p;
}

/** The hole at a path's last point: radius r as the beam goes, its far side at that point. */
function cap(p: Vec2[], r: number): Vec2[] {
  const E = p[p.length - 1], B0 = p[p.length - 2];
  const dx = E[0] - B0[0], dy = E[1] - B0[1], len = Math.hypot(dx, dy);
  if (len < 1e-9) return p;
  const C: Vec2 = [E[0] - (dx / len) * r, E[1] - (dy / len) * r];
  const off = (q: Vec2) => Math.hypot(q[0] - C[0], q[1] - C[1]);
  let i = p.length - 1;
  while (i > 0 && off(p[i - 1]) < r) i--;
  if (i === 0) return p;
  // Where the cut enters the hole, between p[i-1] (outside) and p[i].
  const A = p[i - 1], B = p[i];
  const bx = B[0] - A[0], by = B[1] - A[1], ax = A[0] - C[0], ay = A[1] - C[1];
  const qa = bx * bx + by * by, qb = 2 * (ax * bx + ay * by), qc = ax * ax + ay * ay - r * r;
  const t = Math.min(Math.max((-qb - Math.sqrt(Math.max(qb * qb - 4 * qa * qc, 0))) / (2 * qa), 0), 1);
  const N: Vec2 = [A[0] + t * bx, A[1] + t * by];
  const loop = circle(C[0], C[1], r, Math.atan2(N[1] - C[1], N[0] - C[0]));
  loop[0] = loop[loop.length - 1] = N;
  return [...p.slice(0, i), ...loop];
}

// --- Spirals -----------------------------------------------------------------

/**
 * Spiral bend cuts: every line runs from one edge to the other and curls into
 * double spirals on its way, the cut from below winding into a spiral by one
 * arm and the cut above leaving it by the other. Neighbouring lines have their
 * spirals half a step apart; the lines with fewer have one fewer. No cuts if
 * the spirals do not fit up the wall. A line whose spirals would reach into a
 * patch to `avoid` is left out; the others stop short of them.
 */
export function spiralLines(
  from: number, to: number, z0: number, z1: number, spacing: number, kerf = 0, avoid: Rect[] = [], own: CutShape = {},
): Vec2[][] {
  const S = Math.max(spacing, 1), H = z1 - z0;
  if (!spiralFits(H, S, own)) return [];
  const shape = cutShape({ count: own.count, across: own.across, arm: own.arm, distance: S, connection: 0, width: 0, style: "spiral" }, H);
  const n = shape.count!, P = H / n;
  const ro = shape.across! / 2, ri = Math.min(SPIRAL.inner * S, ro / 2);
  const turn = (Math.PI * (ro - ri)) / shape.arm!;
  const rf = SPIRAL.corner;
  // One arm from just past its rounded corner inwards: the cut from below
  // starts at the spiral's bottom (-π/2), the cut above at its top (+π/2).
  const arm = (u: number, v: number, top: boolean): Vec2[] => {
    const pts: Vec2[] = [];
    const start = top ? Math.PI / 2 : -Math.PI / 2;
    for (let phi = rf / ro; ; ) {
      const r = ro - ((ro - ri) * phi) / turn, th = start + phi;
      pts.push([u + r * Math.cos(th), v + r * Math.sin(th)]);
      if (phi >= turn) break;
      // Short enough steps that the chord stays within 0.01 mm of the curve.
      phi = Math.min(turn, phi + Math.min(0.25, 2 * Math.sqrt(0.02 / r)));
    }
    return pts;
  };
  // A rounded corner from `a` to `b` round the corner point `c`.
  const corner = (a: Vec2, c: Vec2, b: Vec2): Vec2[] =>
    Array.from({ length: 7 }, (_, i) => {
      const t = (i + 1) / 8;
      return [
        (1 - t) ** 2 * a[0] + 2 * (1 - t) * t * c[0] + t ** 2 * b[0],
        (1 - t) ** 2 * a[1] + 2 * (1 - t) * t * c[1] + t ** 2 * b[1],
      ] as Vec2;
    });
  const out: Vec2[][] = [];
  cutLinePositions(from, to, S, ro).forEach((u, i) => {
    const centres = i % 2 === 0
      ? Array.from({ length: n }, (_, j) => z0 + (j + 0.5) * P)
      : Array.from({ length: n - 1 }, (_, j) => z0 + (j + 1) * P);
    if (centres.some((c) => avoid.some((r) => u + ro > r.x0 && u - ro < r.x1 && c + ro > r.y0 && c - ro < r.y1))) return;
    const stops = [null, ...centres, null];
    for (let j = 0; j + 1 < stops.length; j++) {
      const below = stops[j], above = stops[j + 1];
      const path: Vec2[] = [];
      if (below === null) path.push([u, z0 - kerf]);
      else {
        const from = arm(u, below, true).reverse();
        path.push(...from, ...corner(from[from.length - 1], [u, below + ro], [u, below + ro + rf]), [u, below + ro + rf]);
      }
      if (above === null) path.push([u, z1 + kerf]);
      else {
        const into = arm(u, above, false);
        path.push([u, above - ro - rf], ...corner([u, above - ro - rf], [u, above - ro], into[0]), ...into);
      }
      out.push(...avoid.reduce((all, r) => all.flatMap((c) => outside(c, r)), [{ p: path, ends: [true, true] } as Cut]).map((c) => c.p));
    }
  });
  return out;
}
