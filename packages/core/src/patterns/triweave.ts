// A weave of three-armed stars, cut and engraved: the holes are cut, and where
// one star's arm goes under the next star its edge is engraved.

import type { Region, Vec2 } from "../geometry.js";
import { type PatternContext, type PatternDef, choice, mm, span } from "./kit.js";

/**
 * Discs on a triangular grid, each lying over three of its neighbours and
 * under the other three (the ones below it and up to either side). What shows
 * of a disc is a star with three arms, up and down to either side. Where three
 * neighbours all overlap, each lies over the next, and there the hole is.
 */
function discs({ r, settings: s }: PatternContext): { a: number; R: number; centres: Vec2[] } {
  const a = s.size;
  // Two discs either side of an arm leave the arm's width between them. Arms
  // over half the grid would close the holes.
  const R = (Math.sqrt(3) * a - Math.min(s.bar, 0.5 * a)) / 2;
  const column = (a * Math.sqrt(3)) / 2;
  const centres: Vec2[] = [];
  const n = Math.ceil(r / column) + 1, m = Math.ceil(r / a) + 2;
  for (const i of span(-n, n)) for (const j of span(-m, m)) centres.push([i * column, (j + (i % 2 ? 0.5 : 0)) * a]);
  return { a, R, centres };
}

/** Points along a circle from one angle to another, about every 6°. */
function along([x, y]: Vec2, R: number, from: number, to: number): Vec2[] {
  const n = Math.max(3, Math.ceil(Math.abs(to - from) / (Math.PI / 30)));
  return Array.from({ length: n + 1 }, (_, i): Vec2 => {
    const t = from + ((to - from) * i) / n;
    return [x + R * Math.cos(t), y + R * Math.sin(t)];
  });
}

export const triweave: PatternDef = {
  id: "triweave",
  settings: [mm("size", 24, 8, 100), mm("bar", 7.5, 2, 40), choice("frame", ["engraved", "none"])],
  cost: ({ r, settings: s }) => ((2 * r) / s.size + 4) ** 2 * 1.2 * 75,
  draw(c) {
    const { a, R, centres } = discs(c);
    // The hole in the middle of three discs: three arcs, meeting where two of
    // the circles cross. Seen from a disc's middle its arc lies half way
    // between the other two, `half` to either side.
    const half = Math.acos(a / (2 * R)) - Math.PI / 6;
    const out: Region[] = [];
    for (const [x, y] of centres)
      for (const right of [1, -1]) {
        // The triangle beside each centre: the centre, and the two discs up and down on that side.
        const side = (right * a * Math.sqrt(3)) / 2;
        const corners: [Vec2, number][] = [
          [[x, y], right > 0 ? 0 : Math.PI],
          [[x + side, y + a / 2], right > 0 ? -(2 * Math.PI) / 3 : -Math.PI / 3],
          [[x + side, y - a / 2], right > 0 ? (2 * Math.PI) / 3 : Math.PI / 3],
        ];
        // Counter-clockwise: the arc furthest right first, and round.
        const arcs = corners.map(([p, towards]) => ({ towards, points: along(p, R, towards - half, towards + half) }));
        arcs.sort((p, q) => p.towards - q.towards);
        out.push({ outer: arcs.flatMap((q) => q.points.slice(0, -1)), holes: [] });
      }
    return out;
  },
  engrave(c) {
    const { a, R, centres } = discs(c);
    // An arm's end: its own disc's edge, between the discs to either side of the arm.
    const half = Math.PI / 3 - Math.acos(a / (2 * R));
    return centres.flatMap((p) => [90, 210, 330].map((d) => {
      const t = (d * Math.PI) / 180;
      return along(p, R, t - half, t + half);
    }));
  },
};
