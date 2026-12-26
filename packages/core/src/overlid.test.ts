import { describe, expect, it } from "vitest";
import { type BoxParams, type SolvedAssembly, DEFAULT_BOX, buildBox } from "./index.js";

// The lift-off lid that slips over the walls: a shallow box, whose corners are
// too short for the box's own finger width.

const box = (over: Partial<BoxParams> = {}): BoxParams => ({ ...DEFAULT_BOX, lid: "liftoff", ...over });

const solve = (p: BoxParams): SolvedAssembly =>
  buildBox(p, { fingerWidth: p.fingerWidth, minFingers: p.minFingers, fingerOverhang: 0, kerf: 0 });

/** Corners of the lid wall's outline: a plain board has 4, a fingered edge many more. */
const vertices = (s: SolvedAssembly, id: string) =>
  s.parts.find((q) => q.panel.id === id)!.regions.reduce((n, r) => n + r.outer.length, 0);

describe("lift-off lid over the walls", () => {
  const shapes: Partial<BoxParams>[] = [
    { shape: "rectangle" },
    ...[3, 4, 5, 6, 8, 12].map((sides) => ({ shape: "polygon" as const, sides })),
  ];

  it("warns of nothing at any lid height, at the default finger width", () => {
    for (const shape of shapes)
      for (const lidHeight of [6, 8, 12, 18, 21, 25, 30, 40]) {
        const s = solve(box({ ...shape, lidHeight }));
        expect(s.warnings, `${JSON.stringify(shape)} lid ${lidHeight}`).toEqual([]);
      }
  });

  it("fingers the corners of a lid of the default height", () => {
    for (const [shape, wall] of [[{ shape: "rectangle" as const }, "lid-left"], [{ shape: "polygon" as const, sides: 6 }, "lid-wall-2"]] as const) {
      const s = solve(box({ ...shape, lidHeight: 25 }));
      // Fingered at both ends as well as along the top.
      const plainEnds = solve(box({ ...shape, lidHeight: 8 }));
      expect(vertices(s, wall)).toBeGreaterThan(vertices(plainEnds, wall));
    }
  });
});
