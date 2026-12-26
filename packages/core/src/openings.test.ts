import { describe, expect, it } from "vitest";
import {
  type BoxParams, type Opening, type PatternArtwork, type Region, type Vec2, DEFAULT_BOX, FANS, buildBox, clampOpening, fanLoops,
  loopBounds, offsetRegions, openingSafeRect, openingSize, orientLoop, pointInRegion, regionArea, subtractRegions,
} from "./index.js";
import { encodePath } from "./engrave/index.js";

const box = (over: Partial<BoxParams> = {}): BoxParams => ({ ...DEFAULT_BOX, width: 220, depth: 180, height: 130, ...over } as BoxParams);
const solve = (p: BoxParams) => buildBox(p, { fingerWidth: p.fingerWidth, minFingers: p.minFingers, fingerOverhang: p.fingerOverhang, kerf: 0 });
const middle = (p: BoxParams, panel: string): Vec2 => { const r = openingSafeRect(p, panel)!; return [(r.x0 + r.x1) / 2, (r.y0 + r.y1) / 2]; };
const opening = (p: BoxParams, panel: string, over: Partial<Opening> = {}): Opening =>
  ({ id: "o", panel, shape: "square", center: middle(p, panel), width: 60, height: 40, radius: 0, pair: false, ...over });

/** The material an opening took out of a panel, and what is left of it. */
function cut(p: BoxParams, o: Opening, id = o.panel) {
  const of = (q: BoxParams) => solve(q).parts.find((x) => x.panel.id === id)!;
  const before = of(p), after = of({ ...p, openings: [o] });
  return { before, after, gone: subtractRegions(before.regions, after.regions).filter((r) => regionArea(r) > 0.01) };
}
const area = (rs: Region[]) => rs.reduce((s, r) => s + regionArea(r), 0);

describe("a rectangular opening", () => {
  it("is as wide and as high as asked", () => {
    const p = box();
    const { gone } = cut(p, opening(p, "front"));
    const b = loopBounds(gone[0].outer);
    expect([b.x1 - b.x0, b.y1 - b.y0].map((v) => Math.round(v * 100) / 100)).toEqual([60, 40]);
  });
});

describe("an opening in a panel that is not a wall", () => {
  const divider = { id: "divider-1", axis: "x" as const, position: 70, thickness: 4 };
  const cases: [string, Partial<BoxParams>, string][] = [
    ["bottom", {}, "bottom"], ["fixed top", { lid: "fixed" }, "top"], ["lift-off lid", { lid: "liftoff" }, "lid-top"],
    ["chest lid", { lid: "chest" }, "lid-top"], ["divider", { dividers: [divider] }, "divider-1"],
    ["hexagon's bottom", { shape: "polygon", sides: 6 }, "bottom"],
  ];
  it.each(cases)("%s: cut out whole in the middle, the panel in one piece", (_, over, id) => {
    const p = box(over);
    const { gone, after } = cut(p, opening(p, id));
    expect(area(gone)).toBeCloseTo(2400, 0);
    expect(after.regions).toHaveLength(1);
    expect(after.warnings).toEqual([]);
  });

  it("never cuts into a joint, however far out it is dragged", () => {
    const p = box({ dividers: [divider] });
    for (const center of [[-9999, -9999], [9999, 0], [0, 9999]] as Vec2[]) {
      const { before, after, gone } = cut(p, opening(p, "bottom", { center, width: 150, height: 150 }));
      const clear = offsetRegions(before.regions, -3 + 0.01);
      for (const pt of gone.flatMap((r) => r.outer)) expect(clear.some((r) => pointInRegion(pt, r)), `${pt}`).toBe(true);
      expect(after.regions).toHaveLength(1);
    }
  });

  it("leaves the wood a divider stands on: the opening goes on at either side of it", () => {
    const p = box({ dividers: [divider] });
    expect(cut(p, opening(p, "bottom", { width: 180, height: 60 })).gone).toHaveLength(2);
  });
});

describe("fans", () => {
  it.each(FANS.map((f) => [f.size, f] as const))("%s mm: screws where they belong, and bars between all holes", (size, f) => {
    for (const open of [false, true]) {
      const loops = fanLoops(size, open);
      const centres = loops.slice(0, 4).map((l) => loopBounds(l)).map((b) => [(b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2]);
      expect(Math.max(...centres.map((c) => c[0])) - Math.min(...centres.map((c) => c[0]))).toBeCloseTo(f.screws, 2);
      // Cut from a plate the fan's size, all hangs together with 2.5 mm to spare round every hole.
      const h = size / 2;
      const plate: Region = { outer: [[-h, -h], [h, -h], [h, h], [-h, h]], holes: [] };
      const holes = loops.map((l) => ({ outer: orientLoop(l, true), holes: [] }));
      expect(offsetRegions(holes, 1.25)).toHaveLength(holes.length);
      expect(subtractRegions([plate], holes)).toHaveLength(1);
      // No finger gets through the grille.
      if (!open) expect(offsetRegions(holes.slice(4), -4.5)).toHaveLength(0);
    }
  });

  it("is cut whole into a wall, and into its pair", () => {
    const p = box();
    for (const id of ["front", "back"]) {
      const { gone, after } = cut(p, opening(p, "front", { shape: "fan", width: 80, pair: true }), id);
      expect(gone).toHaveLength(fanLoops(80).length);
      expect(after.regions).toHaveLength(1);
    }
  });

  it("gives way to the next smaller size, never one in between", () => {
    const p = box({ height: 100 });
    const o = clampOpening(p, opening(p, "front", { shape: "fan", width: 120 }))!;
    expect(o.width).toBe(80);
    expect(clampOpening(box({ height: 45 }), { ...o, width: 120 })).toBeNull();
  });
});

describe("a drawing as an opening", () => {
  const ring = (r: number): Vec2[] => [[-r, -r / 2], [r, -r / 2], [r, r / 2], [-r, r / 2], [-r, -r / 2]];
  const art: PatternArtwork = { name: "a.svg", fill: encodePath([ring(20)], true), lines: "", size: [40, 20] };

  it("is cut at the size asked, in its own proportions", () => {
    const p = box();
    const o = opening(p, "front", { shape: "artwork", artwork: art, width: 80, height: 5 });
    expect(openingSize(o)).toEqual([80, 40]);
    expect(area(cut(p, o).gone)).toBeCloseTo(3200, 0);
  });

  it("is made to fit a wall too low for it", () => {
    const p = box({ height: 50 });
    const o = clampOpening(p, opening(p, "front", { shape: "artwork", artwork: art, width: 150 }))!;
    expect(o.width / o.height).toBeCloseTo(2);
    expect(o.width).toBeLessThan(100);
  });

  it("sits on a rounded box's flat wall too", () => {
    const p = box({ corners: "rounded", cornerRadius: 30 } as Partial<BoxParams>);
    const parts = (q: BoxParams) => area(solve(q).parts.flatMap((x) => x.regions));
    expect(parts(p) - parts({ ...p, openings: [opening(p, "front", { shape: "artwork", artwork: art, width: 40 })] })).toBeCloseTo(800, 0);
  });
});
