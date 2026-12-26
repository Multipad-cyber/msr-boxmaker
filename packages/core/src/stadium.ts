// A box with straight sides and ends bent round: a stadium, and at its widest
// setting a circle's cousin.
//
// The wall of this box cannot be cut as it stands - plywood will not bend
// across its own board - so it is cut as one long flat strip, full of bend
// cuts where the ends go round, and rolled up. The strip starts at the back's
// left end and comes round to it again, and there it meets itself: dovetails
// on one end, sockets in the other, lying in the wall's own plane, hold it
// shut. The plates carry fingers along the straight stretches, and stop having
// rims where the wall starts to curve.
//
// This box does not go through the assembly solver: apart from those straight
// lines per plate there is no overlap to split into joints. It is laid out
// here instead, each part in the coordinates it is cut in, and the strip
// carries its bends with it so the 3D view can show the box as it will stand.
// The straight walls stay walls of their own as faces of the strip (see
// `Panel.faces`): openings and engravings are placed on those.

import type { AssemblyWarning, Panel, Part, SolvedAssembly } from "./assembly.js";
import { type Rect, type Region, type Vec2, offsetRegions, offsetRegionsRound, orientLoop, rectLoop, regionArea, subtractRegions, unionLoops } from "./geometry.js";
import { gluedRimParts } from "./rim.js";
import { type Bend, type BendCuts, type Wood, bendLength, bendTurn, flexWarning, planFlex } from "./flex.js";
import { bendCutLines } from "./flexShapes.js";
import { fingerCount } from "./joints.js";
import { type BoxParams, type Size3, bottomRaiseOf, brimOf, rimSpec, topBrimOf } from "./box.js";

/** What one wall ring of a stadium box stands like. */
interface Ring {
  /** Outer radius of the round ends, and half their distance apart. */
  R: number;
  /** Where the round ends start: the two tangent lines. */
  cxL: number;
  cxR: number;
  /** Outside faces of the two straight walls. */
  y0: number;
  y1: number;
  /** Middle of the round ends, which is the middle of the box too. */
  capY: number;
  thickness: number;
  /** How high this ring stands. */
  z: [number, number];
}

/** What the builder needs besides the box itself. */
export interface StadiumSettings {
  fingerWidth: number;
  minFingers: number;
  /** How wide the beam burns, mm. */
  kerf: number;
  /** How the bend cuts are chosen, and the wood they are cut in. */
  cuts: BendCuts;
  wood: Wood;
}

/** The body's wall ring: the round ends are half circles on the depth. */
export const bodyRing = (size: Size3, thickness: number): Ring => ({
  R: size.depth / 2,
  cxL: size.depth / 2,
  cxR: size.width - size.depth / 2,
  y0: 0,
  y1: size.depth,
  capY: size.depth / 2,
  thickness,
  z: [0, size.height],
});

/** Straight length between the two tangent points; nil would be a circle. */
export const stadiumStraight = (size: Size3): number => Math.max(0, size.width - size.depth);

/** How long a stadium box's wall is when laid flat: both straight runs, both bent ends. */
export function stadiumWallLength(size: Size3, thickness: number, k: number): number {
  return 2 * stadiumStraight(size) + 2 * bendLength(size.depth / 2, Math.PI, thickness, k);
}

/**
 * How far in the plate's rim has to sit where the wall is bent: the wall's own
 * thickness, plus half a kerf so the bend cuts never nick it.
 */
export const rimInset = (thickness: number, kerf: number): number => thickness + kerf / 2;

/** Part of the plate's rim that follows a bent end of the wall. */
function capArc(cx: number, capY: number, r: number, from: number, to: number): Vec2[] {
  const steps = Math.max(4, Math.ceil((Math.abs(to - from) * r) / 2)); // one point every 2 mm
  return Array.from({ length: steps + 1 }, (_, i) => {
    const a = from + ((to - from) * i) / steps;
    return [cx + r * Math.cos(a), capY + r * Math.sin(a)] as Vec2;
  });
}

/**
 * The rim a plate needs to fit inside a wall ring: straight where the walls are,
 * and round - one wall thickness further in - where the wall is bent, because
 * there it is the wall's inside the plate has to keep up with. Where the two
 * meet the rim steps in by that thickness: that is where the bending starts, and
 * the wall's flat end covers the step.
 */
function rimOutline(ring: Ring, inset: number): Vec2[] {
  const cap = Math.max(ring.R - inset, 0.1);
  const near = ring.capY - cap; // where the arc crosses the tangent line
  const far = ring.capY + cap;
  const { cxL, cxR, y0, y1, capY } = ring;
  const q = Math.PI / 2;
  return [
    [cxL, y0],
    [cxR, y0],
    [cxR, near],
    ...capArc(cxR, capY, cap, -q, q).slice(1),
    [cxR, y1],
    [cxL, y1],
    // Starts where the arc crosses the tangent line, not where the rim does, so
    // this one keeps its own first point: that is the step the wall's flat end
    // covers. The right arc began on the vertex before it and can drop it.
    ...capArc(cxL, capY, cap, q, 3 * q),
  ];
}

/** The ring's true outline from above: straight walls, half circles at the ends. */
function stadiumOutline(ring: Ring): Vec2[] {
  const q = Math.PI / 2;
  return [
    ...capArc(ring.cxR, ring.capY, ring.R, -q, q),
    ...capArc(ring.cxL, ring.capY, ring.R, q, 3 * q),
  ];
}

/** One stretch of a rim joint: where it is, and who has the finger there. */
export interface RimCell {
  from: number;
  to: number;
  /** Whether the plate has this one, or the wall. */
  plate: boolean;
}

/**
 * Fingers along a straight rim, alternating plate and wall, with the plate
 * having the ends: it is what the box stands on, and its rim holds the corner
 * where the wall starts to turn.
 */
export function rimCells(from: number, to: number, fingerWidth: number, minFingers: number): RimCell[] {
  const n = fingerCount(to - from, fingerWidth, minFingers);
  if (n === 0) return [];
  const w = (to - from) / n;
  return Array.from({ length: n }, (_, f) => ({
    from: from + f * w,
    to: f === n - 1 ? to : from + (f + 1) * w,
    plate: f % 2 === 0,
  }));
}

const region = (r: Rect): Region => ({ outer: rectLoop(r), holes: [] });
const cut = (regions: Region[], rects: Rect[]): Region[] => subtractRegions(regions, rects.map(region));
const bounds = (outline: Vec2[]): { u: [number, number]; v: [number, number] } => ({
  u: [Math.min(...outline.map((q) => q[0])), Math.max(...outline.map((q) => q[0]))],
  v: [Math.min(...outline.map((q) => q[1])), Math.max(...outline.map((q) => q[1]))],
});

/** A plate of a stadium box: bottom, top or lid top. */
interface PlateSpec {
  id: string;
  name: string;
  offset: number;
  thickness: number;
  group: string;
  outside: 1 | -1;
  /** How far in the bent ends' rim sits, past the wall's thickness. */
  inset: number;
  /**
   * How far the plate reaches past the walls all round. Past nought it is the
   * box's outline grown by that, and the walls stand on it rather than round it.
   */
  brim?: number;
}

function platePart(plate: PlateSpec, ring: Ring, cells: { front: RimCell[]; back: RimCell[] }): Part {
  const outline = plate.brim && plate.brim > 0
    ? offsetRegions([{ outer: stadiumOutline(ring), holes: [] }], plate.brim)[0].outer
    : rimOutline(ring, plate.inset);
  const { u, v } = bounds(outline);
  const t = ring.thickness;
  let regions: Region[] = [{ outer: outline, holes: [] }];
  // The wall's fingers take their stretch of the rim out of the plate.
  regions = cut(regions, cells.front.filter((c) => !c.plate).map((c) => ({ x0: c.from, y0: ring.y0, x1: c.to, y1: ring.y0 + t })));
  regions = cut(regions, cells.back.filter((c) => !c.plate).map((c) => ({ x0: c.from, y0: ring.y1 - t, x1: c.to, y1: ring.y1 })));
  return {
    panel: {
      id: plate.id, name: plate.name, normal: 2, offset: plate.offset, thickness: plate.thickness,
      uRange: u, vRange: v, outline, priority: 5, group: plate.group, outside: plate.outside,
    },
    regions,
    warnings: [],
  };
}

// ------------------------------------------------------------ the wall strip

/** How wide one dovetail cell is up the seam, in board thicknesses. */
const DOVETAIL_CELL = 2;
/** How deep a dovetail reaches past the seam, in board thicknesses. */
const DOVETAIL_DEPTH = 1.5;
/** How much a dovetail widens towards its tip, each side: what holds the seam shut. */
export const DOVETAIL_FLARE = (15 * Math.PI) / 180;
/** Radius the seam's outside corners are rounded to, in board thicknesses: a lead-in for pressing it shut. */
const SEAM_ROUND = 0.25;
/** Least height of a dovetail cell, mm: below that the seam is a plain butt. */
const MIN_DOVETAIL = 2;

/**
 * How far a seam sits past the end of the bend before it, mm: a board's
 * thickness of flat wall, so the bend cuts can run right to the bend's end and
 * still leave whole wood behind the dovetails.
 */
export const seamSetBack = (thickness: number): number => thickness;

/** How deep the dovetails at the wall's seam reach into the back, mm. */
export const seamDepth = (thickness: number): number => DOVETAIL_DEPTH * thickness;

/**
 * The cells up the seam, z ranges from bottom to top. An odd number of them:
 * the even ones are the room between the tails, the odd ones the tails, so the
 * seam starts and ends between tails and the plates' fingers next to it keep
 * their wood.
 */
export function seamCells(z0: number, z1: number, thickness: number, cell = DOVETAIL_CELL): [number, number][] {
  const span = z1 - z0;
  let m = Math.floor(span / (cell * thickness));
  if (m % 2 === 0) m -= 1;
  m = Math.max(3, m);
  const c = span / m;
  if (c < MIN_DOVETAIL) return [];
  return Array.from({ length: m }, (_, k) => [z0 + k * c, k === m - 1 ? z1 : z0 + (k + 1) * c]);
}

/**
 * One tail, at a seam at u = at, reaching to at + depth and widening by
 * `flare` each side on the way. `back` runs the root back past the seam, for a
 * socket that has to cut clean through the edge.
 */
function tail(at: number, [z0, z1]: [number, number], depth: number, flare: number, back = 0): Vec2[] {
  return [[at - back, z0], [at, z0], [at + depth, z0 - flare], [at + depth, z1 + flare], [at, z1], [at - back, z1]];
}

/**
 * What a strip that closes on itself loses at its seam, as loops to cut away:
 * the strip has to be laid out from `start` to `end + depth`. Past `end` only
 * the tails are left, one on every odd cell; `start` gets a socket for each.
 * `z` is the strip's whole height, so nothing else is left past the seam. A
 * flare of nought makes plain fingers, which hold by the glue alone.
 */
export function seamLoops(
  start: number, end: number, [z0, z1]: [number, number], cells: [number, number][], depth: number, flare: number,
): Vec2[][] {
  const reach = end + depth;
  if (!cells.length) return [rectLoop({ x0: end, y0: z0 - 1, x1: reach + 1, y1: z1 + 1 })];
  const loops: Vec2[][] = [];
  const m = cells.length;
  cells.forEach(([a, b], k) => {
    if (k % 2 === 1) return;
    const lo = k === 0 ? z0 - 1 : a, hi = k === m - 1 ? z1 + 1 : b;
    const tipLo = k === 0 ? lo : a + flare, tipHi = k === m - 1 ? hi : b - flare;
    loops.push([[end, lo], [reach, tipLo], [reach + 1, tipLo], [reach + 1, tipHi], [reach, tipHi], [end, hi]]);
  });
  cells.forEach((z, k) => { if (k % 2 === 1) loops.push(tail(start, z, depth, flare, 1)); });
  return loops;
}

/**
 * Rounds every corner at a strip's seam, both sides alike: the tips of the
 * tails and the mouths of the sockets, and the roots of the tails and the
 * bottoms of the sockets, all to one radius. A rounded tip then seats in a
 * rounded socket bottom as a puzzle piece does, and the rounded mouths lead the
 * tails in, so the seam presses shut without catching. Only the seam's two
 * ends are touched: from `start` and from `end` on, `depth` along, and only
 * as high as the joint's `cells` go.
 */
export function roundSeam(regions: Region[], start: number, end: number, depth: number, cells: [number, number][], thickness: number): Region[] {
  const r = SEAM_ROUND * thickness;
  if (!(r > 0) || !regions.length || !cells.length) return regions;
  // From the middle of the first gap to the middle of the last: every corner
  // of the joint, and none of the strip's own corners at its edges.
  const z0 = (cells[0][0] + cells[0][1]) / 2;
  const z1 = (cells[cells.length - 1][0] + cells[cells.length - 1][1]) / 2;
  // Nothing else: a plate's notch beside the seam keeps its sharp corners.
  const zones: Region[] = [
    region({ x0: start - 1, y0: z0, x1: start + depth + r, y1: z1 }),
    region({ x0: end - r, y0: z0, x1: end + depth + 1, y1: z1 }),
  ];
  const outside = subtractRegions([region({ x0: start - 1e4, y0: z0 - 1e4, x1: end + 1e4, y1: z1 + 1e4 })], zones);
  const inZones = (rs: Region[]) => subtractRegions(rs, outside);
  const loops = (rs: Region[]) => rs.flatMap((q) => [orientLoop(q.outer, true), ...q.holes.map((h) => orientLoop(h, false))]);
  // Outside corners: shrunk and grown back round, so each is rounded and nothing grows.
  const opened = offsetRegionsRound(offsetRegions(regions, -r), r, 0.005);
  // Grown by a hair, so no needle of the old corner is left beside the new edge.
  let out = subtractRegions(regions, offsetRegions(inZones(subtractRegions(regions, opened)), 0.01));
  // Inside corners: grown round and shrunk back round, so each fills in to the same radius.
  const closed = offsetRegionsRound(offsetRegionsRound(out, r, 0.005), -r, 0.005);
  const fill = inZones(subtractRegions(closed, out)).filter((q) => regionArea(q) > 1e-4);
  // Each fill overlaps its corner by a hair (2 µm), so it joins the wood for sure.
  if (fill.length) out = unionLoops([...loops(out), ...loops(offsetRegions(fill, 0.002))]);
  return out;
}

/** Where the wall strip's stretches lie along it, in its own u. */
interface StripLayout {
  /** Where the strip starts: the seam, a little past the back's left tangent point. */
  u0: number;
  /** Where the back ends and the right bend starts. */
  bendA: number;
  /** Where the front starts, after the right bend. */
  front: number;
  /** Where the front ends and the left bend starts. */
  bendB: number;
  /** Where the left bend ends, at the back's left tangent point. */
  bendEnd: number;
  /** Where the strip comes round to the seam again. */
  end: number;
  /** How much strip each bend is cut with. */
  bend: number;
  /** Front x to strip u: u = mirror - x. */
  mirror: number;
}

function stripLayout(ring: Ring, k: number): StripLayout {
  const straight = ring.cxR - ring.cxL;
  const bend = bendLength(ring.R, Math.PI, ring.thickness, k);
  const front = ring.cxR + bend;
  const bendEnd = front + straight + bend;
  // The seam sits a little way along the back, clear of the left bend.
  const back = seamSetBack(ring.thickness);
  return {
    u0: ring.cxL + back, bendA: ring.cxR, front, bendB: front + straight, bendEnd, end: bendEnd + back, bend,
    mirror: front + ring.cxR,
  };
}

/** A straight wall's own panel: what openings and engravings on it are placed on. */
function facePanel(id: string, name: string, ring: Ring, y: number, outside: 1 | -1, group: string): Panel {
  return {
    id, name, normal: 1, offset: y, thickness: ring.thickness,
    uRange: [ring.cxL, ring.cxR], vRange: ring.z, priority: 3, group, outside,
  };
}

/**
 * The whole wall in one strip: the back from its left end, the right end bent
 * round, the front, the left end bent round, and back to where it started. It
 * is cut flat and rolled up, and where it meets itself, at the back's left
 * end, dovetails hold it shut: tails on the strip's far end, sockets in its
 * start. The straight stretches take the plates' fingers like any wall; the
 * bent ones carry the bend cuts.
 *
 * The strip's u runs the way round the box - along the back to the right, as
 * the bent ends did - so its outside is the high side of its normal all the
 * way and both ends bend the same way round.
 */
function stripPart(
  id: string, name: string, ring: Ring, bands: Ring, group: string,
  cells: { front: RimCell[]; back: RimCell[] }, plates: { offset: number; thickness: number }[],
  faces: { front: string; back: string; names: { front: string; back: string } }, s: StadiumSettings,
): Part {
  const t = ring.thickness;
  const L = stripLayout(ring, s.wood.k);
  const [z0, z1] = ring.z;
  const depth = seamDepth(t);
  const flare = depth * Math.tan(DOVETAIL_FLARE);
  const reach = L.end + depth;

  // The seam's dovetails run where both of its sides are wood: up the bent end,
  // between the plates that notch the back next to it.
  const middle = (z0 + z1) / 2;
  let d0 = bands.z[0], d1 = bands.z[1];
  for (const plate of plates) {
    if (plate.offset < middle) d0 = Math.max(d0, plate.offset + plate.thickness);
    else d1 = Math.min(d1, plate.offset);
  }
  const seam = seamCells(d0, d1, t);

  const cuts: Rect[] = [];
  // Where plates reach past the walls the bent ends stand on them, between them.
  for (const [a, b] of [[L.bendA, L.front], [L.bendB, L.bendEnd]]) {
    if (bands.z[0] > z0) cuts.push({ x0: a, y0: z0 - 1, x1: b, y1: bands.z[0] });
    if (bands.z[1] < z1) cuts.push({ x0: a, y0: bands.z[1], x1: b, y1: z1 + 1 });
  }
  // The plates' fingers come through the straight stretches.
  for (const plate of plates) {
    const [p0, p1] = [plate.offset, plate.offset + plate.thickness];
    // The back's start comes round again past the left bend, up to the seam.
    for (const shift of [0, L.bendEnd - ring.cxL])
      for (const c of cells.back.filter((q) => q.plate)) cuts.push({ x0: shift + c.from, y0: p0, x1: shift + c.to, y1: p1 });
    for (const c of cells.front.filter((q) => q.plate)) cuts.push({ x0: L.mirror - c.to, y0: p0, x1: L.mirror - c.from, y1: p1 });
  }
  let regions = cut([region({ x0: L.u0, y0: z0, x1: reach, y1: z1 })], cuts);

  const loops = seamLoops(L.u0, L.end, [z0, z1], seam, depth, flare);
  regions = subtractRegions(regions, loops.map((outer) => ({ outer: orientLoop(outer, true), holes: [] })));
  if (seam.length) regions = roundSeam(regions, L.u0, L.end, depth, seam, t);

  const sweep = bendTurn(1) * Math.PI;
  const bend: Bend[] = [
    { at: L.bendA, length: L.bend, radius: ring.R, sweep },
    { at: L.bendB, length: L.bend, radius: ring.R, sweep },
  ];
  // The cuts keep a board's thickness clear of the seam, so the tails and the
  // sockets have whole wood behind them; set back as the seam is, that leaves
  // both bends cut their whole length.
  const clear = depth + t;
  const stretch: [number, number] = [Math.max(L.bendA, L.u0 + clear), L.front];
  const flexPlan = { ...planFlex(s.cuts, s.wood, ring.R, t, bands.z[1] - bands.z[0]), stretch };
  const bendCuts = [
    ...bendCutLines(...stretch, bands.z[0], bands.z[1], flexPlan.pattern, s.kerf),
    ...bendCutLines(L.bendB, Math.min(L.bendEnd, L.end - t), bands.z[0], bands.z[1], flexPlan.pattern, s.kerf),
  ];
  const panel: Panel = {
    id, name, normal: 1, offset: ring.y1 - t, thickness: t,
    uRange: [L.u0, reach], vRange: ring.z, priority: 3, group, outside: 1,
    bend, bendCuts, flexPlan,
    faces: [
      { panel: facePanel(faces.back, faces.names.back, ring, ring.y1 - t, 1, group), mirror: false, shift: 0 },
      { panel: facePanel(faces.front, faces.names.front, ring, ring.y0, -1, group), mirror: true, shift: L.mirror },
    ],
  };
  return { panel, regions, warnings: [] };
}

/** One wall ring and the plates it carries. */
function run(
  ring: Ring, plates: PlateSpec[], cells: { front: RimCell[]; back: RimCell[] },
  ids: { wall: string; front: string; back: string }, names: { wall: string; front: string; back: string },
  s: StadiumSettings,
): Part[] {
  // Plates that reach past the walls carry the bent ends standing on them,
  // between them, rather than inside the bends.
  let [z0, z1] = ring.z;
  for (const plate of plates.filter((q) => q.brim && q.brim > 0)) {
    if (plate.offset <= z0 + 1e-9) z0 = plate.offset + plate.thickness;
    else z1 = Math.min(z1, plate.offset);
  }
  const bands: Ring = { ...ring, z: [z0, z1] };
  return [
    ...plates.map((plate) => platePart(plate, ring, cells)),
    stripPart(ids.wall, names.wall, ring, bands, plates[0].group, cells, plates,
      { front: ids.front, back: ids.back, names: { front: names.front, back: names.back } }, s),
  ];
}

/**
 * A stadium box, cut. Every part comes back in the coordinates it is cut in;
 * the round ends of the wall carry their bend and their bend cuts with them.
 */
export function stadiumParts(p: BoxParams, size: Size3, s: StadiumSettings): SolvedAssembly {
  const t = p.thickness;
  const ring = bodyRing(size, t.wall);
  const warnings: AssemblyWarning[] = [];

  const cells = {
    front: rimCells(ring.cxL, ring.cxR, s.fingerWidth, s.minFingers),
    back: rimCells(ring.cxL, ring.cxR, s.fingerWidth, s.minFingers),
  };
  const plates: PlateSpec[] = [{
    id: "bottom", name: "Bottom", offset: bottomRaiseOf(p), thickness: t.bottom, group: "body", outside: -1,
    inset: rimInset(t.wall, s.kerf), brim: brimOf(p),
  }];
  if (p.lid === "fixed")
    plates.push({
      id: "top", name: "Top", offset: size.height - t.top, thickness: t.top, group: "body", outside: 1,
      inset: rimInset(t.wall, s.kerf), brim: topBrimOf(p),
    });
  const parts = run(
    ring, plates, cells,
    { wall: "band", front: "front", back: "back" },
    { wall: "Wall", front: "Front", back: "Back" },
    s,
  );

  if (p.lid === "liftoff") {
    // The lid is flat rings glued under a top: an offset of the box's own
    // outline, so nothing has to bend (see rim.ts).
    const outer = stadiumOutline(ring);
    const inner = offsetRegions([{ outer, holes: [] }], -t.wall)[0].outer;
    parts.push(...gluedRimParts(rimSpec(p, outer, inner, size.height)));
  }

  for (const part of parts) {
    if (part.panel.bend && !part.panel.bendCuts?.length) warnings.push({ code: "bendTooSmall", panels: [part.panel.id] });
    const tight = flexWarning(part.panel);
    if (tight) warnings.push(tight);
    if (part.regions.length === 0) { part.warnings.push({ code: "empty", panels: [part.panel.id] }); warnings.push({ code: "empty", panels: [part.panel.id] }); }
    if (part.regions.length > 1) { part.warnings.push({ code: "pieces", panels: [part.panel.id], count: part.regions.length }); warnings.push({ code: "pieces", panels: [part.panel.id], count: part.regions.length }); }
  }
  // A single finger does not interlock with anything, and none at all is worse.
  if (fingerCount(ring.cxR - ring.cxL, s.fingerWidth, 0) < 2) warnings.push({ code: "noFingers", panels: ["bottom", "front"] });
  if (ring.R < t.wall * 2) warnings.push({ code: "bendTooSmall", panels: ["band"] });

  const every: AssemblyWarning[] = [];
  for (const w of warnings)
    if (!every.some((o) => o.code === w.code && o.panels.every((q) => w.panels.includes(q)))) every.push(w);
  return { parts, joints: [], cells: [], warnings: every };
}

/**
 * The panels of a stadium box, as they are cut, and the straight walls'
 * faces on the strip after them: those are what things are placed on.
 */
export const stadiumPanels = (p: BoxParams, size: Size3, s: StadiumSettings): Panel[] =>
  stadiumParts(p, size, s).parts.flatMap((part) => [part.panel, ...(part.panel.faces ?? []).map((f) => f.panel)]);
