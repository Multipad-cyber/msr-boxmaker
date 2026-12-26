// Hinges cut out of the boards they join: no dowel, no pin, no hardware.
//
// Two of them hang a lid on a box, on whichever of its four sides it is
// asked to. The ring hinge stands at the two top corners of that side and
// turns a lid with walls of its own about a line along that side's outer face.
// The door hinge turns a flat board lying in the box's top opening about a
// line just inside that side.
//
// Both are worked out in the hinge's own frame, which box.ts maps onto the
// walls: `a` runs along the hinge, 0 to L; `b` runs across the box towards the
// hinge, 0 at the free side to B at the hinge side's outer face; `z` is up.
// The walls at a = 0 and a = L are the end walls, the one at b = B the hinge
// wall, the one at b = 0 the free wall.

import { type Vec2, circleLoop, orientLoop, rectLoop, unionLoops } from "./geometry.js";

// ---------------------------------------------------------------- ring hinge
//
// The hinge stands at the two top corners of the hinge side, outside the
// box. Seen along its axis, here with the hinge side on the right:
//
//                 ╭─────────╮          the ring: the body's side wall carries
//               ╱  ╭─────╮   ╲         it above the rim and out past the back
//   lid side   │   │ ▓   │    │        face, one board wider than its hole
//   wall's arc │   │ ▓ P │    │  ▓ the lid back wall's corner, standing in the
//   ───────────┴───┤     ├────┘          disc's slot
//   rim            ╰─────╯             the disc: cut from the ring's own hole
//                                       and turned in it, with the lid
//
// The pivot `P` lies on the hinge side's outer face, at the rim. The disc is a
// part of its own, glued onto the corner of the lid's hinge wall that reaches
// down into it; the lid turns the disc, and the disc turns in the ring. The
// lid's end walls have an arc cut out of them so they ride round the ring.

/** The hinge at the top-back corners, said once. */
export interface RingHinge {
  /** The pivot, across the box: the hinge side's outer face, at the rim. */
  pivotB: number;
  pivotZ: number;
  /** Radius of the hole in the ring, which the disc turns in. */
  hole: number;
  /** Outer radius of the ring, past the hole by one board of the end wall. */
  ring: number;
  /** Clearance where anything turns, mm. */
  play: number;
  /** The lid hinge wall's board: the slot in the disc is this wide. */
  back: number;
  /** How far the slot reaches up from the pivot: the corner tab's height. */
  tab: number;
}

/**
 * The hole is never smaller than 1.6 boards of the lid's hinge wall: the disc
 * has to hold the wall's corner in a slot, `back` wide, with material left
 * round it. The tab reaches as high as leaves 0.4 boards of disc beyond its
 * far corner.
 */
export function ringHingeOf(o: {
  height: number;
  /** B: across the box, to the hinge side's outer face. */
  across: number;
  /** The end walls' board: the ring is this much wider than its hole. */
  side: number;
  /** The lid hinge wall's board. */
  back: number;
  radius: number; play: number;
}): RingHinge {
  const play = Math.max(0.05, o.play);
  const hole = Math.max(o.radius, 1.6 * o.back, 1.2 * o.side);
  const reach = hole - play - 0.4 * o.back;
  return {
    pivotB: o.across, pivotZ: o.height,
    hole, ring: hole + o.side, play, back: o.back,
    tab: Math.sqrt(Math.max(0, reach * reach - o.back * o.back)),
  };
}

/** A body end wall, its ring standing at the hinge-side top corner (b, z). */
export function ringSideOutline(h: RingHinge): Vec2[] {
  const wall = rectLoop({ x0: 0, y0: 0, x1: h.pivotB, y1: h.pivotZ });
  return unionLoops([wall, circleLoop(h.pivotB, h.pivotZ, h.ring, 72)].map((l) => orientLoop(l, true)))[0].outer;
}

/** The hole the disc turns in, through a body end wall (b, z). */
export function ringSideCuts(h: RingHinge): Vec2[][] {
  return [circleLoop(h.pivotB, h.pivotZ, h.hole, 72)];
}

/** The body's hinge wall steps back from the holes at both corners (a, z). */
export function ringBodyBackCuts(h: RingHinge, length: number, left: number, right: number): Vec2[][] {
  const y0 = h.pivotZ - h.hole - h.play, y1 = h.pivotZ + 1;
  return [rectLoop({ x0: -1, y0, x1: left, y1 }), rectLoop({ x0: length - right, y0, x1: length + 1, y1 })];
}

/**
 * The lid's hinge wall keeps only its corner tab inside the end walls' planes
 * up to the ring's reach: the rest of the corner would run into the ring (a, z).
 */
export function ringLidBackCuts(h: RingHinge, length: number, left: number, right: number): Vec2[][] {
  const y0 = h.pivotZ + h.tab, y1 = h.pivotZ + h.ring + h.play;
  return [rectLoop({ x0: -1, y0, x1: left, y1 }), rectLoop({ x0: length - right, y0, x1: length + 1, y1 })];
}

/** The arc a lid end wall rides round the ring on (b, z). */
export function ringLidSideCuts(h: RingHinge): Vec2[][] {
  return [circleLoop(h.pivotB, h.pivotZ, h.ring + h.play, 72)];
}

/** The disc that turns in the ring, and the slot the lid hinge wall's corner sits in (b, z). */
export function ringDisc(h: RingHinge): { outline: Vec2[]; slot: Vec2[] } {
  return {
    outline: circleLoop(h.pivotB, h.pivotZ, h.hole - h.play, 72),
    slot: rectLoop({ x0: h.pivotB - h.back, y0: h.pivotZ, x1: h.pivotB, y1: h.pivotZ + h.tab }),
  };
}

// ---------------------------------------------------------------- door hinge
//
// The lid is one flat board lying flush in the box's top opening, between the
// end walls. Seen along the hinge, here with the hinge side on the right:
//
//                        ear ╭─╮
//   tongue  ┌────────────────┼P┼─┐   the board, turning about P
//   ══╗ ▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓ ╔══  rim
//     ║                          ║
//   free wall              hinge wall
//
// A square pin, one board each way, stands out of the board's two ends and
// passes through a round hole in each end wall; the hole is centred half a
// board below the rim, so it breaks through the rim, and the wall carries a
// round ear above the rim to close it again. A square turns in a round hole a
// little wider than its half-diagonal. The board reaches one board past the
// pivot towards the hinge wall, and the pivot sits far enough from that wall
// that the board's corners clear it as they turn.
//
// Its latches (see below) are rounded tongues on the board's edges that pass
// through notches in the walls' rims and out past their faces: they are what
// the board rests on away from the hinge, and what a finger lifts it by.

/** The door hinge, said once, in the hinge's frame (a along it, b across towards it, z up). */
export interface DoorHinge {
  /** The pivot, across the box, and its height. */
  pivotB: number;
  pivotZ: number;
  /** The board's thickness, and so the pin's square. */
  board: number;
  /** Radius of the hole the pin turns in. */
  hole: number;
  /** Radius of the ear round the hole, above the rim. */
  ear: number;
  /** Clearance where anything turns or slides, mm. */
  play: number;
  /** The board's extent across the box, and along the hinge. */
  b0: number; b1: number;
  a0: number; a1: number;
  /** Rim height. */
  height: number;
}

export function doorHingeOf(o: {
  /** L along the hinge, B across the box. */
  along: number; across: number; height: number;
  /** Boards: the free wall, the hinge wall, the end walls at a = 0 and a = L. */
  free: number; hinge: number; end0: number; end1: number;
  /** The lid's board. */
  board: number;
  play: number;
  /**
   * Where the board's free side begins, across the box: 0 for a door filling
   * the opening, the middle for one of two leaves meeting there.
   */
  start?: number;
}): DoorHinge {
  const play = Math.max(0.05, o.play);
  const b = o.board;
  // The board's corners on the hinge side turn on this radius; the hinge wall
  // stands that far from the pivot plus the play.
  const past = b;
  const sweep = Math.hypot(past, b / 2);
  const pivotB = o.across - o.hinge - sweep - play;
  const hole = b / Math.SQRT2 + play;
  return {
    pivotB, pivotZ: o.height - b / 2, board: b, hole,
    ear: hole + 0.8 * Math.min(o.end0, o.end1), play,
    b0: (o.start ?? 0) + o.free + play, b1: pivotB + past,
    a0: o.end0 + play, a1: o.along - o.end1 - play,
    height: o.height,
  };
}

/** How far the board's hinge side reaches round the pivot: below it, nothing may stand. */
export function doorSweep(h: DoorHinge): number {
  return Math.hypot(h.b1 - h.pivotB, h.board / 2);
}

/**
 * The board, in the hinge's frame (b, a): the board itself, a pin out of each
 * end, and its latches.
 */
export function doorOutline(h: DoorHinge, along: number, latches: Latch[], walls: { free: number; end0: number; end1: number }): Vec2[] {
  const half = h.board / 2;
  const board = rectLoop({ x0: h.b0, y0: h.a0, x1: h.b1, y1: h.a1 });
  const pins = [
    rectLoop({ x0: h.pivotB - half, y0: 0, x1: h.pivotB + half, y1: h.a0 + 0.01 }),
    rectLoop({ x0: h.pivotB - half, y0: h.a1 - 0.01, x1: h.pivotB + half, y1: along }),
  ];
  const tabs = latches.map((l) => latchTab(l, along, (l.edge === "free" ? walls.free : l.edge === "end0" ? walls.end0 : walls.end1) + h.play + 0.01))
  return unionLoops([board, ...pins, ...tabs].map((l) => orientLoop(l, true)))[0].outer;
}

/** An end wall with its ear above the rim (b, z). */
export function doorWallOutline(h: DoorHinge, across: number): Vec2[] {
  const wall = rectLoop({ x0: 0, y0: 0, x1: across, y1: h.height });
  return unionLoops([wall, circleLoop(h.pivotB, h.pivotZ, h.ear, 72)].map((l) => orientLoop(l, true)))[0].outer;
}

/** The hole the pin turns in, through an end wall (b, z). */
export function doorWallCuts(h: DoorHinge): Vec2[][] {
  return [circleLoop(h.pivotB, h.pivotZ, h.hole, 72)];
}

// ---------------------------------------------------------------- latches
//
// A latch is a rounded tongue standing out of the lid past a wall's outer
// face, to lift the lid by. It sits on the free edge, in the middle, or on
// each end edge, in the half of it away from the hinge, where the lid lifts.
//
// On a door the tongue is part of the board and passes through a notch in the
// wall's rim, one board deep: it is also what the board rests on there. On a
// lid on rings it is the lid's top board, running out over its wall; the wall
// is cut away under it and the joint skips that stretch, so the top runs
// through whole.

export type LatchEdge = "free" | "end0" | "end1";

export interface Latch {
  edge: LatchEdge;
  /** The middle of the tongue along its edge: `a` on the free edge, `b` on an end edge. */
  centre: number;
  /** Its width along the edge, and how far it stands out past the wall's face. */
  width: number;
  out: number;
}

export function latchesOf(o: {
  along: number; across: number;
  free: number; hinge: number; end0: number; end1: number;
  board: number;
  onFree: boolean; onEnds: boolean;
  /** Asked-for width and reach; null for the defaults. */
  width?: number | null; length?: number | null;
  /** Where the lid's free side begins, across the box: the middle for one of two leaves. */
  start?: number;
  /** If given, the end latches' free-side edge sits here rather than in the free half's middle. */
  flushAt?: number;
}): Latch[] {
  const b = o.board;
  // Nought is allowed: the tongue then ends flush with the wall's face, which
  // on a door still rests in its notch.
  const out = Math.max(0, o.length ?? b);
  const latches: Latch[] = [];
  if (o.onFree) {
    // A third of the inside unless asked otherwise, and never so wide that the
    // notch leaves no wall standing at its ends, nor narrower than two boards.
    const inside = o.along - o.end0 - o.end1;
    const width = Math.min(Math.max(o.width ?? Math.max(inside / 3, 4 * b), 2 * b), inside - 2 * b);
    if (width > 0) latches.push({ edge: "free", centre: o.along / 2, width, out });
  }
  if (o.onEnds) {
    // In the half of the end edge away from the hinge, a board off the free
    // wall at least.
    const start = o.start ?? 0;
    const inside = o.across - start - o.free - o.hinge;
    const width = Math.min(Math.max(o.width ?? inside / 4, 2 * b), inside / 2 - 2 * b);
    if (width > 0) {
      const centre = o.flushAt !== undefined ? o.flushAt + width / 2 : start + o.free + Math.max(inside / 4, b + width / 2);
      latches.push({ edge: "end0", centre, width, out }, { edge: "end1", centre, width, out });
    }
  }
  return latches;
}

/**
 * The tongue, in the hinge's frame (b, a), from `depth` inside the wall's outer
 * face out to its tip, its outer corners rounded.
 */
export function latchTab(l: Latch, along: number, depth: number): Vec2[] {
  const s0 = l.centre - l.width / 2, s1 = l.centre + l.width / 2;
  const toFrame = ([s, t]: Vec2): Vec2 =>
    l.edge === "free" ? [-t, s] : l.edge === "end0" ? [s, -t] : [s, along + t];
  // In the tongue's own terms: s along the edge, t outwards from the face.
  if (l.out < 0.01) return orientLoop([[s0, -depth], [s1, -depth], [s1, 0], [s0, 0]].map((q) => toFrame(q as Vec2)), true);
  const r = Math.min(l.out, l.width / 2);
  const loop: Vec2[] = [[s0, -depth], [s1, -depth], [s1, 0]];
  const N = 12;
  for (let i = 0; i <= N; i++) {
    const q = (Math.PI / 2) * (i / N);
    loop.push([s1 - r + r * Math.cos(q), l.out - r + r * Math.sin(q)]);
  }
  for (let i = 0; i <= N; i++) {
    const q = (Math.PI / 2) * (i / N);
    loop.push([s0 + r - r * Math.sin(q), l.out - r + r * Math.cos(q)]);
  }
  loop.push([s0, 0]);
  return orientLoop(loop.map(toFrame), true);
}

/** How far a notch's sides lean out over its lead-in, from upright. */
export const NOTCH_LEAD_ANGLE = 15;

/**
 * What a wall gives up for a latch, in the wall's own frame (along its edge,
 * z): from z0 up past its top, the tongue's width plus `play` each side.
 *
 * With `lead`, the notch a door's tongue drops into leads it in, so a lid a
 * little out of line still finds it as it closes: straight up the lower half,
 * where the tongue rests; leaning out NOTCH_LEAD_ANGLE up to five sixths; the
 * last sixth rounded over into the rim.
 *
 *        ╮           ╭      rim
 *         ╲         ╱       lead-in
 *         │  tongue │       straight: holds the tongue
 *         └─────────┘ z0
 */
export function latchWallCut(l: Latch, z0: number, z1: number, play: number, lead = false): Vec2[] {
  const half = l.width / 2 + play;
  if (!lead) return rectLoop({ x0: l.centre - half, y0: z0, x1: l.centre + half, y1: z1 + 1 });
  const H = z1 - z0;
  const r = H / 6;
  const zLean = z0 + H / 2, zRound = z1 - r;
  const lean = half + (zRound - zLean) * Math.tan((NOTCH_LEAD_ANGLE * Math.PI) / 180);
  // The right side, bottom to top, as offsets from the centre; the left mirrors it.
  const side: Vec2[] = [[half, z0], [half, zLean], [lean, zRound]];
  const N = 8;
  for (let i = 1; i <= N; i++) {
    const q = (Math.PI / 2) * (i / N);
    side.push([lean + r - r * Math.cos(q), zRound + r * Math.sin(q)]);
  }
  side.push([lean + r, z1 + 1]);
  return [
    ...side.map(([x, z]): Vec2 => [l.centre + x, z]),
    ...[...side].reverse().map(([x, z]): Vec2 => [l.centre - x, z]),
  ];
}
