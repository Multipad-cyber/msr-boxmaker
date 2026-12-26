// A Celtic braid: strands crossing at 45°, over and under by turns, that curve
// back at the edge or run in under a frame. Unlike the other patterns it is
// made for the rectangle it fills, so that it always comes out in whole loops.

import { type Region, type Vec2, clipLines, orientLoop, rectLoop, strokeLines, subtractRegions } from "../geometry.js";
import { type FitContext, type Fitted, type PatternContext, type PatternDef, choice, mm } from "./kit.js";

// The braid is laid out on a grid of half the strands' spacing. Strands cross
// at the points (a, b) with a + b odd. A rising strand lies on top where a is
// even, a falling one where it is odd, so along any strand over and under
// alternate - round the loops at the edges too.
const crossing = (a: number, b: number) => (a + b) % 2 !== 0;
const onTop = (a: number, rising: boolean) => (a % 2 === 0) === rising;

/** From a side loop's extreme to the grid's edge, in grid steps. */
const INSET = 2 - Math.SQRT2;
/** Widest strand, in grid steps: wider, the corner loops would close up. */
const WIDEST = 0.98;

/** A stretch of a strand from one crossing to the next, on the grid. */
interface Stretch { line: Vec2[]; from: Vec2; to: Vec2 }

const lerp = (p: Vec2, q: Vec2, n: number): Vec2[] =>
  Array.from({ length: n + 1 }, (_, i): Vec2 => [p[0] + ((q[0] - p[0]) * i) / n, p[1] + ((q[1] - p[1]) * i) / n]);

/** The straight stretches among the crossings with a0 ≤ a ≤ a1, b0 ≤ b ≤ b1. */
function straight(a0: number, a1: number, b0: number, b1: number): Stretch[] {
  const out: Stretch[] = [];
  for (let a = a0; a < a1; a++)
    for (let b = b0; b <= b1; b++) {
      if (!crossing(a, b)) continue;
      for (const s of [1, -1]) if (b + s >= b0 && b + s <= b1) out.push({ line: lerp([a, b], [a + 1, b + s], 8), from: [a, b], to: [a + 1, b + s] });
    }
  return out;
}

/** The loops that close a braid of A by B steps: along its sides, and round its corners. */
function loops(A: number, B: number): Stretch[] {
  const out: Stretch[] = [];
  const n = 24;
  // On a side: a quarter circle, leaving either crossing along its strand.
  const side = (at: (along: number, inward: number) => Vec2, length: number) => {
    for (let k = 3; k < length - 1; k += 2) {
      const line = Array.from({ length: n + 1 }, (_, i) => {
        const t = -Math.PI / 4 + (i * Math.PI) / 2 / n;
        return at(k + Math.SQRT2 * Math.sin(t), 2 - Math.SQRT2 * Math.cos(t));
      });
      out.push({ line, from: at(k - 1, 1), to: at(k + 1, 1) });
    }
  };
  side((s, i) => [i, s], B);
  side((s, i) => [A - i, s], B);
  side((s, i) => [s, i], A);
  side((s, i) => [s, B - i], A);
  // Round a corner: a wide bow from the last crossing on one side to the first on the other.
  const reach = 0.963;
  for (const fx of [false, true])
    for (const fy of [false, true]) {
      const at = (x: number, y: number): Vec2 => [fx ? A - x : x, fy ? B - y : y];
      const p = [[1, 2], [1 - reach, 2 - reach], [2 - reach, 1 - reach], [2, 1]];
      const line = Array.from({ length: n + 1 }, (_, i) => {
        const t = i / n, w = [(1 - t) ** 3, 3 * (1 - t) ** 2 * t, 3 * (1 - t) * t * t, t ** 3];
        return at(w.reduce((s, k, j) => s + k * p[j][0], 0), w.reduce((s, k, j) => s + k * p[j][1], 0));
      });
      out.push({ line, from: at(1, 2), to: at(2, 1) });
    }
  return out;
}

/** A line's copy `d` to its left. */
function beside(line: Vec2[], d: number): Vec2[] {
  return line.map(([x, y], i): Vec2 => {
    const p = line[Math.max(i - 1, 0)], q = line[Math.min(i + 1, line.length - 1)];
    const l = Math.hypot(q[0] - p[0], q[1] - p[1]);
    return [x - (d * (q[1] - p[1])) / l, y + (d * (q[0] - p[0])) / l];
  });
}

/** The part of a line within `d` of its point `mid`, measured along it. */
function around(line: Vec2[], mid: number, d: number): Vec2[] {
  const walk = (step: 1 | -1) => {
    const out: Vec2[] = [];
    let left = d;
    for (let i = mid; line[i + step] && left > 1e-9; i += step) {
      const [p, q] = [line[i], line[i + step]], l = Math.hypot(q[0] - p[0], q[1] - p[1]), t = Math.min(1, left / l);
      out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]);
      left -= l;
    }
    return out;
  };
  return [...walk(-1).reverse(), line[mid], ...walk(1)];
}

/** How many grid steps and how wide a strand, for a rectangle and the spacing asked for. */
function layout({ w, h, settings: s }: FitContext) {
  const looped = s.border === 0;
  // At least two spacings each way; in a rectangle too small for that, all of it smaller.
  const size = Math.min(s.size, Math.min(w, h) / 2);
  let bar = Math.min((s.bar * size) / s.size, (WIDEST * size) / 2) * 0.999;
  // With loops the outermost strands' edges touch the rectangle; with a frame the grid does.
  const steps = (l: number) => 2 * Math.max(2, Math.round(looped ? ((l - bar) / (size / 2) + 2 * INSET) / 2 : l / size));
  const [A, B] = [steps(w), steps(h)];
  const step = (l: number, n: number) => (looped ? (l - bar) / (n - 2 * INSET) : l / n);
  // Narrower where the grid came out finer than asked for; then it reaches out that much further.
  bar = Math.min(bar, WIDEST * Math.min(step(w, A), step(h, B)));
  return { looped, A, B, hx: step(w, A), hy: step(h, B), bar };
}

function fit(c: FitContext): Fitted {
  const { looped, A, B, hx, hy, bar } = layout(c);
  const grid = looped ? [...straight(1, A - 1, 1, B - 1), ...loops(A, B)] : straight(-1, A + 1, -1, B + 1);
  const scaled = (l: Vec2[]) => l.map(([x, y]): Vec2 => [(x - A / 2) * hx, (y - B / 2) * hy]);

  // Every stretch is on top at one of its ends and dives at the other. The two
  // on top at a crossing make one visible run of strand.
  const runs = new Map<string, Vec2[][]>();
  for (const s of grid) {
    const e = s.line, n = e.length - 1;
    // How the strand goes through its first crossing says which way it runs there.
    const rising = (e[1][0] - e[0][0]) * (e[1][1] - e[0][1]) > 0;
    const first = onTop(s.from[0], rising);
    const line = scaled(first ? e : [e[n], ...e.slice(1, n).reverse(), e[0]]);
    const key = (first ? s.from : s.to).join();
    runs.set(key, [...(runs.get(key) ?? []), line]);
  }
  // How far along the upper strand the lower one reaches where they cross, at
  // the angle they cross at, and some more where either bends; but short of
  // the next strand along.
  const turn = 2 * Math.atan(hy / hx);
  const reach = Math.min((bar / 2) * ((1 + Math.abs(Math.cos(turn))) / Math.sin(turn)) + 0.3 * bar + 0.1, Math.hypot(hx, hy) - bar / 2 - 0.05);
  const edges: Vec2[][] = [], bridges: Vec2[][] = [];
  for (const halves of runs.values()) {
    const [p, q] = halves;
    const line = q ? [...p.slice(1).reverse(), ...q] : p;
    edges.push(beside(line, bar / 2), beside(line, -bar / 2));
    // Where it covers the strand below: a hair narrower, so its own edges stay.
    const over = around(line, q ? p.length - 1 : 0, reach);
    bridges.push([...beside(over, bar / 2 - 0.02), ...beside(over, 0.02 - bar / 2).reverse()]);
  }
  const rect = rectLoop({ x0: -c.w / 2, y0: -c.h / 2, x1: c.w / 2, y1: c.h / 2 });
  const all = rectLoop({ x0: -c.w, y0: -c.h, x1: c.w, y1: c.h });
  const shown = clipLines(edges, [all, ...bridges]);
  const lines = looped ? shown : clipLines(shown, [rect]);
  const strands = strokeLines(grid.map((s) => scaled(s.line)), bar);
  // Looped, only what the strands enclose is cut: outside them the board goes on.
  const holes: Region[] = looped
    ? strands.flatMap((r) => r.holes).map((l) => ({ outer: orientLoop(l, true), holes: [] }))
    : subtractRegions([{ outer: orientLoop(rect, true), holes: [] }], strands);
  return { holes, lines: looped ? lines : [...lines, [...rect, rect[0]]] };
}

const squareOf = ({ r, settings }: PatternContext): FitContext => ({ w: 2 * r, h: 2 * r, settings });

export const braid: PatternDef = {
  id: "braid",
  settings: [mm("size", 24, 8, 100), mm("bar", 8, 2, 45), choice("border", ["loops", "frame"])],
  cost: ({ r, settings: s }) => ((2 * r) / s.size + 3) ** 2 * 60,
  draw: (c) => fit(squareOf(c)).holes,
  engrave: (c) => fit(squareOf(c)).lines,
  fit,
};
