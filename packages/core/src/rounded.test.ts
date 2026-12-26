import { describe, expect, it } from "vitest";
import {
  type BoxParams, DEFAULT_BOX, buildBox, cornerRadiusOf, maxCornerRadius, maxTopRing, minTopRing, openingSafeRect, outerSize,
  topRingOf, wallIds,
} from "./box.js";
import { type Panel, localToWorld } from "./assembly.js";
import { loopBounds, pointInLoop } from "./geometry.js";
import { partsToSvg } from "./svg.js";
import { seamSetBack } from "./stadium.js";
import { withFaces } from "./faces.js";

const box = (over: Partial<BoxParams> = {}): BoxParams => ({
  ...DEFAULT_BOX, width: 200, depth: 140, height: 90, corners: "rounded", cornerRadius: 20, minFingers: 2, ...over,
});
const solve = (p: BoxParams) =>
  buildBox(p, { fingerWidth: p.fingerWidth, minFingers: p.minFingers, fingerOverhang: p.fingerOverhang, kerf: 0.15 });

const outsideAt = (w: Panel, u: number, v: number) => localToWorld(w, u, v, w.offset + w.thickness);
const near = (a: number[], b: number[], tol = 1e-6) => a.every((x, i) => Math.abs(x - b[i]) < tol);

/** Where a wall piece's seam starts, and where its own length runs out (before its tails). */
function ends(w: Panel): { start: number[]; end: number[] } {
  const last = w.bend![w.bend!.length - 1];
  // The seam lies a board's thickness past the last bend.
  return { start: outsideAt(w, w.uRange[0], 10), end: outsideAt(w, last.at + last.length + seamSetBack(w.thickness), 10) };
}

const cases: [string, Partial<BoxParams>][] = [
  ["rectangle", { shape: "rectangle" }],
  ["pentagon", { shape: "polygon", sides: 5, width: 150 }],
  ["triangle", { shape: "polygon", sides: 3, width: 150 }],
  ["hexagon", { shape: "polygon", sides: 6, width: 150 }],
];

describe("rounded corners", () => {
  for (const [name, over] of cases) {
    it(`${name}: one piece per corner closes into a ring`, () => {
      const p = box(over);
      const s = solve(p);
      const n = wallIds(p).length;
      const walls = s.parts.filter((q) => /^band-\d+$/.test(q.panel.id)).map((q) => q.panel);
      expect(walls).toHaveLength(n);
      expect(s.warnings).toEqual([]);
      // Each piece ends where the next one starts, on the outside face.
      walls.forEach((w, i) => expect(near(ends(w).end, ends(walls[(i + 1) % n]).start)).toBe(true));
      for (const q of s.parts) expect(q.regions).toHaveLength(1);
    });

    it(`${name}: one strip comes round to where it started`, () => {
      const p = box({ ...over, wallPieces: "strip" });
      const s = solve(p);
      const band = s.parts.find((q) => q.panel.id === "band")!.panel;
      expect(band.bend).toHaveLength(wallIds(p).length);
      expect(near(ends(band).end, ends(band).start)).toBe(true);
      expect(s.warnings).toEqual([]);
    });
  }

  it("stands every side's face where the box's outline is", () => {
    const p = box();
    const { width: W, depth: D } = outerSize(p);
    const faces = withFaces(solve(p).parts).filter((q) => ["front", "back", "left", "right"].includes(q.panel.id));
    expect(faces.map((q) => q.panel.id).sort()).toEqual(["back", "front", "left", "right"]);
    const front = faces.find((q) => q.panel.id === "front")!.panel;
    // The front's straight stretch runs between the two corners, on y = 0.
    const a = outsideAt(front, front.uRange[0], 0), b = outsideAt(front, front.uRange[1], 0);
    expect(near(a, [20, 0, 0])).toBe(true);
    expect(near(b, [W - 20, 0, 0])).toBe(true);
    const back = faces.find((q) => q.panel.id === "back")!.panel;
    expect(outsideAt(back, back.uRange[0], 0)[1]).toBeCloseTo(D);
  });

  it("keeps the bottom inside the walls' outline, and fingers on its straight edges", () => {
    const p = box({ shape: "polygon", sides: 5, width: 150 });
    const bottom = solve(p).parts.find((q) => q.panel.id === "bottom")!;
    const b = loopBounds(bottom.regions[0].outer);
    const o = outerSize(p);
    expect(b.x0).toBeGreaterThanOrEqual(-1e-6);
    expect(b.x1).toBeLessThanOrEqual(o.width + 1e-6);
    // The wall's fingers notch it: many more points than a plain rounded pentagon.
    expect(bottom.regions[0].outer.length).toBeGreaterThan(5 * 4 * 4);
  });

  it("keeps the radius between a bend and a side a finger long", () => {
    const p = box({ cornerRadius: 500 });
    expect(cornerRadiusOf(p)).toBe(maxCornerRadius(p));
    expect(cornerRadiusOf(p)).toBeCloseTo((140 - p.fingerWidth) / 2);
    expect(cornerRadiusOf(box({ cornerRadius: 0 }))).toBe(p.thickness.wall + 1);
  });

  it("takes a lift-off lid as glued rings, and a closed top as a plate", () => {
    const lid = solve(box({ lid: "liftoff" }));
    expect(lid.parts.some((q) => q.panel.id === "lid-top")).toBe(true);
    expect(lid.parts.some((q) => q.panel.id.startsWith("lid-rim"))).toBe(true);
    const closed = solve(box({ lid: "fixed" }));
    expect(closed.parts.some((q) => q.panel.id === "top")).toBe(true);
    expect(closed.warnings).toEqual([]);
  });

  it("opens a fixed top into a frame of the band asked for", () => {
    const top = (over: Partial<BoxParams>) => solve(box({ lid: "fixed", ...over })).parts.find((q) => q.panel.id === "top")!;
    const open = top({ topOpen: true, topRing: 15 });
    expect(open.regions).toHaveLength(1);
    const [hole] = open.regions[0].holes;
    const b = loopBounds(hole);
    // 200 × 140 outside, 15 off every side.
    expect(b.x1 - b.x0).toBeCloseTo(170, 6);
    expect(b.y1 - b.y0).toBeCloseTo(110, 6);
    expect(top({ topOpen: false }).regions[0].holes).toHaveLength(0);
    // The band stays within 6 mm (or past the fingers) and an open middle.
    expect(topRingOf(box({ topRing: 1 }))).toBe(minTopRing(box()));
    expect(topRingOf(box({ topRing: 999 }))).toBe(maxTopRing(box()));
    expect(maxTopRing(box())).toBe(65);
    for (const [, over] of cases) {
      const p = box({ lid: "fixed", topOpen: true, ...over });
      expect(solve(p).warnings).toEqual([]);
    }
  });

  it("cuts an opening into the piece that carries its side", () => {
    const p = box();
    const r = openingSafeRect(p, "front")!;
    expect(r).not.toBeNull();
    const centre: [number, number] = [(r.x0 + r.x1) / 2, (r.y0 + r.y1) / 2];
    const s = solve({ ...p, openings: [{ id: "o1", panel: "front", shape: "round", center: centre, width: 30, height: 30, radius: 0, pair: false }] });
    const piece = s.parts.find((q) => q.panel.faces?.some((f) => f.panel.id === "front"))!;
    expect(piece.regions[0].holes.length).toBe(1);
  });

  it("cuts the bend lines along every bend's whole length, as many as fit", () => {
    const th = Object.fromEntries(Object.keys(DEFAULT_BOX.thickness).map((k) => [k, 3])) as BoxParams["thickness"];
    for (const wallPieces of ["corners", "strip"] as const) {
      const p = box({ shape: "polygon", sides: 5, width: 150, height: 100, dimensions: "inner", cornerRadius: 15, thickness: th, wallPieces });
      for (const w of solve(p).parts.filter((q) => q.panel.bend).map((q) => q.panel))
        for (const b of w.bend!) {
          const xs = new Set(w.bendCuts!.filter((l) => l[0][0] > b.at && l[0][0] < b.at + b.length).map((l) => l[0][0].toFixed(4)));
          // A line every spacing along the bend, and no room for one more.
          expect(xs.size).toBe(Math.floor(b.length / w.flexPlan!.pattern.distance));
          expect(xs.size).toBeGreaterThanOrEqual(3);
        }
    }
  });

  it("draws to SVG with the bend cuts on their own layer", () => {
    const svg = partsToSvg(solve(box({ shape: "polygon", sides: 6, width: 150 })).parts, { kerf: 0.1 });
    expect(svg).toContain("<svg");
    const p = box();
    const inside = solve(p).parts.find((q) => q.panel.id === "bottom")!.regions[0].outer;
    expect(pointInLoop([100, 70], inside)).toBe(true);
  });
});
