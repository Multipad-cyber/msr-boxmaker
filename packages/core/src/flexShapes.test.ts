import { describe, expect, it } from "vitest";
import {
  type BendCuts, type CutStyle, type FlexPattern, CUT_STYLES, DEFAULT_BEND_CUTS, HEX, POPLAR_PLYWOOD, SPIRAL, STYLE_INFO,
  autoHole, cutLength, cutShape, flexLines, flexPieces, planFlex, spacingFloor, spiralCount, spiralHoldsTo, widthForCut,
} from "./flex.js";
import { bendCutLines, bendLinePositions, patternReach, spacingForLines, spiralLines } from "./flexShapes.js";
import { type BoxParams, DEFAULT_BOX, buildBox, outerSize } from "./box.js";
import { flexTabRoots, roundLayout } from "./round.js";
import type { Vec2 } from "./geometry.js";

const auto = { ...DEFAULT_BEND_CUTS, mode: "auto" as const };
const opts = { fingerWidth: 12, minFingers: 0, fingerOverhang: 0, kerf: 0.1 };
const vs = (l: Vec2[]) => l.map((q) => q[1]);

/** A pattern for a 4 mm board at R30 on a 40 mm wall, as auto plans it. */
const planned = (style: CutStyle, holes = false): FlexPattern =>
  planFlex({ ...auto, style, holes }, POPLAR_PLYWOOD, 30, 4, 40).pattern;

/**
 * Whether the wood either side of a stretch's cuts still hangs together: the
 * strip from u = 0 to 40, v = 0 to 40, cut on 4 to 36, kerf 0.1 drawn as it
 * burns. Slot and hole insides fall out; what matters is that the two ends
 * stay joined.
 */
function holdsTogether(paths: Vec2[][]): boolean {
  const cell = 0.04, W = Math.round(40 / cell), H = Math.round(40 / cell);
  const cut = new Uint8Array(W * H);
  const half = 0.05 + cell / 2;
  for (const l of paths)
    for (let i = 0; i + 1 < l.length; i++) {
      const [ax, ay] = l[i], [bx, by] = l[i + 1];
      const x0 = Math.max(0, Math.floor((Math.min(ax, bx) - half) / cell)), x1 = Math.min(W - 1, Math.ceil((Math.max(ax, bx) + half) / cell));
      const y0 = Math.max(0, Math.floor((Math.min(ay, by) - half) / cell)), y1 = Math.min(H - 1, Math.ceil((Math.max(ay, by) + half) / cell));
      const dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy || 1e-12;
      for (let x = x0; x <= x1; x++)
        for (let y = y0; y <= y1; y++) {
          const px = (x + 0.5) * cell, py = (y + 0.5) * cell;
          const t = Math.min(Math.max(((px - ax) * dx + (py - ay) * dy) / len2, 0), 1);
          if (Math.hypot(px - ax - t * dx, py - ay - t * dy) <= half) cut[y * W + x] = 1;
        }
    }
  const seen = new Uint8Array(W * H);
  const stack = [Math.floor(H / 2) * W + 1];
  seen[stack[0]] = 1;
  while (stack.length) {
    const k = stack.pop()!, x = k % W, y = (k - x) / W;
    for (const [nx, ny] of [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]]) {
      if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
      const n = ny * W + nx;
      if (!seen[n] && !cut[n]) { seen[n] = 1; stack.push(n); }
    }
  }
  return seen[Math.floor(H / 2) * W + W - 2] === 1;
}

describe("every cut style", () => {
  for (const style of CUT_STYLES)
    for (const holes of STYLE_INFO[style].holes ? [false, true] : [false]) {
      const name = `${style}${holes ? " with holes" : ""}`;
      const s = planned(style, holes);
      const paths = bendCutLines(4, 36, 0, 40, s, 0.1);
      it(`${name}: cuts something, inside the stretch and no further past the edges than the kerf`, () => {
        expect(paths.length).toBeGreaterThan(0);
        for (const l of paths)
          for (const [u, v] of l) {
            expect(u).toBeGreaterThanOrEqual(4 - 1e-6);
            expect(u).toBeLessThanOrEqual(36 + 1e-6);
            expect(v).toBeGreaterThanOrEqual(-0.1 - 1e-6);
            expect(v).toBeLessThanOrEqual(40.1 + 1e-6);
          }
      });
      it(`${name}: leaves the wall in one piece`, () => {
        expect(holdsTogether(paths)).toBe(true);
      });
      it(`${name}: puts its lines where the sidebar counts them`, () => {
        expect(bendLinePositions(4, 36, s).length).toBeGreaterThanOrEqual(2);
      });
    }
  it("cuts a wall right through when there are no gaps left standing - the check above can fail", () => {
    expect(holdsTogether([[[20, -0.1], [20, 40.1]]])).toBe(false);
  });
  it("keeps cuts that do not meet apart by a good share of the spacing", () => {
    for (const style of CUT_STYLES.filter((c) => c !== "spiral")) {
      const s = planned(style, true);
      const paths = bendCutLines(4, 36, 0, 40, s, 0.1);
      let closest = Infinity;
      for (let i = 0; i < paths.length; i++)
        for (let j = i + 1; j < paths.length; j++) {
          const meet = paths[i].some((p) => paths[j].some((q) => Math.hypot(p[0] - q[0], p[1] - q[1]) < 1e-9));
          if (meet) continue;
          for (const p of paths[i]) for (const q of paths[j]) closest = Math.min(closest, Math.hypot(p[0] - q[0], p[1] - q[1]));
        }
      expect(closest, style).toBeGreaterThan(0.25 * s.distance);
    }
  });
});

describe("holes at the cut ends", () => {
  const pattern: FlexPattern = { distance: 2, connection: 3, width: 20, hole: 0.6 };
  const plain = flexLines(10, 40, 0, 50, pattern, 0.1);
  const holes = bendCutLines(10, 40, 0, 50, pattern, 0.1);
  it("cut the same lines, reaching just as far, with a hole where a cut stops in the wood", () => {
    expect(holes).toHaveLength(plain.length);
    holes.forEach((l, i) => {
      expect(l[0][0]).toBeCloseTo(plain[i][0][0], 9);
      expect(Math.min(...vs(l))).toBeCloseTo(Math.min(...vs(plain[i])), 9);
      expect(Math.max(...vs(l))).toBeCloseTo(Math.max(...vs(plain[i])), 9);
      const inner = vs(plain[i]).filter((v) => v > -0.1 + 1e-6 && v < 50.1 - 1e-6).length;
      expect(l.length > 2).toBe(inner > 0);
    });
  });
  it("are as wide as asked, kerf included", () => {
    const l = holes.find((q) => q.length > 2)!;
    const xs = l.map((q) => q[0]);
    expect(Math.max(...xs) - Math.min(...xs) + 0.1).toBeCloseTo(0.6, 2);
  });
  it("go only where a cut stops, not where a slot's sides meet its tails", () => {
    const lens = bendCutLines(4, 36, 0, 40, { ...planned("lens"), hole: 0.8 }, 0.1);
    const plainLens = bendCutLines(4, 36, 0, 40, planned("lens"), 0.1);
    // The slots' second sides come out as they were.
    const sides = (ls: Vec2[][]) => ls.filter((l) => l[0][1] > 0 && l[l.length - 1][1] < 40 && Math.abs(l[0][0] - l[l.length - 1][0]) < 1e-9 && l.length === 25);
    expect(sides(lens)).toEqual(sides(plainLens));
  });
  it("are a third of the spacing on auto, between 0.3 and 1 mm, and hold no tighter than plain ends", () => {
    const plainPlan = planFlex(auto, POPLAR_PLYWOOD, 30, 4, 50);
    const holed = planFlex({ ...auto, holes: true }, POPLAR_PLYWOOD, 30, 4, 50);
    expect(holed.pattern.distance).toBe(plainPlan.pattern.distance);
    expect(holed.holds).toBe(plainPlan.holds);
    expect(holed.pattern.hole).toBe(autoHole(plainPlan.pattern.distance));
    expect(autoHole(2)).toBeCloseTo(0.65, 9);
    expect(autoHole(6)).toBe(1);
  });
  it("are left off spirals", () => {
    expect(planFlex({ ...auto, style: "spiral", holes: true }, POPLAR_PLYWOOD, 30, 4, 50).pattern.hole).toBeUndefined();
  });
});

describe("lines that sway or open", () => {
  it("sway every line alike, so the strips between them keep their width", () => {
    for (const style of ["wave", "zigzag", "steps", "arc"] as const) {
      const s = planned(style);
      const paths = bendCutLines(4, 36, 0, 40, s, 0.1);
      // Any two cuts at the same height lie a whole number of spacings apart.
      const first = new Map<string, number>();
      for (const l of paths)
        for (const [u, v] of l) {
          const key = v.toFixed(6), was = first.get(key);
          if (was === undefined) first.set(key, u);
          else {
            const k = (u - was) / s.distance;
            expect(k, `${style} at v ${key}`).toBeCloseTo(Math.round(k), 6);
          }
        }
      // And they swing as far as asked: a wave crest to trough, an arc its depth.
      const at = bendLinePositions(4, 36, s);
      const swing = paths.flatMap((l) => l.map(([u]) => u - at[0] - Math.round((u - at[0]) / s.distance) * s.distance));
      if (style !== "arc") expect(Math.max(...swing) - Math.min(...swing), style).toBeCloseTo(s.amount!, 1);
    }
  });
  it("fill the bend alike at every height, wrapping round what sways past an end", () => {
    // Where the cuts cross a height, as many as straight lines of the same
    // layout, all a whole number of spacings apart and inside the lines' own band.
    const crossings = (paths: Vec2[][], v: number) => paths.flatMap((l) =>
      l.slice(1).flatMap((q, i) => {
        const p = l[i];
        return (p[1] - v) * (q[1] - v) < 0 ? [p[0] + ((v - p[1]) / (q[1] - p[1])) * (q[0] - p[0])] : [];
      }));
    for (const style of ["arc", "wave", "zigzag", "steps"] as const)
      for (const amount of [undefined, 9]) {
        const s = { ...planned(style), ...(amount ? { amount } : {}) };
        const paths = bendCutLines(4, 60, 0, 40, s, 0.1);
        const at = bendLinePositions(4, 60, s);
        expect(at.length, style).toBeGreaterThanOrEqual(2);
        // Straight lines on the same stretch: one line fewer, half a spacing in
        // from each end, where an odd number would have wrapped.
        const plainStyle = { ...s, style: "straight" as const, amount: undefined };
        const half = at.length === bendLinePositions(4, 60, plainStyle).length ? 0 : s.distance / 2;
        if (s.amount! / 2 > s.distance / 2) expect(at.length % 2, `${style} lines`).toBe(0);
        const straight = bendCutLines(4 + half, 60 - half, 0, 40, plainStyle, 0.1);
        for (let v = 0.0137; v < 40; v += 0.731) {
          const cuts = crossings(paths, v), plain = crossings(straight, v);
          expect(cuts.length, `${style} ${amount} at ${v}`).toBe(plain.length);
          for (const u of cuts) {
            expect(u).toBeGreaterThanOrEqual(at[0] - s.distance / 2 - 1e-9);
            expect(u).toBeLessThanOrEqual(at[at.length - 1] + s.distance / 2 + 1e-9);
            const k = (u - cuts[0]) / s.distance;
            // The cuts are polylines: next to a piece's end, to a hundredth of a spacing.
            expect(k, `${style} ${amount} at ${v}`).toBeCloseTo(Math.round(k), 2);
          }
        }
      }
  });
  it("cut bones as one slot each, round at an end in the wood, as long as the straight piece", () => {
    const s = planned("bone");
    const kerf = 0.1;
    const bones = bendCutLines(4, 36, 0, 40, s, kerf), plain = bendCutLines(4, 36, 0, 40, { ...s, style: "straight", hole: undefined }, kerf);
    expect(bones).toHaveLength(plain.length);
    bones.forEach((l, i) => {
      const [a, b] = [plain[i][0][1], plain[i][1][1]];
      const inner = (v: number) => v > -kerf + 1e-6 && v < 40 + kerf - 1e-6;
      // Reaches just as far as the straight piece, no further.
      expect(Math.min(...vs(l))).toBeCloseTo(Math.min(a, b), 6);
      expect(Math.max(...vs(l))).toBeCloseTo(Math.max(a, b), 6);
      // Closed where both ends stop in the wood.
      const closed = Math.hypot(l[0][0] - l[l.length - 1][0], l[0][1] - l[l.length - 1][1]) < 1e-9;
      expect(closed).toBe(inner(a) && inner(b));
      // The round end, a radius in from the piece's end, is as wide as asked.
      for (const end of [a, b].filter(inner)) {
        const r = (s.hole! - kerf) / 2, at = end + (end === Math.min(a, b) ? r : -r);
        const us = l.filter((q) => Math.abs(q[1] - at) < 0.02).map((q) => q[0]);
        expect(Math.max(...us) - Math.min(...us)).toBeCloseTo(2 * r, 1);
      }
    });
  });
  it("take no extra holes: bones have their own round ends", () => {
    const plan = planFlex({ ...auto, style: "bone", holes: true }, POPLAR_PLYWOOD, 30, 4, 40);
    expect(plan.pattern.hole).toBeCloseTo(0.45 * plan.pattern.distance, 1);
    expect(bendCutLines(4, 36, 0, 40, plan.pattern, 0.1)).toEqual(bendCutLines(4, 36, 0, 40, planned("bone"), 0.1));
  });
  it("open slots no wider than leaves wood beside them", () => {
    const s = { ...planned("lens"), amount: 99 };
    const paths = bendCutLines(4, 36, 0, 40, s, 0.1);
    const at = bendLinePositions(4, 36, s);
    for (const l of paths) for (const [u] of l) expect(Math.min(...at.map((x) => Math.abs(u - x)))).toBeLessThanOrEqual(0.4 * s.distance + 1e-9);
  });
  it("take their sway or slot from the spacing on auto, and by hand as given", () => {
    const S = planned("wave").distance;
    expect(planned("wave").amount).toBeCloseTo(0.8 * S, 1);
    expect(planned("lens").amount).toBeCloseTo(0.4 * S, 1);
    expect(planFlex({ ...DEFAULT_BEND_CUTS, mode: "manual", style: "wave", amount: 2.5 }, POPLAR_PLYWOOD, 30, 4, 40).pattern.amount).toBe(2.5);
  });
});

describe("hex", () => {
  it("forks at the cut ends, its lines half a step apart", () => {
    const s = planned("hex");
    const paths = bendCutLines(4, 36, 0, 40, s, 0.1);
    const branches = paths.filter((l) => l.length === 2 && l[0][0] !== l[1][0]);
    expect(branches.length).toBeGreaterThan(0);
    for (const b of branches) expect(Math.abs(b[1][0] - b[0][0])).toBeCloseTo(HEX.spread * s.distance, 9);
  });
  it("on auto, leaves a fork's tip as much wood beside the next line as straight lines leave", () => {
    for (const t of [3, 4, 6]) {
      const s = planFlex({ ...auto, style: "hex" }, POPLAR_PLYWOOD, 40, t, 60).pattern;
      expect((1 - HEX.spread) * s.distance).toBeGreaterThanOrEqual(spacingFloor(t) - 1e-9);
    }
  });
});

describe("spirals", () => {
  const S = 6, kerf = 0.1;
  const paths = spiralLines(10, 50, 0, 50, S, kerf);
  const at = bendLinePositions(10, 50, { distance: S, connection: 0, width: 0, style: "spiral" });
  it("run every line from edge to edge, the lines in turn with one spiral fewer", () => {
    const n = spiralCount(50, S);
    expect(paths.filter((l) => l[0][1] === -kerf)).toHaveLength(at.length);
    expect(paths.filter((l) => l[l.length - 1][1] === 50 + kerf)).toHaveLength(at.length);
    const even = Math.ceil(at.length / 2), odd = Math.floor(at.length / 2);
    expect(paths).toHaveLength(even * (n + 1) + odd * n);
  });
  it("leave the planned wood between any two cuts", () => {
    let closest = Infinity;
    for (let i = 0; i < paths.length; i++)
      for (let j = i + 1; j < paths.length; j++)
        for (const p of paths[i]) for (const q of paths[j]) closest = Math.min(closest, Math.hypot(p[0] - q[0], p[1] - q[1]));
    expect(closest).toBeGreaterThan(0.95 * SPIRAL.pitch * S);
  });
  it("match the simulation on 4 mm board", () => {
    expect(spiralHoldsTo(4, 4, POPLAR_PLYWOOD) - 4).toBeCloseTo(4.1, 1);
    expect(spiralHoldsTo(8, 4, POPLAR_PLYWOOD) - 4).toBeCloseTo(7.6, 1);
  });
  it("on auto, keep the wood between the arms at least what straight lines keep, and hold the bend", () => {
    for (const t of [4, 6, 8]) {
      const plan = planFlex({ ...auto, style: "spiral" }, POPLAR_PLYWOOD, 60, t, 80);
      expect(SPIRAL.pitch * plan.pattern.distance).toBeGreaterThanOrEqual(spacingFloor(t) - 1e-9);
      expect(plan.pattern.distance).toBeLessThanOrEqual(Math.max(2 * t, spacingFloor(t) / SPIRAL.pitch + 0.05));
      expect(plan.holds).toBeLessThanOrEqual(plan.radius);
      expect(plan.pieces).toBe(spiralCount(80, plan.pattern.distance));
    }
  });
  it("have no room on a wall too low for two of them", () => {
    expect(spiralLines(0, 60, 0, 12, 6)).toEqual([]);
  });
});

describe("cut styles on every bent box", () => {
  const shapes = [{ corners: "rounded" as const }, { shape: "stadium" as const }, { shape: "round" as const }];
  it("cut every style wherever straight lines go", () => {
    for (const over of shapes)
      for (const style of CUT_STYLES) {
        const p = { ...DEFAULT_BOX, ...over, flex: { ...DEFAULT_BEND_CUTS, style, holes: true } } as BoxParams;
        const solved = buildBox(p, opts);
        for (const q of solved.parts.filter((x) => x.panel.bend))
          expect(q.panel.bendCuts?.length, `${JSON.stringify(over)} ${style}`).toBeGreaterThan(0);
        expect(solved.warnings.filter((w) => w.code === "bendTooSmall"), `${JSON.stringify(over)} ${style}`).toHaveLength(0);
      }
  });
  it("cut a round box's wall all the way round, stopping short where its tabs join it", () => {
    for (const over of [{}, { width: 200, depth: 140, height: 90, thickness: { ...DEFAULT_BOX.thickness, wall: 4, bottom: 6 } }]) {
      const p = { ...DEFAULT_BOX, ...over, shape: "round" } as BoxParams;
      const L = roundLayout(p, outerSize(p));
      for (const style of CUT_STYLES) {
        const wall = buildBox({ ...p, flex: { ...DEFAULT_BEND_CUTS, style } }, opts).parts.find((q) => q.panel.bend)!;
        const cuts = wall.panel.bendCuts!, S = wall.panel.flexPlan!.pattern.distance;
        // The tabs, from the wall's outline: where it reaches down to 0.
        const xs = wall.regions[0].outer.filter((q) => Math.abs(q[1]) < 1e-6).map((q) => q[0]).sort((a, b) => a - b);
        const tabAt = xs.filter((_, i) => i % 2 === 0).map((x, i) => (x + xs[2 * i + 1]) / 2);
        expect(tabAt.length, style).toBe(L.tabs.angles.length);
        const roots = flexTabRoots(tabAt, L.tabs.width, L.t, L.tb, L.H - L.tt);
        const inside = (q: Vec2) => roots.some((r) => q[0] > r.x0 + 1e-6 && q[0] < r.x1 - 1e-6 && q[1] > r.y0 + 1e-6 && q[1] < r.y1 - 1e-6);
        for (const l of cuts)
          l.forEach((q, i) => {
            expect(inside(q), style).toBe(false);
            if (i) expect(inside([(q[0] + l[i - 1][0]) / 2, (q[1] + l[i - 1][1]) / 2]), style).toBe(false);
          });
        // No stretch of the wall goes uncut: lines all the way round.
        const us = [...new Set(cuts.flatMap((l) => l.map((q) => Math.round(q[0] * 1000) / 1000)))].sort((a, b) => a - b);
        const gap = Math.max(...us.slice(1).map((u, i) => u - us[i]));
        expect(gap, style).toBeLessThan(1.5 * S);
      }
    }
  });
  it("reach no further either side of a line than patternReach says", () => {
    for (const style of CUT_STYLES) {
      const s = planned(style, STYLE_INFO[style].holes);
      const paths = bendCutLines(4, 36, 0, 40, s, 0.1);
      const at = bendLinePositions(4, 36, s);
      for (const l of paths)
        for (const [u] of l) expect(Math.min(...at.map((x) => Math.abs(u - x))), style).toBeLessThanOrEqual(patternReach(s) + 1e-6);
    }
  });
});

describe("cuts set by hand", () => {
  const hand = (over: Partial<BendCuts>): FlexPattern =>
    planFlex({ ...DEFAULT_BEND_CUTS, mode: "manual", ...over }, POPLAR_PLYWOOD, 30, 4, 40).pattern;
  /** Each style's knobs, turned to sensible values and as far as they go either way. */
  const turns: [CutStyle, Partial<BendCuts>][] = [
    ...(["straight", "wave", "zigzag", "steps", "arc", "lens", "diamond", "bone"] as const).flatMap((style): [CutStyle, Partial<BendCuts>][] =>
      [5, 13, 24, 31, 999].map((cut) => [style, { exact: true, width: widthForCut(cut, 2, 40), connection: 2, amount: 1 }])),
    ["wave", { repeat: 0 }], ["wave", { repeat: 25, amount: 3 }], ["zigzag", { repeat: 7 }], ["steps", { repeat: 99 }],
    ["lens", { open: 0 }], ["lens", { open: 1, amount: 99 }], ["diamond", { open: 0.3 }],
    ["bone", { neck: 0 }], ["bone", { neck: 9 }],
    ...[1, 2, 5, 999].flatMap((count): [CutStyle, Partial<BendCuts>][] => [
      ["hex", { distance: 3, count }], ["hex", { distance: 3, count, long: 999, reach: 999 }], ["hex", { distance: 3, count, long: 6, reach: 999 }],
      ["hex", { distance: 3, count, long: 0, reach: 0 }],
      ["spiral", { distance: 5, count }], ["spiral", { distance: 5, count, across: 999, arm: 0 }], ["spiral", { distance: 5, count, across: 4, arm: 99 }],
    ]),
  ];
  for (const wanted of CUT_STYLES) it(`leave the wall in one piece, however far they are turned: ${wanted}`, () => {
    for (const [style, over] of turns.filter(([of]) => of === wanted))
      for (const holes of STYLE_INFO[style].holes ? [false, true] : [false]) {
        const s = hand({ style, holes, ...over });
        const paths = bendCutLines(4, 36, 0, 40, s, 0.1);
        // Where a swaying line wraps round, the hole at its new end may bulge past the stretch by its radius.
        const past = 1e-6 + (["wave", "zigzag", "steps", "arc"].includes(style) ? (s.hole ?? 0) / 2 : 0);
        const name = `${style} ${JSON.stringify(over)} ${holes}`;
        expect(paths.length, name).toBeGreaterThan(0);
        expect(holdsTogether(paths), name).toBe(true);
        for (const l of paths)
          for (const [u, v] of l) {
            expect(u >= 4 - past && u <= 36 + past && v >= -0.1 - 1e-6 && v <= 40.1 + 1e-6, name).toBe(true);
          }
      }
  });
  it("are as long as asked, and still cut every fibre", () => {
    for (const cut of [9, 13, 20, 27.5, 34, 37]) {
      const s = hand({ exact: true, connection: 2, width: widthForCut(cut, 2, 40) });
      expect(cutLength(s, 40), `${cut}`).toBeCloseTo(cut, 6);
      const lines = flexLines(4, 36, 0, 40, s);
      expect(Math.max(...lines.map((l) => Math.abs(l[1][1] - l[0][1]))), `${cut}`).toBeCloseTo(cut, 6);
      for (let v = 0.05; v < 40; v += 0.1) expect(lines.some((l) => v >= Math.min(l[0][1], l[1][1]) && v <= Math.max(l[0][1], l[1][1])), `${cut} at ${v}`).toBe(true);
    }
  });
  it("cut what whole pieces cut where they fill the wall", () => {
    for (const n of [1, 2, 3, 4, 5]) {
      const s: FlexPattern = { distance: 2, connection: 2, width: 38 / n };
      const key = (ls: Vec2[][]) => ls.map((l) => [...l].sort((a, b) => a[1] - b[1]).flat().map((x) => x.toFixed(6)).join()).sort();
      expect(key(flexLines(4, 36, 0, 40, { ...s, exact: true }))).toEqual(key(flexLines(4, 36, 0, 40, s)));
      expect(flexPieces(s, 40)).toBe(n);
    }
  });
  it("come in as many lines as asked, or one more where the style wants an even number", () => {
    for (const style of CUT_STYLES)
      for (const n of [2, 5, 8]) {
        for (const over of style === "hex" ? [{}, { count: 3, reach: 3.8 }] : [{}]) {
          const at = (distance: number) => hand({ style, amount: 1, ...over, distance });
          const got = bendLinePositions(4, 60, at(spacingForLines(4, 60, at, n))).length;
          expect([n, n + 1], `${style} ${n}`).toContain(got);
        }
      }
  });
  it("take hex and spiral sizes as given", () => {
    const hex = hand({ style: "hex", distance: 4, count: 2, long: 12, reach: 1.5 });
    expect(cutShape(hex, 40)).toEqual({ count: 2, long: 12, reach: 1.5 });
    const heights = bendCutLines(4, 36, 0, 40, hex).filter((l) => l.length === 4).map((l) => Math.abs(l[3][1] - l[0][1]));
    expect(Math.max(...heights)).toBeCloseTo(12, 6);
    const spiral = hand({ style: "spiral", distance: 6, count: 3, across: 7, arm: 0.8 });
    expect(cutShape(spiral, 40)).toEqual({ count: 3, across: 7, arm: 0.8 });
  });
  it("change nothing while they are left alone", () => {
    for (const style of CUT_STYLES) {
      const s = hand({ style, distance: 4 });
      expect(bendCutLines(4, 36, 0, 40, { ...s, ...cutShape(s, 40) }, 0.1), style).toEqual(bendCutLines(4, 36, 0, 40, s, 0.1));
    }
  });
});
