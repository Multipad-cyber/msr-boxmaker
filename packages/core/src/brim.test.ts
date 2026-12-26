import { describe, expect, it } from "vitest";
import {
  type BoxParams, type SolvedAssembly, type Vec2, DEFAULT_BOX, buildBox, intersectLoops, lidZ, outerApothem, outerSize, regionArea,
} from "./index.js";

const solve = (p: BoxParams): SolvedAssembly =>
  buildBox(p, { fingerWidth: p.fingerWidth, minFingers: p.minFingers, fingerOverhang: p.fingerOverhang, kerf: 0 });
const part = (s: SolvedAssembly, id: string) => {
  const q = s.parts.find((x) => x.panel.id === id);
  if (!q) throw new Error(`no part ${id}`);
  return q;
};
const bounds = (l: Vec2[]) => {
  const xs = l.map((q) => q[0]), ys = l.map((q) => q[1]);
  return { w: Math.max(...xs) - Math.min(...xs), d: Math.max(...ys) - Math.min(...ys) };
};

const shapes: [string, Partial<BoxParams>][] = [
  ["a rectangle", {}],
  ["a pentagon", { shape: "polygon", sides: 5 }],
  ["a hexagon", { shape: "polygon", sides: 6 }],
  ["a stadium", { shape: "stadium" }],
];

describe("plates flush with the walls, or reaching past them", () => {
  it.each(shapes)("%s: flush unless asked, the walls fingered into the plates' edges", (_, over) => {
    for (const lid of ["fixed", "liftoff"] as const) {
      const p: BoxParams = { ...DEFAULT_BOX, minFingers: 1, lid, ...over };
      const s = solve(p);
      expect(s.warnings, lid).toEqual([]);
      const bottom = part(s, "bottom");
      // Nothing goes through the plate: the walls' fingers bite its edge.
      expect(bottom.regions[0].holes, lid).toEqual([]);
      const { width: W, depth: D } = outerSize(p);
      const b = bounds(bottom.regions.flatMap((r) => r.outer));
      if (p.shape === "stadium") {
        // A stadium's plate sits inside its bent ends, a wall in from them.
        expect(b.d).toBeCloseTo(D, 6);
        expect(b.w).toBeLessThan(W);
      } else if (p.shape === "polygon") {
        // The true polygon round the walls' outer faces: its area says so.
        const A = outerApothem(p), n = p.sides;
        expect(regionArea({ outer: bottom.panel.outline!, holes: [] })).toBeCloseTo(n * A * A * Math.tan(Math.PI / n), 3);
      } else {
        expect(b.w).toBeCloseTo(W, 6);
        expect(b.d).toBeCloseTo(D, 6);
      }
    }
  });

  it.each(shapes)("%s: with a brim, the plates grow by it all round and the walls go through them in slots", (_, over) => {
    const brim = 5;
    for (const lid of ["fixed", "liftoff"] as const) {
      const flush: BoxParams = { ...DEFAULT_BOX, minFingers: 1, lid, ...over };
      const p: BoxParams = { ...flush, brim, topBrim: brim };
      const s = solve(p);
      expect(s.warnings, lid).toEqual([]);
      for (const q of s.parts) expect(q.regions, `${lid} ${q.panel.id}`).toHaveLength(1);
      const plates = lid === "fixed" ? ["bottom", "top"] : ["bottom", "lid-top"];
      for (const id of plates) {
        const grown = part(s, id).panel.outline ?? null;
        const was = part(solve(flush), id).panel;
        const sz = (q: typeof was) => q.outline ? bounds(q.outline) : { w: q.uRange[1] - q.uRange[0], d: q.vRange[1] - q.vRange[0] };
        const [a, b] = [sz(part(s, id).panel), sz(was)];
        void grown;
        // Every side moves out by the brim; a polygon's corners a little more, as the faces do.
        expect(a.d - b.d, `${lid} ${id} depth`).toBeGreaterThanOrEqual(2 * brim - 1e-6);
        expect(a.w - b.w, `${lid} ${id} width`).toBeGreaterThanOrEqual(2 * brim - 1e-6);
        expect(a.d - b.d, `${lid} ${id} depth`).toBeLessThan(2 * brim / Math.cos(Math.PI / 5) + 1e-6);
      }
      // The walls' fingers come through the bottom in slots.
      expect(part(s, "bottom").regions[0].holes.length, lid).toBeGreaterThan(0);
    }
  });

  it.each(shapes)("%s: the bottom's brim and the top's are each their own", (_, over) => {
    for (const lid of ["fixed", "liftoff"] as const) {
      const flush: BoxParams = { ...DEFAULT_BOX, minFingers: 1, lid, ...over };
      const top = lid === "fixed" ? "top" : "lid-top";
      const area = (s: SolvedAssembly, id: string) => regionArea({ outer: part(s, id).regions[0].outer, holes: [] });
      const base = solve(flush);
      const low = solve({ ...flush, brim: 5 });
      const high = solve({ ...flush, topBrim: 5 });
      expect(low.warnings, lid).toEqual([]);
      expect(high.warnings, lid).toEqual([]);
      expect(area(low, "bottom"), lid).toBeGreaterThan(area(base, "bottom") + 1);
      expect(area(low, top), lid).toBeCloseTo(area(base, top), 3);
      expect(area(high, top), lid).toBeGreaterThan(area(base, top) + 1);
      expect(area(high, "bottom"), lid).toBeCloseTo(area(base, "bottom"), 3);
    }
  });

  it("stands a stadium's bent ends on a plate that reaches past them, between the bottom and a fixed top", () => {
    const p: BoxParams = { ...DEFAULT_BOX, shape: "stadium", lid: "fixed", brim: 4, topBrim: 4 };
    const s = solve(p);
    const H = outerSize(p).height;
    // Up a line across the middle of each bend, the strip is wood from the
    // bottom's top to the top's underside.
    const across = (q: typeof s, u: number) => {
      const loops = part(q, "band").regions.flatMap((r) => [r.outer, ...r.holes]);
      const hit = intersectLoops(loops, [[[u - 0.01, -1], [u + 0.01, -1], [u + 0.01, H + 1], [u - 0.01, H + 1]]]);
      const vs = hit.flatMap((r) => r.outer.map((q2) => q2[1]));
      return [Math.min(...vs), Math.max(...vs)];
    };
    for (const b of part(s, "band").panel.bend!) {
      const [lo, hi] = across(s, b.at + b.length / 2);
      expect(lo).toBeCloseTo(p.thickness.bottom, 4);
      expect(hi).toBeCloseTo(H - p.thickness.top, 4);
    }
    // Flush, they wrap round the plates instead.
    const flush = solve({ ...p, brim: 0, topBrim: 0 });
    for (const b of part(flush, "band").panel.bend!) {
      const [lo, hi] = across(flush, b.at + b.length / 2);
      expect(lo).toBeCloseTo(0, 4);
      expect(hi).toBeCloseTo(H, 4);
    }
  });
});

describe("a glued rim's rings on a board of their own", () => {
  it("stacks the rings on their own board, the pins through all of it", () => {
    const p: BoxParams = {
      ...DEFAULT_BOX, lid: "liftoff", lidRim: "glued", rimLayers: 2, rimPins: true,
      thickness: { ...DEFAULT_BOX.thickness, "lid-top": 3, "lid-rim": 8 },
    };
    const s = solve(p);
    expect(s.warnings).toEqual([]);
    const H = outerSize(p).height;
    expect(part(s, "lid-rim-1").panel.thickness).toBe(8);
    expect(part(s, "lid-rim-1").panel.offset).toBeCloseTo(H - 8, 6);
    expect(part(s, "lid-rim-2").panel.offset).toBeCloseTo(H - 16, 6);
    expect(part(s, "lid-top").panel.thickness).toBe(3);
    expect(lidZ(p)).toEqual([H - 16, H + 3]);
    const pin = part(s, "lid-pin-1").panel;
    expect(pin.vRange).toEqual([H - 16, H + 3]);
    expect(pin.thickness).toBe(3);
    // The top grows by the brim too.
    const brimmed = solve({ ...p, topBrim: 6 });
    expect(regionArea({ outer: part(brimmed, "lid-top").panel.outline!, holes: [] }))
      .toBeGreaterThan(regionArea({ outer: part(s, "lid-top").panel.outline!, holes: [] }));
  });
});
