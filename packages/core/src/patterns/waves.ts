// The Japanese wave pattern, seigaiha: discs of rings in rows, each row
// lying over the one behind it, so that only the tops of the rings show.

import { type Region, type Vec2, subtractRegions } from "../geometry.js";
import { type PatternContext, type PatternDef, count, mm, span } from "./kit.js";

/** The rows' distance, and a disc's radius to the middle of its rim, for discs one apart in their row. */
const ROW = 0.215, RADIUS = 0.405;
/** Widest a bar may be, as a share of the distance between two rings. */
const WIDEST = 0.7;

function disc([x, y]: Vec2, R: number): Region {
  const n = Math.max(48, Math.min(180, Math.ceil(R * 6)));
  return { outer: Array.from({ length: n }, (_, i): Vec2 => [x + R * Math.cos((2 * Math.PI * i) / n), y + R * Math.sin((2 * Math.PI * i) / n)]), holes: [] };
}

/** The holes that show of the disc at the origin; every disc shows the same. */
function wave({ settings: s }: PatternContext): Region[] {
  const a = s.size, R = RADIUS * a;
  // The innermost ring is a little wider than the gaps between the others.
  const step = R / (s.rings + 0.4);
  const half = Math.min(s.bar, WIDEST * step) / 2;
  // The discs lying over it: two in the next row, and the one below in the row after.
  const over = [[-a / 2, -ROW * a], [a / 2, -ROW * a], [0, -2 * ROW * a]].map((c) => disc(c as Vec2, R + half));
  return span(1, s.rings).flatMap((k) => {
    const outside = disc([0, 0], R - (k - 1) * step - half);
    const gap = k < s.rings ? subtractRegions([outside], [disc([0, 0], R - k * step + half)]) : [outside];
    // One disc after another: they overlap each other.
    return over.reduce((left, o) => subtractRegions(left, [o]), gap);
  });
}

export const waves: PatternDef = {
  id: "waves",
  settings: [mm("size", 48, 12, 150), mm("bar", 2, 0.5, 15), count("rings", 3, 1, 6)],
  cost: ({ r, settings: s }) => ((2 * r) / s.size + 2) * ((2 * r) / (ROW * s.size) + 6) * s.rings * 60,
  draw(c) {
    const { r, settings: { size: a } } = c;
    const one = wave(c);
    const across = Math.ceil(r / a) + 1, up = Math.ceil(r / (ROW * a)) + 3;
    return span(-up, up).flatMap((j) => span(-across, across).flatMap((i) => {
      const x = (i + (j % 2 ? 0.5 : 0)) * a, y = j * ROW * a;
      const at = (l: Vec2[]) => l.map(([u, v]): Vec2 => [u + x, v + y]);
      return one.map((h) => ({ outer: at(h.outer), holes: h.holes.map(at) }));
    }));
  },
};
