import { describe, expect, it } from "vitest";
import {
  type BoxParams, type Region, type SolvedAssembly, type Vec2, DEFAULT_BOX, bottomRaiseOf, buildBox, intersectLoops,
  offsetRegions, outerSize, rectLoop, regionArea, stackEdge, stackMinRaise, subtractRegions,
} from "./index.js";

const solve = (p: BoxParams): SolvedAssembly =>
  buildBox(p, { fingerWidth: p.fingerWidth, minFingers: p.minFingers, fingerOverhang: p.fingerOverhang, kerf: 0 });
const walls = (s: SolvedAssembly) => s.parts.filter((q) => q.panel.group === "body" && q.panel.normal !== 2);
const area = (rs: Region[]) => rs.reduce((n, r) => n + regionArea(r), 0);
const top = (r: Region) => Math.max(...r.outer.map((q) => q[1]));
const bottom = (r: Region) => Math.min(...r.outer.map((q) => q[1]));

const shapes: [string, Partial<BoxParams>][] = [
  ["a rectangle", {}],
  ["a pentagon", { shape: "polygon", sides: 5 }],
  ["a hexagon", { shape: "polygon", sides: 6 }],
  ["an octagon", { shape: "polygon", sides: 8 }],
];

/**
 * The bump on a wall's rim, moved down onto the same wall's lower edge, as the
 * box above has it: the room it has there is what the wall leaves free.
 */
function bumpAndRoom(r: Region, H: number, u: [number, number], raise: number) {
  const above = rectLoop({ x0: u[0] - 50, y0: H, x1: u[1] + 50, y1: H + 100 });
  const bump = intersectLoops([r.outer], [above]).map((q) => ({
    outer: q.outer.map(([x, y]) => [x, y - H] as Vec2), holes: q.holes.map((h) => h.map(([x, y]) => [x, y - H] as Vec2)),
  }));
  const below = { outer: rectLoop({ x0: u[0], y0: -20, x1: u[1], y1: raise }), holes: [] };
  const room = subtractRegions([below], [r]);
  return { bump, room };
}

describe("boxes that stack", () => {
  it.each(shapes)("%s: a bump on the rim, a recess below, and the bottom raised over it", (_, over) => {
    const p: BoxParams = { ...DEFAULT_BOX, stackAbove: true, stackBelow: true, ...over };
    const s = solve(p);
    expect(s.warnings).toEqual([]);
    const H = outerSize(p).height, e = stackEdge(p);
    const raise = bottomRaiseOf(p);
    expect(raise).toBeCloseTo(stackMinRaise(p), 6);
    for (const w of walls(s)) {
      expect(w.regions, w.panel.id).toHaveLength(1);
      const r = w.regions[0];
      expect(top(r), w.panel.id).toBeCloseTo(H + e.height, 6);
      expect(bottom(r), w.panel.id).toBeCloseTo(0, 6);
      const { bump, room } = bumpAndRoom(r, H, w.panel.uRange, raise);
      // The bump takes its share of the wall's length, centred.
      const len = w.panel.uRange[1] - w.panel.uRange[0];
      expect(area(bump), w.panel.id).toBeGreaterThan(0.9 * e.length * len * e.height);
      // It drops into the recess of the box above with the play all round...
      expect(area(subtractRegions(offsetRegions(bump, e.play - 0.02), room)), w.panel.id).toBeLessThan(0.05);
      // ...and no more than that.
      expect(area(subtractRegions(offsetRegions(bump, e.play + 0.1), room)), w.panel.id).toBeGreaterThan(0.5);
    }
  });

  it.each(shapes)("%s: under a lid only the recess, and the bottom may go higher", (_, over) => {
    for (const lid of ["fixed", "liftoff"] as const) {
      const p: BoxParams = { ...DEFAULT_BOX, lid, stackAbove: true, stackBelow: true, bottomRaise: 25, ...over };
      const s = solve(p);
      expect(s.warnings, lid).toEqual([]);
      expect(bottomRaiseOf(p)).toBe(25);
      for (const w of walls(s).filter((q) => !q.panel.id.startsWith("lid"))) {
        expect(top(w.regions[0]), `${lid} ${w.panel.id}`).toBeCloseTo(outerSize(p).height, 6);
        expect(w.regions[0].outer.some(([, y]) => y > 1 && y < stackEdge(p).height), `${lid} ${w.panel.id}`).toBe(true);
      }
    }
  });

  it("puts a bump on an open box that sits flat on the table", () => {
    const p: BoxParams = { ...DEFAULT_BOX, stackAbove: true };
    const s = solve(p);
    expect(s.warnings).toEqual([]);
    expect(bottomRaiseOf(p)).toBe(0);
    for (const w of walls(s)) {
      expect(top(w.regions[0])).toBeCloseTo(outerSize(p).height + stackEdge(p).height, 6);
      // Flat below: the lower edge is the bottom's fingers, nothing cut into the middle.
      expect(w.regions[0].outer.every(([, y]) => y < 1e-6 || y > p.thickness.bottom - 1e-6)).toBe(true);
    }
  });

  it("says so when the box is too low to raise the bottom over the recess", () => {
    const p: BoxParams = { ...DEFAULT_BOX, height: 24, stackBelow: true };
    expect(bottomRaiseOf(p)).toBeLessThan(stackMinRaise(p));
    expect(solve(p).warnings.map((w) => w.code)).toContain("stackNoRoom");
    // Measured inside, the walls grow instead.
    expect(solve({ ...p, dimensions: "inner" }).warnings).toEqual([]);
  });
});
