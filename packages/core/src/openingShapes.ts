// Openings made of several holes: a grille for a fan, and an uploaded drawing.

import { type Vec2, circleLoop } from "./geometry.js";
import { type PatternArtwork, artworkShapes } from "./patterns/index.js";

/** The usual square fans: side, distance between the screws, and the hole a screw goes through, mm. */
export const FANS = [
  { size: 40, screws: 32, hole: 3.5 },
  { size: 50, screws: 40, hole: 4.5 },
  { size: 60, screws: 50, hole: 4.5 },
  { size: 70, screws: 60, hole: 4.5 },
  { size: 80, screws: 71.5, hole: 4.5 },
  { size: 92, screws: 82.5, hole: 4.5 },
  { size: 120, screws: 105, hole: 4.5 },
  { size: 140, screws: 124.5, hole: 4.5 },
] as const;

/** The largest fan no wider than this, or null when even the smallest is. */
export const fanWithin = (width: number) => [...FANS].reverse().find((f) => f.size <= width + 1e-6) ?? null;

/** Bars of the grille, and about how wide its slots are, mm: too narrow for a finger. */
const BAR = 3, SLOT = 6;

/**
 * A fan's holes, centred on the origin: its four screws, and either one round
 * opening or a grille of ring slots between straight spokes, closed in the
 * middle where the fan's hub is.
 */
export function fanLoops(size: number, open = false): Vec2[][] {
  const fan = fanWithin(size) ?? FANS[0];
  const s = fan.screws / 2;
  const screws = [[-s, -s], [s, -s], [s, s], [-s, s]].map(([x, y]) => circleLoop(x, y, fan.hole / 2));
  // Inside the frame, and a bar's width clear of the screws.
  const R = Math.min(fan.size / 2 - 2, Math.SQRT2 * s - fan.hole / 2 - BAR);
  if (open) return [...screws, circleLoop(0, 0, R)];
  const hub = 0.14 * fan.size;
  const rings = Math.max(1, Math.round((R - hub + BAR) / (SLOT + BAR)));
  const slot = (R - hub + BAR) / rings - BAR;
  const spokes = fan.size < 80 ? 4 : 8;
  const slots: Vec2[][] = [];
  for (let k = 0; k < rings; k++) {
    const r0 = hub + k * (slot + BAR), r1 = r0 + slot;
    for (let i = 0; i < spokes; i++) {
      // On the diagonals first, towards the screws. Every spoke is as wide all along.
      const from = Math.PI / 4 + (i * 2 * Math.PI) / spokes, to = from + (2 * Math.PI) / spokes;
      const arc = (r: number, back: boolean) => {
        const side = Math.asin(BAR / 2 / r), a = from + side, b = to - side;
        const n = Math.max(4, Math.ceil(((b - a) * r) / 1.5));
        const pts = Array.from({ length: n + 1 }, (_, j): Vec2 => {
          const t = a + ((b - a) * j) / n;
          return [r * Math.cos(t), r * Math.sin(t)];
        });
        return back ? pts.reverse() : pts;
      };
      slots.push([...arc(r1, false), ...arc(r0, true)]);
    }
  }
  return [...screws, ...slots];
}

const SHAPES = new WeakMap<PatternArtwork, Vec2[][]>();

/** A drawing's holes at its own size, centred on the origin: see artworkShapes. */
export function artworkLoops(art: PatternArtwork): Vec2[][] {
  let loops = SHAPES.get(art);
  if (!loops) SHAPES.set(art, (loops = artworkShapes(art).map((r) => r.outer)));
  return loops;
}
