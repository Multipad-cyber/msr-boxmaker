import { describe, expect, it } from "vitest";
import {
  type BoxParams, type SolvedAssembly, type Vec2, DEFAULT_BOX, buildBox, localToWorld, offsetRegions, pointInRegion,
  regionArea, subtractRegions,
} from "./index.js";

const solve = (p: BoxParams): SolvedAssembly =>
  buildBox(p, { fingerWidth: p.fingerWidth, minFingers: p.minFingers, fingerOverhang: p.fingerOverhang, kerf: 0 });

/** How far any wall of the box reaches past the bottom's outline, seen from above, mm. */
function pastOutline(p: BoxParams): number {
  const s = solve(p);
  const bottom = s.parts.find((q) => q.panel.id === "bottom")!;
  const outline = { outer: bottom.panel.outline!, holes: [] };
  let worst = 0;
  for (const part of s.parts.filter((q) => /^wall-\d+$/.test(q.panel.id))) {
    const w = part.panel;
    for (const r of part.regions)
      for (const [u, v] of r.outer)
        for (const n of [w.offset, w.offset + w.thickness]) {
          const [x, y] = localToWorld(w, u, v, n);
          if (pointInRegion([x, y] as Vec2, outline)) continue;
          // Outside: how far, found by growing the outline until it takes the point in.
          let d = 0.01;
          while (d < 50 && !offsetRegions([outline], d).some((g) => pointInRegion([x, y] as Vec2, g))) d += 0.01;
          worst = Math.max(worst, d);
        }
  }
  return worst;
}

/** Area of a plate's cut that lies outside its own outline: long fingers' tips. */
function plateBeyond(p: BoxParams, id: string): number {
  const part = solve(p).parts.find((q) => q.panel.id === id)!;
  return regionArea2(subtractRegions(part.regions, [{ outer: part.panel.outline!, holes: [] }]));
}
const regionArea2 = (rs: { outer: Vec2[]; holes: Vec2[][] }[]) => rs.reduce((n, r) => n + regionArea(r), 0);

describe("flush fingers on a polygon box", () => {
  it.each([3, 5, 6, 8, 12])("%i sides: flush corners leave nothing past the outline, sanded ones do", (sides) => {
    const p: BoxParams = { ...DEFAULT_BOX, shape: "polygon", sides, minFingers: 1, lid: "fixed" };
    expect(solve(p).warnings).toEqual([]);
    for (const q of solve(p).parts) expect(q.regions, q.panel.id).toHaveLength(1);
    expect(pastOutline(p)).toBeLessThan(0.02);
    // Sanded: the ends stand past the outline to be sanded off. A triangle's
    // corners are acute and want no extra length, but keep their ends.
    const sand = { ...p, cornerSand: true };
    expect(solve(sand).warnings).toEqual([]);
    expect(pastOutline(sand)).toBeGreaterThan(sides === 3 ? 0.02 : 0.5);
    // Only the corners between walls: the bottom's fingers stay flush.
    for (const id of ["bottom", "top"]) expect(plateBeyond(sand, id), id).toBeLessThan(1e-3);
  });

  it.each([5, 6, 8, 12])("%i sides: sanded corners end exactly at the boards' ends, nothing past them", (sides) => {
    for (const fingerOverhang of [0, 1]) {
      const p: BoxParams = { ...DEFAULT_BOX, shape: "polygon", sides, minFingers: 1, lid: "fixed", cornerSand: true, fingerOverhang };
      const s = solve(p);
      expect(s.warnings).toEqual([]);
      for (const part of s.parts.filter((q) => /^wall-\d+$/.test(q.panel.id))) {
        const us = part.regions.flatMap((r) => r.outer.map((q) => q[0]));
        // The fingers fill the corner right out to the board's end, and stop there.
        expect(Math.min(...us), `${fingerOverhang} ${part.panel.id}`).toBeCloseTo(part.panel.uRange[0], 4);
        expect(Math.max(...us), `${fingerOverhang} ${part.panel.id}`).toBeCloseTo(part.panel.uRange[1], 4);
      }
    }
  });

  it("keeps the box's own long fingers apart from the corners", () => {
    const p: BoxParams = { ...DEFAULT_BOX, shape: "polygon", sides: 6, minFingers: 1, lid: "fixed", fingerOverhang: 1 };
    expect(solve(p).warnings).toEqual([]);
    // Flush corners with 1 mm long fingers: the ends stand out by about that
    // (1 mm along a wall is sin 60° of it past the next wall's face), no more.
    const past = pastOutline(p);
    expect(past).toBeGreaterThan(0.8);
    expect(past).toBeLessThan(1.1);
    // The plates' fingers get the 1 mm as well.
    expect(plateBeyond(p, "bottom")).toBeGreaterThan(1);
    // Sanded corners take the longer of the two at the corners only.
    const sand = { ...p, cornerSand: true };
    expect(pastOutline(sand)).toBeGreaterThan(past + 0.5);
    expect(plateBeyond(sand, "bottom")).toBeCloseTo(plateBeyond(p, "bottom"), 6);
  });

  it("leaves a rectangle as it was: its corners are square", () => {
    const p: BoxParams = { ...DEFAULT_BOX, lid: "fixed" };
    const a = solve(p).parts.map((q) => q.regions);
    expect(a).toEqual(solve({ ...p }).parts.map((q) => q.regions));
    expect(solve(p).warnings).toEqual([]);
  });
});
