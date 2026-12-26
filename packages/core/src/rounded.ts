// A box with rounded corners: a rectangle or a regular polygon whose walls go
// round its corners in a bend instead of meeting in a finger joint.
//
// It is the stadium's way of building (stadium.ts) taken round any number of
// sides. The wall is cut flat - straight stretches for the sides, bend cuts
// where it goes round a corner - and rolled up. It comes in one of two ways:
//
// - pieces: one piece per corner, each a whole side and the bend after it.
//   They are all alike on a regular polygon, and short enough for a small
//   sheet. Each piece's far end carries dovetails, its start the sockets for
//   the piece before it, so the ring closes piece by piece.
// - strip: the whole wall in one, meeting itself once, as the stadium's does.
//
// Either way a seam lies where a side starts, right after a bend, so the flat
// face of every side stays whole for openings and patterns. The plates carry
// fingers along the straight stretches only and step in to follow the inside
// of each bend. Like the stadium, this is laid out here rather than solved.

import type { AssemblyWarning, Panel, Part, SolvedAssembly } from "./assembly.js";
import { type Rect, type Region, type Vec2, offsetRegions, orientLoop, rectLoop, subtractRegions } from "./geometry.js";
import { type Bend, type BendCuts, type Wood, bendLength, bendTurn, flexWarning, planFlex } from "./flex.js";
import { bendCutLines } from "./flexShapes.js";
import { fingerCount } from "./joints.js";
import { gluedRimParts } from "./rim.js";
import {
  DOVETAIL_FLARE, type RimCell, rimCells, rimInset, roundSeam, seamCells, seamDepth, seamLoops, seamSetBack,
} from "./stadium.js";
import type { GluedRim } from "./rim.js";

/** One straight side of the box, seen from above. */
export interface RoundedSide {
  /** The wall that stands on it: what openings and patterns are placed on. */
  id: string;
  name: string;
  /** Direction it faces, radians, counter-clockwise from +x. */
  angle: number;
  /** Distance of its outer face from the middle, mm. */
  apothem: number;
}

/** What the builder needs to know about the box. */
export interface RoundedSpec {
  /** Middle of the box in model (x, y). */
  centre: Vec2;
  /** Its sides, counter-clockwise, the first facing the front. */
  sides: RoundedSide[];
  /** Radius of every corner, on the walls' outside, mm. */
  radius: number;
  /** Which side the strip starts from: its seam lies where that side starts. */
  stripStart: number;
  /** Walls in one piece per corner, or one strip all round. */
  pieces: "corners" | "strip";
  height: number;
  wall: number;
  bottom: { offset: number; thickness: number; brim: number };
  /**
   * A top jointed to the walls. With `ring` it is a frame: the middle cut
   * out, leaving a band that wide from the walls' outside, which holds the
   * bent walls in shape at the top as the bottom does below.
   */
  top?: { offset: number; thickness: number; brim: number; ring?: number };
  /** A lift-off lid, as glued rings: all but the outlines, which come from here. */
  lid?: (outer: Vec2[], inner: Vec2[]) => GluedRim;
}

export interface RoundedSettings {
  fingerWidth: number;
  minFingers: number;
  kerf: number;
  /** How the bend cuts are chosen, and the wood they are cut in. */
  cuts: BendCuts;
  wood: Wood;
}

const dot = (a: Vec2, b: Vec2) => a[0] * b[0] + a[1] * b[1];
const add = (a: Vec2, b: Vec2, k = 1): Vec2 => [a[0] + b[0] * k, a[1] + b[1] * k];
const dir = (a: number): Vec2 => [Math.cos(a), Math.sin(a)];

/** A side worked out: where its straight stretch runs, and the corner after it. */
interface SideGeom {
  side: RoundedSide;
  out: Vec2;
  along: Vec2;
  /** Where the straight stretch starts and ends, on the outer face. */
  start: Vec2;
  end: Vec2;
  /** Its length. */
  length: number;
  /** The corner after it: its middle, and how far it turns. */
  centre: Vec2;
  turn: number;
}

/** Where two lines x·n1 = d1 and x·n2 = d2 cross. */
function cross(n1: Vec2, d1: number, n2: Vec2, d2: number): Vec2 {
  const det = n1[0] * n2[1] - n1[1] * n2[0];
  return [(d1 * n2[1] - d2 * n1[1]) / det, (n1[0] * d2 - n2[0] * d1) / det];
}

/** Every side's stretch and corner, for corners of radius R. */
export function roundedGeometry(spec: Pick<RoundedSpec, "centre" | "sides" | "radius">): SideGeom[] {
  const { centre: c, sides, radius: R } = spec;
  const n = sides.length;
  const lines = sides.map((s) => ({ out: dir(s.angle), d: dot(c, dir(s.angle)) + s.apothem }));
  // A corner's middle is R in from both faces it joins.
  const centres = sides.map((_, i) => {
    const a = lines[i], b = lines[(i + 1) % n];
    return cross(a.out, a.d - R, b.out, b.d - R);
  });
  return sides.map((side, i) => {
    const out = lines[i].out;
    const along: Vec2 = [-out[1], out[0]];
    const start = add(centres[(i - 1 + n) % n], out, R);
    const end = add(centres[i], out, R);
    let turn = sides[(i + 1) % n].angle - side.angle;
    while (turn <= 0) turn += 2 * Math.PI;
    while (turn > 2 * Math.PI) turn -= 2 * Math.PI;
    return { side, out, along, start, end, length: dot(end, along) - dot(start, along), centre: centres[i], turn };
  });
}

/** Points along an arc, one every 3° or so: smooth enough to cut. */
function arc(c: Vec2, r: number, from: number, sweep: number): Vec2[] {
  const steps = Math.max(4, Math.ceil(Math.abs(sweep) / ((3 * Math.PI) / 180)));
  return Array.from({ length: steps + 1 }, (_, k) => add(c, dir(from + (sweep * k) / steps), r));
}

/** The box's true outline from above: straight sides, round corners, counter-clockwise. */
export function roundedOutline(geo: SideGeom[], R: number): Vec2[] {
  return geo.flatMap((g) => [g.start, ...arc(g.centre, R, g.side.angle, g.turn).slice(0, -1)]);
}

/**
 * The rim a plate needs: on the outer face along the sides, where the walls'
 * fingers interlock with it, and round the inside of each bend, `inset` in
 * from the outside, stepping in where the bend starts.
 */
function rimOutline(geo: SideGeom[], R: number, inset: number): Vec2[] {
  const r = Math.max(R - inset, 0.1);
  return geo.flatMap((g) => [g.start, g.end, ...arc(g.centre, r, g.side.angle, g.turn)]);
}

/** A plate's fingers along every side: who has which stretch of its rim. */
const sideCells = (geo: SideGeom[], s: RoundedSettings): RimCell[][] =>
  geo.map((g) => rimCells(0, g.length, s.fingerWidth, s.minFingers));

interface PlateSpec {
  id: string; name: string; offset: number; thickness: number; outside: 1 | -1; brim: number;
  /** Cut out the middle, leaving a band this wide from the walls' outside, mm. */
  ring?: number;
}

/** Least corner radius of a frame's cut-out, mm, where the box's corners are tighter than its band. */
const RING_CORNER = 2;

/** The cut-out of a frame: the box's outline stepped in by the band, its corners still round. */
function ringHole(spec: Pick<RoundedSpec, "centre" | "sides" | "radius">, ring: number): Vec2[] {
  const radius = Math.max(spec.radius - ring, RING_CORNER);
  const sides = spec.sides.map((q) => ({ ...q, apothem: q.apothem - ring }));
  return orientLoop(roundedOutline(roundedGeometry({ centre: spec.centre, sides, radius }), radius), true);
}

function platePart(plate: PlateSpec, spec: RoundedSpec, geo: SideGeom[], cells: RimCell[][], R: number, t: number, s: RoundedSettings): Part {
  const outline = orientLoop(
    plate.brim > 0
      ? offsetRegions([{ outer: orientLoop(roundedOutline(geo, R), true), holes: [] }], plate.brim)[0].outer
      : rimOutline(geo, R, rimInset(t, s.kerf)),
    true,
  );
  // The walls' fingers take their stretch of the rim out of the plate: past
  // a brim that leaves slots. Without one the notch runs on past the edge, so
  // it never shares that edge with the outline and leaves a sliver behind.
  const past = plate.brim > 0 ? 0 : 1;
  const slots = geo.flatMap((g, i) => cells[i].filter((q) => !q.plate).map((q) => {
    const a = add(g.start, g.along, q.from), b = add(g.start, g.along, q.to);
    return orientLoop([add(a, g.out, past), add(b, g.out, past), add(b, g.out, -t), add(a, g.out, -t)], true);
  }));
  const cuts = slots.map((outer): Region => ({ outer, holes: [] }));
  if (plate.ring) cuts.push({ outer: ringHole(spec, plate.ring), holes: [] });
  const regions = subtractRegions([{ outer: outline, holes: [] }], cuts);
  const xs = outline.map((q) => q[0]), ys = outline.map((q) => q[1]);
  return {
    panel: {
      id: plate.id, name: plate.name, normal: 2, offset: plate.offset, thickness: plate.thickness,
      uRange: [Math.min(...xs), Math.max(...xs)], vRange: [Math.min(...ys), Math.max(...ys)],
      outline, priority: 5, group: "body", outside: plate.outside,
    },
    regions,
    warnings: [],
  };
}

/** A side's flat wall, as a panel of its own: what openings and patterns are placed on. */
function facePanel(g: SideGeom, t: number, z: [number, number]): Panel {
  const u0 = dot(g.start, g.along);
  return {
    id: g.side.id, name: g.side.name, normal: 0, offset: dot(g.start, g.out) - t, thickness: t,
    uRange: [u0, u0 + g.length], vRange: z, priority: 3, group: "body", outside: 1, yaw: g.side.angle,
  };
}

const region = (r: Rect): Region => ({ outer: rectLoop(r), holes: [] });

/**
 * One piece of wall: from a board's thickness past where side `order[0]`
 * starts, each side in turn and the bend after it, and on as far again into
 * the next side. Laid out along its own u, which runs counter-clockwise round
 * the box, so its outside is the high side of its normal all the way.
 * Dovetails on its far end, sockets in its start: a flat stretch away from the
 * bends on both sides, so every bend is cut right along its length.
 */
function wallPart(
  id: string, name: string, order: number[], geo: SideGeom[], cells: RimCell[][],
  spec: RoundedSpec, bands: [number, number], plates: { offset: number; thickness: number }[], s: RoundedSettings,
): Part {
  const t = spec.wall, R = spec.radius;
  const z0 = 0, z1 = spec.height;
  const first = geo[order[0]];
  const back = seamSetBack(t);
  const base = dot(first.start, first.along);
  const u0 = base + back;
  const depth = seamDepth(t);
  const flare = depth * Math.tan(DOVETAIL_FLARE);

  let u = base;
  const stretches: { g: SideGeom; at: number }[] = [];
  const bends: Bend[] = [];
  for (const k of order) {
    const g = geo[k];
    stretches.push({ g, at: u });
    u += g.length;
    bends.push({ at: u, length: bendLength(R, g.turn, t, s.wood.k), radius: R, sweep: bendTurn(1) * g.turn });
    u += bends[bends.length - 1].length;
  }
  // On past the last bend, into the next side, to where the seam is.
  const next = geo[(order[order.length - 1] + 1) % geo.length];
  const after = { g: next, at: u };
  const end = u + back, reach = end + depth;

  // The seam's dovetails run where both its sides are wood: between the plates.
  const middle = (z0 + z1) / 2;
  let d0 = bands[0], d1 = bands[1];
  for (const plate of plates) {
    if (plate.offset < middle) d0 = Math.max(d0, plate.offset + plate.thickness);
    else d1 = Math.min(d1, plate.offset);
  }
  const seam = seamCells(d0, d1, t);

  const cuts: Rect[] = [];
  // Where plates reach past the walls, the bends stand on them, between them.
  for (const b of bends) {
    if (bands[0] > z0) cuts.push({ x0: b.at, y0: z0 - 1, x1: b.at + b.length, y1: bands[0] });
    if (bands[1] < z1) cuts.push({ x0: b.at, y0: bands[1], x1: b.at + b.length, y1: z1 + 1 });
  }
  // The plates' fingers come through the straight stretches.
  for (const plate of plates)
    for (const { g, at } of [...stretches, after])
      for (const q of cells[geo.indexOf(g)].filter((c) => c.plate))
        cuts.push({ x0: at + q.from, y0: plate.offset, x1: at + q.to, y1: plate.offset + plate.thickness });
  let regions = subtractRegions([region({ x0: u0, y0: z0, x1: reach, y1: z1 })], cuts.map(region));
  const loops = seamLoops(u0, end, [z0, z1], seam, depth, flare);
  regions = subtractRegions(regions, loops.map((outer) => ({ outer: orientLoop(outer, true), holes: [] })));
  if (seam.length) regions = roundSeam(regions, u0, end, depth, seam, t);

  // The bend cuts keep clear of both ends of the piece, so the tails and the
  // sockets have whole wood behind them; set back as the seams are, that
  // leaves every bend cut its whole length.
  const cut = bends.map((b): [number, number] => [Math.max(b.at, u0 + depth + t), Math.min(b.at + b.length, end - t)])
    .filter(([from, to]) => to > from);
  const flexPlan = { ...planFlex(s.cuts, s.wood, R, t, bands[1] - bands[0]), stretch: cut[0] };
  const bendCuts = cut.flatMap(([from, to]) =>
    bendCutLines(from, to, bands[0], bands[1], flexPlan.pattern, s.kerf));
  const panel: Panel = {
    id, name, normal: 0, offset: dot(first.start, first.out) - t, thickness: t,
    uRange: [u0, reach], vRange: [z0, z1], priority: 3, group: "body", outside: 1, yaw: first.side.angle,
    bend: bends, bendCuts, flexPlan,
    faces: stretches.map(({ g, at }) => ({ panel: facePanel(g, t, [z0, z1]), mirror: false, shift: at - dot(g.start, g.along) })),
  };
  return { panel, regions, warnings: [] };
}

/** Ids of a rounded box's wall pieces: one strip, or one per corner. */
export function roundedWallPieceIds(n: number, pieces: "corners" | "strip"): string[] {
  return pieces === "strip" ? ["band"] : Array.from({ length: n }, (_, i) => `band-${i + 1}`);
}

/** How long the wall is when laid flat, all of it. */
export function roundedWallLength(geo: SideGeom[], R: number, t: number, k: number): number {
  return geo.reduce((sum, g) => sum + g.length + bendLength(R, g.turn, t, k), 0);
}

/** A box with rounded corners, cut: every part in the coordinates it is cut in. */
export function roundedParts(spec: RoundedSpec, s: RoundedSettings): SolvedAssembly {
  const t = spec.wall, R = spec.radius;
  const geo = roundedGeometry(spec);
  const n = geo.length;
  const cells = sideCells(geo, s);

  const plates: PlateSpec[] = [{ id: "bottom", name: "Bottom", outside: -1, ...spec.bottom }];
  if (spec.top) plates.push({ id: "top", name: "Top", outside: 1, ...spec.top });
  // Plates that reach past the walls carry the bends standing on them.
  let z0 = 0, z1 = spec.height;
  for (const plate of plates.filter((q) => q.brim > 0)) {
    if (plate.offset <= 1e-9) z0 = plate.offset + plate.thickness;
    else z1 = Math.min(z1, plate.offset);
  }

  const parts: Part[] = plates.map((plate) => platePart(plate, spec, geo, cells, R, t, s));
  const ids = roundedWallPieceIds(n, spec.pieces);
  if (spec.pieces === "strip") {
    const order = Array.from({ length: n }, (_, k) => (spec.stripStart + k) % n);
    parts.push(wallPart(ids[0], "Wall", order, geo, cells, spec, [z0, z1], plates, s));
  } else {
    geo.forEach((_, i) => parts.push(wallPart(ids[i], `Wall piece ${i + 1}`, [i], geo, cells, spec, [z0, z1], plates, s)));
  }

  if (spec.lid) {
    // The lid is flat rings glued under a top, nothing bent (see rim.ts).
    const outer = orientLoop(roundedOutline(geo, R), true);
    const inner = offsetRegions([{ outer, holes: [] }], -t)[0].outer;
    parts.push(...gluedRimParts(spec.lid(outer, inner)));
  }

  const warnings: AssemblyWarning[] = [];
  const once = (w: AssemblyWarning) => {
    if (!warnings.some((o) => o.code === w.code && o.panels.every((q) => w.panels.includes(q)))) warnings.push(w);
  };
  for (const part of parts) {
    if (part.panel.bend && !part.panel.bendCuts?.length) once({ code: "bendTooSmall", panels: [part.panel.id] });
    if (part.regions.length === 0) {
      part.warnings.push({ code: "empty", panels: [part.panel.id] });
      once({ code: "empty", panels: [part.panel.id] });
    }
    if (part.regions.length > 1) {
      part.warnings.push({ code: "pieces", panels: [part.panel.id], count: part.regions.length });
      once({ code: "pieces", panels: [part.panel.id], count: part.regions.length });
    }
  }
  // A single finger does not interlock with anything, and none at all is worse.
  const short = geo.find((g) => fingerCount(g.length, s.fingerWidth, 0) < 2);
  if (short) once({ code: "noFingers", panels: ["bottom", short.side.id] });
  if (R < 2 * t) once({ code: "bendTooSmall", panels: [ids[0]] });
  // Every corner is the same bend cut the same way: one warning says it for all.
  const tight = parts.map((q) => flexWarning(q.panel)).find((w) => w);
  if (tight) once(tight);
  return { parts, joints: [], cells: [], warnings };
}

/** The panels of a rounded box as they are cut, and every side's flat face after them. */
export const roundedPanels = (spec: RoundedSpec, s: RoundedSettings): Panel[] =>
  roundedParts(spec, s).parts.flatMap((part) => [part.panel, ...(part.panel.faces ?? []).map((f) => f.panel)]);
