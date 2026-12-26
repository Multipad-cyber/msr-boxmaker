// A round box: a bottom disc, a wall round it, and a ring on top that holds
// the wall's upper edge round. The wall comes in two kinds.
//
// - Flex: one strip, bend cuts all the way along, rolled into a ring. Its
//   upper and lower edges carry tabs that drop into notches in the rims of
//   the bottom and the top ring, and where the strip meets itself dovetails
//   close the seam, as on the oval box.
// - Staves: a ring of narrow flat boards standing side by side, a regular
//   polygon of many sides inside the round plates. No fingers between them:
//   each has a tenon at the bottom and at the top, through a slot in the
//   bottom and in the top ring. A board cut square meets its neighbour only
//   along its inside edge, so the staves are as wide as the polygon's inside
//   and leave a thin gap at every outside corner.
//
// Like the stadium this is laid out here rather than solved: nothing in it is
// a finger joint between two boards. The lid is the glued kind (rim.ts): a
// disc with a guide ring under it that drops into the top ring's hole.

import type { AssemblyWarning, Panel, Part, SolvedAssembly } from "./assembly.js";
import { type Rect, type Region, type Vec2, circleLoop, orientLoop, rectLoop, subtractRegions, unionLoops } from "./geometry.js";
import { type Bend, type BendCuts, type Wood, bendLength, bendTurn, flexWarning, planFlex } from "./flex.js";
import { bendCutLines } from "./flexShapes.js";
import { gluedRimParts } from "./rim.js";
import { DOVETAIL_FLARE, roundSeam, seamCells, seamDepth, seamLoops } from "./stadium.js";
import { type BoxParams, type Size3, rimSpec } from "./box.js";

export interface RoundSettings {
  /** How wide the beam burns, mm. */
  kerf: number;
  /** How the bend cuts are chosen, and the wood they are cut in. */
  cuts: BendCuts;
  wood: Wood;
}

/** Fewest and most staves a stave wall can have. */
export const MIN_STAVES = 6;
export const MAX_STAVES = 64;

/** How many staves a design asks for, within what can be built. */
export const staveCount = (p: BoxParams): number => Math.max(MIN_STAVES, Math.min(MAX_STAVES, Math.round(p.sides)));

/** How far the round plates reach past a stave wall, mm: one board. */
export const staveSetBack = (p: BoxParams): number => p.thickness.wall;

/** How far the top ring reaches in past the flex wall, mm. */
const ringLip = (t: number): number => Math.max(3, t);

/** Points round a circle, one every 2 mm or so, counter-clockwise: fine enough for a laser. */
const disc = (cx: number, cy: number, r: number): Vec2[] => circleLoop(cx, cy, r, Math.max(48, Math.ceil((2 * Math.PI * r) / 2)));

/** A rectangle turned to face direction `a` from the middle: `radial` deep, `across` wide, centred at radius r. */
function radialRect(cx: number, cy: number, a: number, r0: number, r1: number, across: number): Vec2[] {
  const out: Vec2 = [Math.cos(a), Math.sin(a)];
  const side: Vec2 = [-Math.sin(a), Math.cos(a)];
  const h = across / 2;
  return [
    [cx + out[0] * r0 - side[0] * h, cy + out[1] * r0 - side[1] * h],
    [cx + out[0] * r1 - side[0] * h, cy + out[1] * r1 - side[1] * h],
    [cx + out[0] * r1 + side[0] * h, cy + out[1] * r1 + side[1] * h],
    [cx + out[0] * r0 + side[0] * h, cy + out[1] * r0 + side[1] * h],
  ];
}

/** Everything a round box's parts are measured from. */
export interface RoundLayout {
  /** Middle of the box, and the plates' radius. */
  cx: number;
  cy: number;
  R: number;
  H: number;
  /** Bottom and top plate thickness; the wall stands between them. */
  tb: number;
  tt: number;
  /** Wall thickness. */
  t: number;
  /** Radius of the top ring's hole: what the lid's guide drops into. */
  hole: number;
  /** Flex: where the tabs are round the box, as angles, and how wide they are. */
  tabs: { angles: number[]; width: number };
  /** Staves: how many, their outside and inside apothem, width, and tenon width. */
  staves: { n: number; outer: number; inner: number; width: number; tenon: number };
}

export function roundLayout(p: BoxParams, size: Size3): RoundLayout {
  const R = size.width / 2;
  const t = p.thickness.wall;
  const n = staveCount(p);
  const outer = R - staveSetBack(p);
  const inner = outer - t;
  const width = 2 * inner * Math.tan(Math.PI / n);
  const tenon = Math.max(Math.min(width / 2, width - 2), Math.min(3, width));
  const k = Math.max(4, Math.round((2 * Math.PI * R) / 60));
  const flex = p.roundWall !== "staves";
  return {
    cx: R, cy: R, R, H: size.height, tb: p.thickness.bottom, tt: p.thickness.top, t,
    hole: flex ? R - t - ringLip(t) : inner - 2,
    // The strip starts at the back and runs clockwise seen from above, and
    // the tabs sit half a step in from its ends, clear of the seam.
    tabs: { angles: Array.from({ length: k }, (_, j) => Math.PI / 2 - (2 * Math.PI * (j + 0.5)) / k), width: Math.max(6, 2 * t) },
    staves: { n, outer, inner, width, tenon },
  };
}

/** Which way stave i faces: stave 1 faces the front, as a polygon box's wall 1 does. */
const staveAngle = (n: number, i: number): number => -Math.PI / 2 + (i * 2 * Math.PI) / n;

/** The holes in a plate the wall drops into: notches in the rim for the flex wall's tabs, slots for the staves' tenons. */
function plateCuts(p: BoxParams, L: RoundLayout): Vec2[][] {
  if (p.roundWall === "staves") {
    const s = L.staves;
    return Array.from({ length: s.n }, (_, i) => radialRect(L.cx, L.cy, staveAngle(s.n, i), s.inner, s.outer, s.tenon));
  }
  return L.tabs.angles.map((a) => radialRect(L.cx, L.cy, a, L.R - L.t, L.R + 1, L.tabs.width));
}

function platePart(id: string, name: string, z: number, thickness: number, outside: 1 | -1, L: RoundLayout, hole: boolean, cuts: Vec2[][]): Part {
  const outline = disc(L.cx, L.cy, L.R);
  const holes = hole ? [orientLoop(disc(L.cx, L.cy, L.hole), false)] : [];
  const regions = subtractRegions(
    [{ outer: outline, holes }],
    cuts.map((c) => ({ outer: orientLoop(c, true), holes: [] })),
  );
  return {
    panel: {
      id, name, normal: 2, offset: z, thickness, uRange: [L.cx - L.R, L.cx + L.R], vRange: [L.cy - L.R, L.cy + L.R],
      outline, priority: 5, group: "body", outside,
    },
    regions,
    warnings: [],
  };
}

/**
 * Where the flex wall's tabs join it, which its bend cuts keep out of: half a
 * board either side of each tab, a board deep in from the wall's edge, at the
 * top and the bottom.
 */
export function flexTabRoots(tabAt: number[], width: number, t: number, z0: number, z1: number): Rect[] {
  return tabAt.flatMap((u) => [
    { x0: u - width / 2 - t / 2, x1: u + width / 2 + t / 2, y0: z0 - 1, y1: z0 + t },
    { x0: u - width / 2 - t / 2, x1: u + width / 2 + t / 2, y0: z1 - t, y1: z1 + 1 },
  ]);
}

/** How deep the flex wall's seam dovetails reach, mm: as deep as the oval box's. */
export const flexSeamDepth = (t: number): number => seamDepth(t);

/**
 * The flex wall: one strip rolled into a ring, starting at the back and
 * running clockwise seen from above, as the stadium's strip does. It is cut as
 * long as the circle of the layer in it that keeps its length.
 */
function flexWallPart(L: RoundLayout, s: RoundSettings): Part {
  const { t, R, H, tb, tt } = L;
  const length = bendLength(R, 2 * Math.PI, t, s.wood.k);
  const u0 = L.cx;
  const end = u0 + length;
  const depth = flexSeamDepth(t);
  const [z0, z1] = [tb, H - tt];
  // Tabs: where each one lands round the box, along the strip.
  const tabAt = L.tabs.angles.map((a) => u0 + ((Math.PI / 2 - a) / (2 * Math.PI)) * length);
  const w = L.tabs.width;
  const loops: Vec2[][] = [rectLoop({ x0: u0, y0: z0, x1: end + depth, y1: z1 })];
  for (const u of tabAt) {
    loops.push(rectLoop({ x0: u - w / 2, y0: 0, x1: u + w / 2, y1: z0 + 0.01 }));
    loops.push(rectLoop({ x0: u - w / 2, y0: z1 - 0.01, x1: u + w / 2, y1: H }));
  }
  let regions: Region[] = unionLoops(loops.map((l) => orientLoop(l, true)));
  // Dovetails close the seam, as on the oval box: they hold it shut while the glue sets.
  const cells = seamCells(z0, z1, t);
  regions = subtractRegions(regions, seamLoops(u0, end, [z0, z1], cells, depth, depth * Math.tan(DOVETAIL_FLARE)).map((outer) => ({ outer: orientLoop(outer, true), holes: [] })));
  if (cells.length) regions = roundSeam(regions, u0, end, depth, cells, t);

  const bend: Bend = { at: u0, length, radius: R, sweep: bendTurn(1) * 2 * Math.PI };
  // The cuts keep clear of the seam, and stop short of the wall's edges where
  // the tabs join it: those want whole wood. Every line still runs, so the
  // wall bends all the way round.
  const stretch: [number, number] = [u0 + depth + t, end - t];
  const flexPlan = { ...planFlex(s.cuts, s.wood, R, t, z1 - z0), stretch };
  const bendCuts = bendCutLines(...stretch, z0, z1, flexPlan.pattern, s.kerf, flexTabRoots(tabAt, w, t, z0, z1));
  const panel: Panel = {
    id: "band", name: "Wall", normal: 1, offset: L.cy + R - t, thickness: t,
    uRange: [u0, end + depth], vRange: [0, H], priority: 3, group: "body", outside: 1,
    bend: [bend], bendCuts, flexPlan,
  };
  return { panel, regions, warnings: [] };
}

/** One stave, standing on face i of the polygon, with a tenon at each end. */
function stavePart(L: RoundLayout, i: number): Part {
  const s = L.staves;
  const yaw = staveAngle(s.n, i);
  const along: Vec2 = [-Math.sin(yaw), Math.cos(yaw)];
  const out: Vec2 = [Math.cos(yaw), Math.sin(yaw)];
  const mid = L.cx * along[0] + L.cy * along[1];
  const base = L.cx * out[0] + L.cy * out[1];
  const [a, b] = [mid - s.width / 2, mid + s.width / 2];
  const [ta, tb] = [mid - s.tenon / 2, mid + s.tenon / 2];
  const [z0, z1] = [L.tb, L.H - L.tt];
  const outline: Vec2[] = [
    [a, z0], [ta, z0], [ta, 0], [tb, 0], [tb, z0], [b, z0],
    [b, z1], [tb, z1], [tb, L.H], [ta, L.H], [ta, z1], [a, z1],
  ];
  return {
    panel: {
      id: `stave-${i + 1}`, name: `Stave ${i + 1}`, normal: 0, offset: base + s.outer - L.t, thickness: L.t,
      uRange: [a, b], vRange: [0, L.H], outline, priority: 3, group: "body", outside: 1, yaw,
    },
    regions: [{ outer: orientLoop(outline, true), holes: [] }],
    warnings: [],
  };
}

/** A round box, cut: every part in the coordinates it is cut in. */
export function roundParts(p: BoxParams, size: Size3, s: RoundSettings): SolvedAssembly {
  const L = roundLayout(p, size);
  const cuts = plateCuts(p, L);
  const warnings: AssemblyWarning[] = [];
  const parts: Part[] = [
    platePart("bottom", "Bottom", 0, L.tb, -1, L, false, cuts),
    // Open or with a lid, the top is a ring that holds the wall round; closed, a whole disc.
    platePart("top", p.lid === "fixed" ? "Top" : "Top ring", L.H - L.tt, L.tt, 1, L, p.lid !== "fixed", cuts),
  ];
  if (p.roundWall === "staves") {
    for (let i = 0; i < L.staves.n; i++) parts.push(stavePart(L, i));
    // A stave narrower than a sensible tenon and its shoulders is a stick.
    if (L.staves.width < 3 * L.t) warnings.push({ code: "bendTooSmall", panels: ["stave-1"] });
  } else {
    const wall = flexWallPart(L, s);
    parts.push(wall);
    if (!wall.panel.bendCuts?.length || L.R < 4 * L.t) warnings.push({ code: "bendTooSmall", panels: ["band"] });
    const tight = flexWarning(wall.panel);
    if (tight) warnings.push(tight);
  }
  if (p.lid === "liftoff") {
    const spec = rimSpec(p, disc(L.cx, L.cy, L.R), disc(L.cx, L.cy, L.hole), L.H);
    parts.push(...gluedRimParts({ ...spec, fit: "inside", top: disc(L.cx, L.cy, L.R) }));
  }
  for (const part of parts) {
    if (part.regions.length === 0) warnings.push({ code: "empty", panels: [part.panel.id] });
    if (part.regions.length > 1) warnings.push({ code: "pieces", panels: [part.panel.id], count: part.regions.length });
  }
  return { parts, joints: [], cells: [], warnings };
}

export const roundPanels = (p: BoxParams, size: Size3, s: RoundSettings): Panel[] =>
  roundParts(p, size, s).parts.map((part) => part.panel);
