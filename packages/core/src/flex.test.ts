import { describe, expect, it } from "vitest";
import {
  type BendCuts, DEFAULT_BEND_CUTS, POPLAR_PLYWOOD, flexHoldsTo, flexLines, flexPieces, planFlex, spacingFloor,
} from "./flex.js";
import { type BoxParams, DEFAULT_BOX, buildBox } from "./box.js";

const auto = (margin = 1.5): BendCuts => ({ ...DEFAULT_BEND_CUTS, mode: "auto", margin });

describe("how tight a pattern holds", () => {
  // The test strips: 50 mm tall, 3 mm gaps; where they held, and the next
  // smaller form, where they snapped or felt about to (tools/flex-test).
  const strips: [t: number, S: number, L: number, failed: number, held: number][] = [
    [4, 2, 20, 4, 5], [4, 3, 20, 8, 12], [4, 4, 20, 16, 20], [4, 2, 10, 8, 12],
    [6, 1.5, 20, 5, 8], [6, 2, 20, 8, 12], [6, 3, 20, 20, 25], [6, 4, 20, 25, 30], [6, 6, 20, 60, 70],
    [8, 2, 20, 12, 16], [8, 3, 20, 20, 25], [8, 2, 40, 5, 8],
  ];
  it("lands within about 15 % of every test strip", () => {
    for (const [t, S, L, failed, held] of strips) {
      // The forms are the strip's inside; holdsTo answers on its outside.
      const inside = flexHoldsTo({ distance: S, connection: 3, width: L }, 50, t, POPLAR_PLYWOOD) - t;
      expect(inside, `T${t} S${S} L${L}`).toBeGreaterThan(failed * 0.85);
      expect(inside, `T${t} S${S} L${L}`).toBeLessThan(held * 1.15);
    }
  });
  it("needs a wider bend for wider spacing, a thicker board and a stiffer wood; less for longer pieces", () => {
    const at = (S: number, t = 6, L = 20, stiffness = 1) => flexHoldsTo({ distance: S, connection: 3, width: L }, 50, t, { k: 0.27, stiffness });
    expect(at(3)).toBeGreaterThan(at(2));
    expect(at(2, 8)).toBeGreaterThan(at(2, 4));
    expect(at(2, 6, 40)).toBeLessThan(at(2, 6, 20));
    expect(at(2, 6, 20, 2) - 6).toBeCloseTo(2 * (at(2) - 6), 6);
  });
});

describe("auto bend cuts", () => {
  it("puts the lines closer, not further apart, on a thicker board", () => {
    const spacing = (t: number) => planFlex(auto(), POPLAR_PLYWOOD, 25, t, 60).pattern.distance;
    expect(spacing(4)).toBeGreaterThan(spacing(6));
    expect(spacing(6)).toBeGreaterThan(spacing(8));
  });
  it("holds the bend with the margin asked for, and more margin means closer lines", () => {
    for (const t of [3, 4, 6, 8]) for (const R of [20, 30, 50]) {
      const plan = planFlex(auto(), POPLAR_PLYWOOD, R, t, 60);
      if (plan.pattern.distance <= spacingFloor(t) + 1e-9) continue;
      expect(plan.holds).toBeLessThanOrEqual(R);
      // A margin of 1.5 holds an inside radius two thirds as tight.
      expect(plan.holds - t).toBeLessThanOrEqual((R - t) / 1.5 + 1e-6);
    }
    const easy = planFlex(auto(2.5), POPLAR_PLYWOOD, 30, 6, 60).pattern.distance;
    const stiff = planFlex(auto(1), POPLAR_PLYWOOD, 30, 6, 60).pattern.distance;
    expect(easy).toBeLessThan(stiff);
  });
  it("lengthens the pieces before the lines would close in past what the board takes", () => {
    // 8 mm round R14 wants lines closer than 2 mm at 20 mm pieces.
    const plan = planFlex(auto(), POPLAR_PLYWOOD, 14, 8, 60);
    expect(plan.pieces).toBeLessThan(flexPieces({ distance: 2, connection: 3, width: 20 }, 60));
    expect(plan.pattern.distance).toBeGreaterThanOrEqual(spacingFloor(8));
  });
  it("says so when even the closest lines and longest pieces will not hold", () => {
    const plan = planFlex(auto(), POPLAR_PLYWOOD, 10, 8, 40);
    expect(plan.pattern.distance).toBe(spacingFloor(8));
    expect(plan.pieces).toBe(1);
    expect(plan.holds).toBeGreaterThan(10);
  });
  it("cuts the pattern it plans: the same spacing and as many pieces", () => {
    const plan = planFlex(auto(), POPLAR_PLYWOOD, 30, 6, 60);
    const lines = flexLines(0, 50, 0, 60, plan.pattern, 0.1);
    const xs = [...new Set(lines.map((l) => l[0][0]))].sort((a, b) => a - b);
    expect(xs[1] - xs[0]).toBeCloseTo(plan.pattern.distance, 9);
    // Odd lines are cut from one edge, even from the other: a line has as many
    // pieces as planned, or one more, broken in a different place.
    const first = lines.filter((l) => l[0][0] === xs[0]).length, second = lines.filter((l) => l[0][0] === xs[1]).length;
    expect(Math.min(first, second) + Math.max(first, second)).toBeGreaterThanOrEqual(plan.pieces);
  });
  it("takes a pattern set by hand as it is, and warns when it is too tight", () => {
    const hand: BendCuts = { ...DEFAULT_BEND_CUTS, mode: "manual", margin: 1.5, distance: 5, connection: 3, width: 20 };
    const plan = planFlex(hand, POPLAR_PLYWOOD, 20, 6, 60);
    expect(plan.pattern).toEqual({ distance: 5, connection: 3, width: 20 });
    const p: BoxParams = { ...DEFAULT_BOX, corners: "rounded", cornerRadius: 20, thickness: { ...DEFAULT_BOX.thickness, wall: 6 }, flex: hand };
    const solved = buildBox(p, { fingerWidth: 12, minFingers: 0, fingerOverhang: 0, kerf: 0 });
    expect(solved.warnings.filter((w) => w.code === "bendTight")).toHaveLength(1);
    const fine = buildBox({ ...p, flex: auto() }, { fingerWidth: 12, minFingers: 0, fingerOverhang: 0, kerf: 0 });
    expect(fine.warnings.filter((w) => w.code === "bendTight")).toHaveLength(0);
  });
  it("puts its plan on every bent panel", () => {
    for (const over of [{ corners: "rounded" as const }, { shape: "stadium" as const }, { shape: "round" as const }]) {
      const solved = buildBox({ ...DEFAULT_BOX, ...over } as BoxParams, { fingerWidth: 12, minFingers: 0, fingerOverhang: 0, kerf: 0 });
      const bent = solved.parts.filter((q) => q.panel.bend);
      expect(bent.length).toBeGreaterThan(0);
      for (const q of bent) expect(q.panel.flexPlan?.pattern.distance).toBeGreaterThan(0);
    }
  });
});

