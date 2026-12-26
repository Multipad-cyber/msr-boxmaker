// The lid in motion, for the tests: moves a lid's parts the way the 3D view
// moves them, and looks for any of its material landing in another part's.
// A hinged lid turns about its leaf's hinge; a sliding lid comes out over the
// front wall. Not part of the core's API: only the tests use it.

import type { Part, SolvedAssembly } from "../assembly.js";
import { localToWorld, worldToLocal } from "../assembly.js";
import type { BoxParams } from "../box.js";
import { buildBox, chestPivot, isChestLid, isSlidingLid, leafOf, slideMaxTravel } from "../box.js";
import { offsetRegions, pointInRegion } from "../geometry.js";

type Vec3 = [number, number, number];

/** How far a hinged lid opens in the 3D view, degrees. */
export const OPEN_ANGLE = 105;
/** How far out the 3D view draws a sliding lid, as a share of its travel. */
export const SLIDE_OUT = 0.95;

export const solve = (p: BoxParams): SolvedAssembly =>
  buildBox(p, { fingerWidth: p.fingerWidth, minFingers: p.minFingers, fingerOverhang: p.fingerOverhang, kerf: 0 });

/** A part's material as a quick test: its outline's box first, then the outline itself. */
function solid(q: Part, hair: number) {
  const pts = q.regions.flatMap((r) => r.outer);
  const [u0, u1] = [Math.min(...pts.map((p) => p[0])), Math.max(...pts.map((p) => p[0]))];
  const [v0, v1] = [Math.min(...pts.map((p) => p[1])), Math.max(...pts.map((p) => p[1]))];
  const [n0, n1] = [q.panel.offset + hair, q.panel.offset + q.panel.thickness - hair];
  return (w: Vec3): boolean => {
    const [u, v, n] = worldToLocal(q.panel, w);
    if (n < n0 || n > n1 || u < u0 || u > u1 || v < v0 || v > v1) return false;
    return q.regions.some((r) => pointInRegion([u, v], r));
  };
}

/** Whether a world point lies in a part's material, a hair inside its faces. */
export function inside(q: Part, w: Vec3, hair = 0.05): boolean {
  return solid(q, hair)(w);
}

/**
 * Points through a part's material: along its outline, a hair inside it, every
 * `edge` millimetres at three depths, and a coarser grid over the rest. Two
 * boards cannot pass through each other without an edge of one going through
 * the other, so the edges carry the check and the grid only backs it up.
 */
export function samples(q: Part, step = 4, edge = 0.75): Vec3[] {
  const out: Vec3[] = [];
  const loops = q.regions.map((r) => r.outer);
  const us = loops.flat().map((p) => p[0]), vs = loops.flat().map((p) => p[1]);
  const [u0, u1, v0, v1] = [Math.min(...us), Math.max(...us), Math.min(...vs), Math.max(...vs)];
  for (let u = u0 + step / 2; u < u1; u += step)
    for (let v = v0 + step / 2; v < v1; v += step) {
      if (!q.regions.some((r) => pointInRegion([u, v], r))) continue;
      for (const f of [0.2, 0.5, 0.8]) out.push(localToWorld(q.panel, u, v, q.panel.offset + f * q.panel.thickness));
    }
  for (const r of offsetRegions(q.regions, -0.05))
    for (const loop of [r.outer, ...r.holes])
      for (let i = 0; i < loop.length; i++) {
        const [a, b] = [loop[i], loop[(i + 1) % loop.length]];
        const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / edge));
        for (let k = 0; k < n; k++) {
          const [u, v] = [a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n];
          for (const f of [0.05, 0.5, 0.95]) out.push(localToWorld(q.panel, u, v, q.panel.offset + f * q.panel.thickness));
        }
      }
  return out;
}

export type Pivot = ReturnType<typeof chestPivot>;

/** Turns a point about a hinge's axis, the way the lid opens. */
export function turn(w: Vec3, pivot: Pivot, deg: number): Vec3 {
  const a = (pivot.sense * deg * Math.PI) / 180;
  const [c, s] = [Math.cos(a), Math.sin(a)];
  const [x, y, z] = [w[0] - pivot.at[0], w[1] - pivot.at[1], w[2] - pivot.at[2]];
  if (pivot.axis === "x") return [w[0], pivot.at[1] + y * c - z * s, pivot.at[2] + y * s + z * c];
  return [pivot.at[0] + x * c + z * s, w[1], pivot.at[2] - x * s + z * c];
}

/** How a part moves: where a point of it is when the lid is `open` (0 shut, 1 open), and back. */
interface Motion {
  move: (w: Vec3, open: number) => Vec3;
  back: (w: Vec3, open: number) => Vec3;
}

const STILL: Motion = { move: (w) => w, back: (w) => w };

/** Each part's motion; null when the lid does not move. */
function motions(p: BoxParams, s: SolvedAssembly): Map<Part, Motion> | null {
  if (isChestLid(p)) {
    const leaves = new Map<number, Motion>();
    for (const leaf of [0, 1] as const) {
      const pivot = chestPivot(p, leaf);
      leaves.set(leaf, { move: (w, o) => turn(w, pivot, o * OPEN_ANGLE), back: (w, o) => turn(w, pivot, -o * OPEN_ANGLE) });
    }
    return new Map(s.parts.map((q) => [q, q.panel.group === "lid" ? leaves.get(leafOf(q.panel.id))! : STILL]));
  }
  if (isSlidingLid(p)) {
    const travel = slideMaxTravel(p) * SLIDE_OUT;
    const slide: Motion = { move: (w, o) => [w[0], w[1] - o * travel, w[2]], back: (w, o) => [w[0], w[1] + o * travel, w[2]] };
    return new Map(s.parts.map((q) => [q, q.panel.id === "lid-slide" ? slide : STILL]));
  }
  return null;
}

/** One place where moving material lands in other material. */
export interface Hit {
  part: string;
  into: string;
  /** How far open, 0 to 1: degrees or millimetres follow from it. */
  open: number;
  at: Vec3;
}

type Box3 = [Vec3, Vec3];

function boundsOf(pts: Vec3[]): Box3 {
  const lo: Vec3 = [Infinity, Infinity, Infinity], hi: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const w of pts) for (let i = 0; i < 3; i++) { lo[i] = Math.min(lo[i], w[i]); hi[i] = Math.max(hi[i], w[i]); }
  return [lo, hi];
}

/** A box's eight corners: what a box turned or moved stays inside the bounds of. */
function cornersOf([lo, hi]: Box3): Vec3[] {
  return [0, 1, 2, 3, 4, 5, 6, 7].map((k): Vec3 => [k & 1 ? hi[0] : lo[0], k & 2 ? hi[1] : lo[1], k & 4 ? hi[2] : lo[2]]);
}

function overlaps(a: Box3, b: Box3, margin: number): boolean {
  return [0, 1, 2].every((i) => a[0][i] <= b[1][i] + margin && b[0][i] <= a[1][i] + margin);
}

/** The steps a lid is checked at, shut to fully open. */
export const STEPS = [0, 0.02, 0.05, 0.1, 0.2, 0.35, 0.5, 0.65, 0.8, 1];

/**
 * Every pair of parts that run into each other as the lid opens, at the first
 * step they do. Each moving part is checked against what stays put and against
 * the parts that move otherwise (the other leaf of a lid in two), both ways
 * round: its points in the other part, and the other part's points in it.
 */
export function lidHits(p: BoxParams, steps = STEPS): Hit[] {
  const s = solve(p);
  const m = motions(p, s);
  if (!m) return [];
  const parts = s.parts.map((q) => {
    const pts = samples(q);
    return { q, m: m.get(q)!, pts, has: solid(q, 0.05), box: boundsOf(pts) };
  });
  const found = new Map<string, Hit>();
  for (const a of parts)
    for (const b of parts) {
      // Parts that move together, or stay put together, never meet.
      if (a === b || a.m === b.m) continue;
      const pair = [a.q.panel.name, b.q.panel.name].sort().join(" | ");
      for (const open of steps) {
        if (found.has(pair)) break;
        // Where a's points can be, seen from b: nowhere near b, nothing to look at.
        const corners = cornersOf(a.box).map((w) => b.m.back(a.m.move(w, open), open));
        if (!overlaps(boundsOf(corners), b.box, 0.5)) continue;
        for (const w of a.pts) {
          const at = a.m.move(w, open);
          if (b.has(b.m.back(at, open))) {
            found.set(pair, { part: a.q.panel.name, into: b.q.panel.name, open, at });
            break;
          }
        }
      }
    }
  return [...found.values()];
}

/** A hit, said so a failing test names it: which parts, how far open, where. */
export function describeHit(p: BoxParams, h: Hit): string {
  const how = isChestLid(p) ? `${Math.round(h.open * OPEN_ANGLE)}°` : `${(h.open * slideMaxTravel(p) * SLIDE_OUT).toFixed(1)} mm out`;
  return `${h.part} runs into ${h.into} at ${how}, near (${h.at.map((x) => x.toFixed(1)).join(", ")})`;
}

// ---------------------------------------------------------------- the grid
//
// The layouts the motion check runs through: every combination of a few boxes,
// lid settings and divider placements. A layout is a name and its settings.

export type Layout = [string, Partial<BoxParams>];

/** Every combination of the axes' layouts, their names joined and their settings merged. */
export function grid(...axes: Layout[][]): Layout[] {
  return axes.reduce<Layout[]>(
    (acc, axis) => acc.flatMap(([n, a]) => axis.map(([m, b]): Layout => [[n, m].filter(Boolean).join(", "), { ...a, ...b }])),
    [["", {}]],
  );
}

const T = { front: 3, back: 3, left: 3, right: 3, bottom: 3 };

/** Boxes of different proportions and boards. */
export function boxes(base: Partial<BoxParams>, thickness: BoxParams["thickness"]): Layout[] {
  return [
    ["small", { width: 120, depth: 80, height: 60 }],
    ["wide and flat", { width: 200, depth: 150, height: 40 }],
    ["narrow and tall", { width: 80, depth: 200, height: 100 }],
    ["thick boards", { width: 120, depth: 80, height: 60, thickness: { ...thickness, ...Object.fromEntries(Object.keys(thickness).map((k) => [k, 6])) } }],
    ["thin lid on thick walls", { width: 120, depth: 80, height: 60, thickness: { ...thickness, ...Object.fromEntries(Object.keys(T).map((k) => [k, 6])), "lid-top": 3 } }],
  ].map(([n, o]) => [n as string, { ...base, ...(o as Partial<BoxParams>) }]);
}

/**
 * Dividers where they get in a moving lid's way: hard against each wall (a
 * position past the end is clamped to it), and across the middle both ways.
 */
export const DIVIDERS: Layout[] = [
  ["no dividers", { dividers: [] }],
  ["dividers against the front and left walls", { dividers: [{ id: "a", axis: "y", position: 0, thickness: 4 }, { id: "b", axis: "x", position: 0, thickness: 4 }] }],
  ["dividers against the back and right walls", { dividers: [{ id: "a", axis: "y", position: 1e4, thickness: 4 }, { id: "b", axis: "x", position: 1e4, thickness: 4 }] }],
  ["dividers across the middle", { dividers: [{ id: "a", axis: "y", position: 40, thickness: 4 }, { id: "b", axis: "x", position: 50, thickness: 4 }] }],
];
