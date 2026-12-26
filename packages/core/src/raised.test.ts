import { describe, expect, it } from "vitest";
import {
  type BoxParams, type SolvedAssembly, DEFAULT_BOX, MIN_ROOM_ABOVE_FLOOR, bottomRaiseOf, buildBox,
  floorZ, innerSize, outerApothem, outerSize,
} from "./index.js";

const solve = (p: BoxParams): SolvedAssembly =>
  buildBox(p, { fingerWidth: p.fingerWidth, minFingers: p.minFingers, fingerOverhang: p.fingerOverhang, kerf: 0 });
const part = (s: SolvedAssembly, id: string) => {
  const q = s.parts.find((x) => x.panel.id === id);
  if (!q) throw new Error(`no part ${id}`);
  return q;
};
const yRange = (loop: [number, number][]) => [Math.min(...loop.map((q) => q[1])), Math.max(...loop.map((q) => q[1]))];

const shapes: [string, Partial<BoxParams>][] = [
  ["a rectangle", {}],
  ["a pentagon", { shape: "polygon", sides: 5 }],
  ["a hexagon", { shape: "polygon", sides: 6 }],
  ["an octagon", { shape: "polygon", sides: 8 }],
  ["a stadium", { shape: "stadium" }],
];
const wallsOf = (s: SolvedAssembly) =>
  s.parts.filter((q) => q.panel.group === "body" && q.panel.normal !== 2 && !q.panel.bend);

describe("a bottom raised into the walls", () => {
  it.each(shapes)("%s: sits up in the walls, its fingers through slots in them", (_, over) => {
    for (const lid of ["none", "fixed", "liftoff"] as const)
      for (const raise of [8, 15, 30]) {
        const p: BoxParams = { ...DEFAULT_BOX, lid, bottomRaise: raise, ...over };
        const s = solve(p);
        expect(s.warnings, `${lid} ${raise}`).toEqual([]);
        for (const q of s.parts) expect(q.regions, `${lid} ${raise} ${q.panel.id}`).toHaveLength(1);
        expect(part(s, "bottom").panel.offset).toBe(raise);
        // Nothing goes through the bottom: its fingers go out through the walls.
        expect(part(s, "bottom").regions[0].holes, `${lid} ${raise}`).toEqual([]);
        for (const w of wallsOf(s)) {
          const holes = w.regions[0].holes;
          expect(holes.length, `${lid} ${raise} ${w.panel.id}`).toBeGreaterThan(0);
          // The slots are where the bottom is, and the wall still reaches the ground.
          for (const h of holes) {
            const [y0, y1] = yRange(h);
            expect(y0, w.panel.id).toBeCloseTo(raise, 6);
            expect(y1, w.panel.id).toBeCloseTo(raise + p.thickness.bottom, 6);
          }
          expect(yRange(w.regions[0].outer)[0], w.panel.id).toBeCloseTo(0, 6);
        }
      }
  });

  it.each(shapes.filter(([, o]) => o.shape !== "stadium"))("%s: the skirt under the bottom keeps fingers at the corners", (_, over) => {
    const p: BoxParams = { ...DEFAULT_BOX, bottomRaise: 15, ...over };
    const s = solve(p);
    // Below the bottom, a corner is fingered: each wall's outline steps in and out there.
    for (const w of wallsOf(s)) {
      const below = w.regions[0].outer.filter(([, y]) => y > 1e-6 && y < 15 - 1e-6);
      expect(below.length, w.panel.id).toBeGreaterThanOrEqual(2);
    }
  });

  it("takes the inside height from the floor, measured outside or in", () => {
    const outer: BoxParams = { ...DEFAULT_BOX, bottomRaise: 12 };
    expect(innerSize(outer).height).toBeCloseTo(outer.height - 12 - outer.thickness.bottom, 6);
    expect(outerSize(outer).height).toBe(outer.height);
    const inner: BoxParams = { ...outer, dimensions: "inner" };
    expect(innerSize(inner).height).toBeCloseTo(inner.height, 6);
    expect(outerSize(inner).height).toBeCloseTo(inner.height + 12 + inner.thickness.bottom, 6);
  });

  it("never rises so far there is no box left above it", () => {
    const p: BoxParams = { ...DEFAULT_BOX, lid: "fixed", bottomRaise: 500 };
    expect(bottomRaiseOf(p)).toBeCloseTo(p.height - p.thickness.bottom - p.thickness.top - MIN_ROOM_ABOVE_FLOOR, 6);
    expect(solve(p).warnings).toEqual([]);
  });

  it("leaves the brim alone: a raised bottom cannot reach past the walls as well", () => {
    const p: BoxParams = { ...DEFAULT_BOX, bottomRaise: 15, brim: 6 };
    const s = solve(p);
    expect(s.warnings).toEqual([]);
    const { width: W } = outerSize(p);
    expect(part(s, "bottom").panel.uRange).toEqual([0, W]);
  });

  it("stands the dividers on it", () => {
    const rect: BoxParams = {
      ...DEFAULT_BOX, bottomRaise: 20, minFingers: 1,
      dividers: [
        { id: "d1", axis: "x", position: 60, thickness: 4 },
        { id: "d2", axis: "y", position: 60, thickness: 4 },
      ],
    };
    const hexBase: BoxParams = { ...DEFAULT_BOX, shape: "polygon", sides: 6, bottomRaise: 20, minFingers: 1 };
    const face = 2 * (outerApothem(hexBase) - hexBase.thickness.wall) * Math.tan(Math.PI / 6);
    const hex: BoxParams = {
      ...hexBase,
      dividers: [0, 1, 2].map((pair) => ({ id: `d${pair + 1}`, axis: "x" as const, position: face / 2, thickness: 4, pair })),
    };
    for (const p of [rect, hex]) {
      const s = solve(p);
      expect(s.warnings, p.shape).toEqual([]);
      for (const d of s.parts.filter((q) => q.panel.group === "divider")) {
        expect(d.panel.vRange[0]).toBe(20);
        expect(yRange(d.regions[0].outer)[0]).toBeCloseTo(20, 6);
      }
      // Their fingers go into the bottom, which gets slots for them.
      expect(part(s, "bottom").regions[0].holes.length).toBeGreaterThan(0);
      expect(floorZ(p)).toBe(20 + p.thickness.bottom);
    }
  });
});
