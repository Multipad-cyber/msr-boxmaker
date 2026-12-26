// A lift-off lid with a glued rim: no joints and nothing bent.
//
// The lid is a top board with one or more flat rings glued under it, each cut
// from the same board. Over the walls, a ring's inside follows the box's outer
// outline with the play, and the top is as big as the ring. Inside the walls,
// a ring's outside follows the box's inner outline less the play - or it is a
// solid plate - and the top is the size of the bottom, resting on the walls'
// rim. Since everything is an offset of the box's own outline, it fits any
// shape: a rectangle, a polygon, or a stadium with its round ends.
//
// Optionally four square pins, one board each way, pass through square holes
// in the top and every ring, in the middle of the ring's band where it crosses
// the box's two middle lines: they line the layers up while the glue sets, and
// finish flush with the top.
//
// It only works from outlines, so the solver's box (box.ts) and the stadium's
// own builder (stadium.ts) can both use it.

import type { Panel, Part } from "./assembly.js";
import { type Region, type Vec2, loopBounds, offsetRegions, orientLoop, rectLoop, subtractRegions } from "./geometry.js";

export interface GluedRim {
  /** The box's outer and inner outline, seen from above. */
  outer: Vec2[];
  inner: Vec2[];
  /** The walls' rim height; the board the top and the pins are cut from, and the rings'. */
  height: number;
  board: number;
  ring: number;
  /** How far the top reaches past the rim's own edge (over) or the box (inside). */
  brim: number;
  /** Inside: the top's outline, where the box's outline as cut is not it. */
  top?: Vec2[];
  fit: "over" | "inside";
  play: number;
  /** How wide a ring's band is. */
  width: number;
  /** Inside: a full plate under the top instead of rings. */
  solid: boolean;
  layers: number;
  pins: boolean;
}

/** A loop grown outwards by d, or shrunk by -d. */
function offset(loop: Vec2[], d: number): Vec2[] {
  const r = offsetRegions([{ outer: orientLoop(loop, true), holes: [] }], d);
  return r.length ? r[0].outer : [];
}

/** Where a ray from c in direction dir first leaves a convex loop. */
function rayExit(loop: Vec2[], c: Vec2, dir: Vec2): Vec2 | null {
  let best: number | null = null;
  for (let i = 0; i < loop.length; i++) {
    const [a, b] = [loop[i], loop[(i + 1) % loop.length]];
    const e: Vec2 = [b[0] - a[0], b[1] - a[1]];
    const den = dir[0] * e[1] - dir[1] * e[0];
    if (Math.abs(den) < 1e-12) continue;
    const w: Vec2 = [a[0] - c[0], a[1] - c[1]];
    const t = (w[0] * e[1] - w[1] * e[0]) / den;
    const s = (w[0] * dir[1] - w[1] * dir[0]) / den;
    if (t > 0 && s >= -1e-9 && s <= 1 + 1e-9 && (best === null || t < best)) best = t;
  }
  return best === null ? null : [c[0] + dir[0] * best, c[1] + dir[1] * best];
}

/** The rim's own shapes, seen from above: the top, the rings, and the pins' middles. */
export function gluedRimShapes(o: GluedRim): { top: Vec2[]; ringOuter: Vec2[]; ringInner: Vec2[] | null; pins: Vec2[] } {
  const inside = o.fit === "inside";
  const ringOuter = inside ? offset(o.inner, -o.play) : offset(offset(o.outer, o.play), o.width);
  const ringInner = inside ? (o.solid ? null : offset(ringOuter, -o.width)) : offset(o.outer, o.play);
  const plain = inside ? orientLoop(o.top ?? o.outer, true) : ringOuter;
  const top = o.brim > 0 ? offset(plain, o.brim) : plain;
  // A pin needs a board of band round it, or it would break through.
  const fits = o.width >= o.board + 2;
  let pins: Vec2[] = [];
  if (o.pins && fits) {
    const middle = offset(ringOuter, -o.width / 2);
    const b = loopBounds(o.outer);
    const c: Vec2 = [(b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2];
    pins = ([[1, 0], [0, 1], [-1, 0], [0, -1]] as Vec2[]).map((d) => rayExit(middle, c, d)).filter((q): q is Vec2 => q !== null);
  }
  return { top, ringOuter, ringInner, pins };
}

/** The top, rings and pins as panels, ids "lid-top", "lid-rim-1".., "lid-pin-1".. */
export function gluedRimPanels(o: GluedRim): Panel[] {
  const s = gluedRimShapes(o);
  const b = o.board;
  const holes = s.pins.map(([x, y]) => rectLoop({ x0: x - b / 2, y0: y - b / 2, x1: x + b / 2, y1: y + b / 2 }));
  const flat = (id: string, name: string, offset: number, outline: Vec2[], cut: Vec2[][]): Panel => {
    const r = loopBounds(outline);
    return {
      id, name, normal: 2, offset, thickness: b, uRange: [r.x0, r.x1], vRange: [r.y0, r.y1],
      outline: orientLoop(outline, true), cutouts: cut.length ? cut : undefined,
      priority: 4, group: "lid", outside: 1,
    };
  };
  const panels: Panel[] = [flat("lid-top", "Lid top", o.height, s.top, holes)];
  for (let k = 1; k <= o.layers; k++)
    panels.push({
      ...flat(`lid-rim-${k}`, `Lid rim ${k}`, o.height - k * o.ring, s.ringOuter, [...(s.ringInner ? [s.ringInner] : []), ...holes]),
      thickness: o.ring,
    });
  // A pin stands in its holes from the lowest ring's underside to the top's.
  s.pins.forEach(([x, y], i) => panels.push({
    id: `lid-pin-${i + 1}`, name: `Lid pin ${i + 1}`, normal: 0, offset: x - b / 2, thickness: b,
    uRange: [y - b / 2, y + b / 2], vRange: [o.height - o.layers * o.ring, o.height + b],
    priority: 0, group: "lid", outside: 1,
  }));
  return panels;
}

/** The same, as parts that need no solving: nothing of it is jointed to anything. */
export function gluedRimParts(o: GluedRim): Part[] {
  return gluedRimPanels(o).map((panel) => {
    const outline = panel.outline ?? rectLoop({ x0: panel.uRange[0], y0: panel.vRange[0], x1: panel.uRange[1], y1: panel.vRange[1] });
    const cuts: Region[] = (panel.cutouts ?? []).map((l) => ({ outer: orientLoop(l, true), holes: [] }));
    return { panel, regions: subtractRegions([{ outer: outline, holes: [] }], cuts), warnings: [] };
  });
}
