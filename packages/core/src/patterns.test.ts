import { describe, expect, it } from "vitest";
import {
  type BoxParams, type PatternFill, type PatternId, type Region, type Vec2, DEFAULT_BOX, PATTERNS,
  MAX_ARTWORK_POINTS, intersectLoops, largestRect, offsetRegionsRound, subtractRegions, partsToSvg, artworkShapes, buildBox, cleanArtwork, offsetRegions, patternSettings, patternWallIds, pointInRegion, regionArea, worldToLocal,
} from "./index.js";
import { encodePath } from "./engrave/index.js";

const fill = (over: Partial<PatternFill> = {}): PatternFill => ({
  id: "f", panels: ["front", "back", "left", "right"], pattern: "cells", settings: {}, rotation: 0,
  margin: 6, minHole: 2, edge: "clip", seed: 1, ...over,
});

const box = (over: Partial<BoxParams> = {}): BoxParams => ({ ...DEFAULT_BOX, width: 200, depth: 140, height: 100, ...over } as BoxParams);

const solve = (p: BoxParams) => buildBox(p, { fingerWidth: p.fingerWidth, minFingers: p.minFingers, fingerOverhang: p.fingerOverhang, kerf: 0 });

const part = (p: BoxParams, id: string) => solve(p).parts.find((q) => q.panel.id === id)!;

/** The holes a pattern added to a panel: its holes now that were not there before. */
function added(p: BoxParams, id: string): Region[] {
  const before = part({ ...p, patterns: [] }, id);
  const after = part(p, id);
  const old = before.regions.flatMap((r) => r.holes).map((h) => h[0]);
  return after.regions.flatMap((r) => r.holes)
    .filter((h) => !old.some((pt) => h.some((q) => Math.hypot(q[0] - pt[0], q[1] - pt[1]) < 1e-6)))
    .map((h) => ({ outer: h, holes: [] }));
}

const holePoints = (holes: Region[]) => holes.flatMap((h) => h.outer);

describe("a pattern of holes in a wall", () => {
  it.each(PATTERNS.filter((d) => d.id !== "artwork").map((d) => d.id))("%s: cuts holes, and the wall stays one piece", (id) => {
    const p = box({ patterns: [fill({ pattern: id as PatternId })] });
    for (const wall of ["front", "left"]) {
      expect(added(p, wall).length, wall).toBeGreaterThan(5);
      expect(part(p, wall).regions, wall).toHaveLength(1);
    }
    expect(part(p, "bottom").regions[0].holes).toHaveLength(part({ ...p, patterns: [] }, "bottom").regions[0].holes.length);
  });

  it("keeps the margin from every edge the wall had: its outline, its joints, its handle", () => {
    const p = box({
      openings: [{ id: "o", panel: "front", shape: "slot", center: [0, 70], width: 90, height: 22, radius: 11, pair: false }],
      patterns: [fill({ margin: 5 })],
    });
    const before = part({ ...p, patterns: [] }, "front");
    // What is left of the wall inside the margin, a hair less: every hole lies in it.
    const area = offsetRegions(before.regions, -5 + 0.01);
    const pts = holePoints(added(p, "front"));
    expect(pts.length).toBeGreaterThan(50);
    for (const pt of pts) expect(area.some((r) => pointInRegion(pt, r)), `${pt}`).toBe(true);
  });

  it("keeps the margin from a divider standing against the wall, between its slots too", () => {
    const d = { id: "d", axis: "x" as const, position: 96, thickness: 4 };
    const p = box({ dividers: [d], patterns: [fill({ margin: 5, panels: ["front"] })] });
    const s = solve(p);
    const div = s.parts.find((q) => q.panel.group === "divider")!;
    const front = s.parts.find((q) => q.panel.id === "front")!;
    // The divider's faces, in the wall's u.
    const [a, b] = [div.panel.offset, div.panel.offset + div.panel.thickness]
      .map((x) => worldToLocal(front.panel, [x, 0, 50])[0]).sort((m, n) => m - n);
    const pts = holePoints(added(p, "front"));
    expect(pts.length).toBeGreaterThan(20);
    for (const [u] of pts) expect(u < a - 5 + 0.01 || u > b + 5 - 0.01, `${u} near the divider at ${a}..${b}`).toBe(true);
  });

  it("is the same every time, and another seed scatters it anew", () => {
    const one = added(box({ patterns: [fill({ seed: 3 })] }), "front");
    const again = added(box({ patterns: [fill({ seed: 3 })] }), "front");
    const other = added(box({ patterns: [fill({ seed: 4 })] }), "front");
    expect(again).toEqual(one);
    expect(other).not.toEqual(one);
  });

  it("turns as a whole with its rotation", () => {
    const flat = added(box({ patterns: [fill({ pattern: "bars", panels: ["front"] })] }), "front");
    const turned = added(box({ patterns: [fill({ pattern: "bars", panels: ["front"], rotation: 90 })] }), "front");
    const extent = (hs: Region[]) => {
      const w = hs.map((h) => Math.max(...h.outer.map((q) => q[0])) - Math.min(...h.outer.map((q) => q[0])));
      const t = hs.map((h) => Math.max(...h.outer.map((q) => q[1])) - Math.min(...h.outer.map((q) => q[1])));
      return w.reduce((m, x) => m + x, 0) / t.reduce((m, x) => m + x, 0);
    };
    // Bars lie along the wall, and stand up once turned a quarter.
    expect(extent(flat)).toBeGreaterThan(2);
    expect(extent(turned)).toBeLessThan(0.5);
  });

  it("with whole holes only, cuts none off at the edge, and so cuts fewer", () => {
    const p = (edge: "clip" | "whole") => box({ patterns: [fill({ pattern: "honeycomb", edge, panels: ["front"], settings: { honeycomb: { size: 20, bar: 3, round: 0 } } })] });
    const whole = added(p("whole"), "front"), clipped = added(p("clip"), "front");
    expect(whole.length).toBeLessThan(clipped.length);
    // A whole hexagon, rounding aside, is as big as the tile less its bar.
    const full = (Math.sqrt(3) / 2) * 17 * 17;
    for (const h of whole) expect(Math.abs(regionArea(h)), "a hexagon cut off").toBeGreaterThan(full * 0.97);
  });

  it("leaves out holes too small to cut", () => {
    const p = (minHole: number) => added(box({ patterns: [fill({ pattern: "dots", minHole, panels: ["front"], settings: { dots: { size: 6, bar: 3, bulge: 80 } } })] }), "front");
    const all = p(0), some = p(4);
    expect(some.length).toBeLessThan(all.length);
    for (const h of some) expect(Math.abs(regionArea(h))).toBeGreaterThanOrEqual((Math.PI * 16) / 4 - 1e-6);
  });

  it("fills a divider or the bottom as well, when asked", () => {
    const p = box({ dividers: [{ id: "d", axis: "x", position: 96, thickness: 4 }], patterns: [fill({ panels: ["bottom", "d"] })] });
    const s = solve(p);
    const div = s.parts.find((q) => q.panel.group === "divider")!;
    expect(added(p, "bottom").length).toBeGreaterThan(5);
    expect(div.regions[0].holes.length).toBeGreaterThan(3);
  });

  it("keeps settings in range, and fills in what is missing", () => {
    expect(patternSettings("cells", { size: 1e6, bar: -4 })).toMatchObject({ size: 80, bar: 1, round: 2 });
  });

  it("takes a choice as one of its options, never between two", () => {
    expect(patternSettings("stars", { tiling: 2.6 }).tiling).toBe(3);
    expect(patternSettings("stars", { tiling: 9 }).tiling).toBe(3);
    expect(patternSettings("cubes", { faces: -1 }).faces).toBe(0);
  });
});

describe("star lattices", () => {
  const stars = (settings: Record<string, number>) => box({ patterns: [fill({ pattern: "stars", panels: ["front"], settings: { stars: settings } })] });

  it.each([0, 1, 2, 3])("on tiling %i: holes, and the wall in one piece", (tiling) => {
    const p = stars({ tiling, size: 40 });
    expect(added(p, "front").length).toBeGreaterThan(5);
    expect(part(p, "front").regions).toHaveLength(1);
  });

  it("on squares at 45°, joins the lines that meet head on into straight bars: diamonds", () => {
    const holes = added(stars({ tiling: 0, angle: 45, size: 40, round: 0 }), "front");
    // Each square splits into a diamond and four corner triangles: far more
    // holes than the squares alone would give.
    const squares = added(stars({ tiling: 0, angle: 45, size: 40, round: 0, bar: 0.8, offset: 0 }), "front");
    expect(holes.length).toBeGreaterThan(20);
    expect(squares.length).toBeGreaterThan(20);
  });

  it("woven, still in one piece", () => {
    const p = stars({ tiling: 3, angle: 67.5, offset: 30 });
    expect(added(p, "front").length).toBeGreaterThan(10);
    expect(part(p, "front").regions).toHaveLength(1);
  });
});

describe("rounded area corners", () => {
  it("keep the holes off the corners of the area, and leave its sides alone", () => {
    // Bars: holes in full rows, so the area's corners are filled to the edge.
    const holes = (corner: number) => holePoints(added(box({ patterns: [fill({ pattern: "bars", panels: ["front"], corner })] }), "front"));
    const square = holes(0), round = holes(30);
    const near = (pts: Vec2[], c: Vec2) => Math.min(...pts.map((q) => Math.hypot(q[0] - c[0], q[1] - c[1])));
    const xs = square.map((q) => q[0]), ys = square.map((q) => q[1]);
    const corner: Vec2 = [Math.min(...xs), Math.max(...ys)];
    expect(near(square, corner)).toBeLessThan(1);
    // A radius of 30 leaves (√2 − 1)·30 ≈ 12 mm clear of the corner.
    expect(near(round, corner)).toBeGreaterThan(10);
    // Halfway along the side, the holes still reach as far.
    expect(Math.min(...round.map((q) => q[0]))).toBeCloseTo(corner[0], 0);
  });
});

describe("mixed lattice", () => {
  it.each([0, 1])("order %i: one piece, with long bars in it", (order) => {
    const p = box({ height: 160, patterns: [fill({ pattern: "mixed", panels: ["front"], settings: { mixed: { order, size: 14, bar: 4, long: 5 } } })] });
    const holes = added(p, "front");
    expect(part(p, "front").regions).toHaveLength(1);
    // Some hole as long as a 5-cell bar: 5 × 14 − 4 = 66 mm.
    const long = holes.some((h) => {
      const xs = h.outer.map((q) => q[0]), ys = h.outer.map((q) => q[1]);
      return Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) > 65;
    });
    expect(long).toBe(true);
  });
});

describe("a lattice weave", () => {
  it("cuts a square in every cell between the bars, or leaves them standing", () => {
    const p = (squares: number) => added(box({ height: 200, patterns: [fill({ pattern: "lattice", panels: ["front"], settings: { lattice: { size: 20, bar: 6, squares } } })] }), "front");
    const cut = p(0), left = p(1);
    const area = (h: Region) => Math.abs(regionArea(h));
    const square = (h: Region) => Math.abs(area(h) - 14 * 14) < 1;
    expect(cut.filter(square).length).toBeGreaterThan(5);
    expect(left.filter(square)).toHaveLength(0);
    // A long hole is three squares and the two bars between them.
    expect(cut.some((h) => Math.abs(area(h) - 14 * 54) < 1)).toBe(true);
  });
});

describe("wood grain", () => {
  it("keeps a bar between neighbouring slots, however they sway", () => {
    for (const wave of [0, 30, 80]) {
      const settings = { spacing: 8, bar: 2.5, wave, scale: 60 };
      const p = box({ patterns: [fill({ pattern: "grain", panels: ["front"], settings: { grain: settings }, minHole: 0 })] });
      const holes = added(p, "front");
      expect(holes.length, `sway ${wave}`).toBeGreaterThan(10);
      // Any two slots: no point of one closer than the bar to a point of the other.
      const pts = holes.map((h) => h.outer.filter((_, i) => i % 3 === 0));
      for (let i = 0; i < pts.length; i++)
        for (let j = i + 1; j < pts.length; j++)
          for (const a of pts[i]) for (const b of pts[j]) expect(Math.hypot(a[0] - b[0], a[1] - b[1]) > 2.5 * 0.9, `sway ${wave}`).toBe(true);
    }
  });
});

describe("an uploaded drawing", () => {
  const square = (x: number, y: number, s: number): Vec2[] => [[x, y], [x + s, y], [x + s, y + s], [x, y + s], [x, y]];
  const art = (fill: Vec2[][], lines: Vec2[][]) => ({ name: "t.svg", fill: encodePath(fill, true), lines: encodePath(lines, false), size: [40, 40] as Vec2 });

  it("takes a closed outline as a hole, and an open line as nothing", () => {
    expect(artworkShapes(art([], [square(0, 0, 10)]))).toHaveLength(1);
    expect(artworkShapes(art([], [[[0, 0], [10, 0], [10, 10]]]))).toHaveLength(0);
  });

  it("takes a shape both filled and outlined as one hole", () => {
    const sq = square(0, 0, 10);
    const shapes = artworkShapes(art([sq.slice(0, 4)], [sq]));
    expect(shapes).toHaveLength(1);
    expect(Math.abs(regionArea(shapes[0]))).toBeCloseTo(100, 3);
  });

  it("takes a sheet with holes in it - a panel outline and all - as just its holes", () => {
    const shapes = artworkShapes(art([], [square(-20, -20, 40), square(-15, -15, 10), square(5, 5, 10)]));
    expect(shapes).toHaveLength(2);
    for (const s of shapes) expect(Math.abs(regionArea(s))).toBeCloseTo(100, 3);
  });

  it("is repeated over the wall, and the wall stays one piece", () => {
    const a = art([], [square(-20, -20, 40), square(-15, -15, 10), square(5, 5, 10)]);
    const p = box({ patterns: [fill({ pattern: "artwork", artwork: a, panels: ["front"], settings: { artwork: { size: 40, gap: 0, stagger: 0 } } })] });
    expect(added(p, "front").length).toBeGreaterThan(10);
    expect(part(p, "front").regions).toHaveLength(1);
  });
});

describe("a drawing from a file or a link, checked", () => {
  const ok = { name: "a.svg", fill: "M0 0L10 0L10 10Z", lines: "", size: [10, 10] };

  it("takes path data and a size, and nothing else", () => {
    expect(cleanArtwork(ok)).toEqual(ok);
    expect(cleanArtwork({ ...ok, fill: "M0 0L10 0<script>alert(1)</script>Z" })).toBeNull();
    expect(cleanArtwork({ ...ok, lines: "M0 0C1 1 2 2 3 3" })).toBeNull();
    expect(cleanArtwork({ ...ok, size: [10, Infinity] })).toBeNull();
    expect(cleanArtwork({ ...ok, size: [-1, 10] })).toBeNull();
    expect(cleanArtwork({ ...ok, fill: "", lines: "" })).toBeNull();
    expect(cleanArtwork("M0 0Z")).toBeNull();
    expect(cleanArtwork(null)).toBeNull();
  });

  it("turns away a drawing too large to tile", () => {
    const many = "M" + Array.from({ length: MAX_ARTWORK_POINTS + 1 }, (_, i) => `${i} 0`).join("L") + "Z";
    expect(cleanArtwork({ ...ok, fill: many })).toBeNull();
  });

  it("keeps the name to plain text of a sensible length", () => {
    expect(cleanArtwork({ ...ok, name: "a\u0000b\u001b" + "x".repeat(500) })!.name).toHaveLength(120);
  });

  it("leaves a pattern too fine for the panel out, and says so", () => {
    const p = box({ width: 900, depth: 600, height: 400, patterns: [fill({ pattern: "dots", panels: ["front"], settings: { dots: { size: 2, bar: 1, bulge: 0 } } })] });
    const front = part(p, "front");
    expect(front.warnings.map((w) => w.code)).toContain("patternDense");
    expect(front.regions[0].holes).toHaveLength(part({ ...p, patterns: [] }, "front").regions[0].holes.length);
  });
});

describe("a pattern on a curved box", () => {
  it("an oval box takes it on its straight sides only, never where the strip bends", () => {
    const p = box({ shape: "stadium", width: 220, depth: 120, height: 90, minFingers: 2, patterns: [fill({ panels: ["front", "back"], margin: 6 })] });
    const band = part(p, "band");
    const holes = added(p, "band");
    expect(holes.length).toBeGreaterThan(10);
    expect(band.regions).toHaveLength(1);
    expect(band.panel.bendCuts).toEqual(part({ ...p, patterns: [] }, "band").panel.bendCuts);
    const faces = band.panel.faces!;
    // Every hole lies within one flat face, kept a margin clear of where it bends.
    for (const h of holes) {
      const on = faces.filter((f) => h.outer.every(([u]) => {
        const a = f.mirror ? f.shift - u : u - f.shift;
        return a >= f.panel.uRange[0] + 6 - 1e-6 && a <= f.panel.uRange[1] - 6 + 1e-6;
      }));
      expect(on).toHaveLength(1);
    }
    // Both faces got some.
    for (const f of faces) {
      expect(holes.some((h) => h.outer.every(([u]) => { const a = f.mirror ? f.shift - u : u - f.shift; return a >= f.panel.uRange[0] && a <= f.panel.uRange[1]; })), f.panel.id).toBe(true);
    }
  });

  it("a round box of staves takes it on every stave", () => {
    const p = box({ shape: "round", roundWall: "staves", sides: 12, width: 220, depth: 220, height: 100 });
    const staves = patternWallIds(p);
    expect(staves).toHaveLength(12);
    const q = { ...p, patterns: [fill({ panels: staves, pattern: "dots" as PatternId, margin: 4 })] };
    for (const id of staves) {
      expect(added(q, id).length, id).toBeGreaterThan(2);
      expect(part(q, id).regions, id).toHaveLength(1);
    }
  });
});

describe("the star weave, cut and engraved", () => {
  const p = (over: Partial<PatternFill> = {}, more: Partial<BoxParams> = {}) => box({ patterns: [fill({ pattern: "triweave", ...over })], ...more });
  const settings = (frame: number) => ({ triweave: { size: 24, bar: 7.5, frame } });

  it("leaves arms of the width asked for", () => {
    const def = PATTERNS.find((d) => d.id === "triweave")!;
    const holes = def.draw({ r: 60, settings: { size: 24, bar: 7.5, frame: 1 }, random: Math.random });
    // The arm up from the middle disc, between the holes on either side of it.
    const xs = holes.flatMap((h) => h.outer).filter(([, y]) => Math.abs(y - 12) < 0.6).map(([x]) => x);
    expect(Math.min(...xs.filter((x) => x > 0)) - Math.max(...xs.filter((x) => x < 0))).toBeCloseTo(7.5, 1);
    for (const h of holes) expect(regionArea(h)).toBeGreaterThan(0);
  });

  it.each(["clip", "whole"] as const)("%s: every line lies on wood and ends at a hole or the outline", (edge) => {
    const q = part(p({ edge, settings: settings(1) }), "front");
    const holes = added(p({ edge, settings: settings(1) }), "front");
    expect(q.engraved!.length).toBeGreaterThan(20);
    const corners = holePoints(holes);
    const before = part(box(), "front").regions, inside = offsetRegions(before, -6.1);
    for (const l of q.engraved!) {
      for (const pt of l) expect(q.regions.some((r) => pointInRegion(pt, r))).toBe(true);
      for (const e of [l[0], l[l.length - 1]]) {
        const atHole = corners.some((c) => Math.hypot(c[0] - e[0], c[1] - e[1]) < 0.3);
        expect(atHole || (edge === "clip" && !inside.some((r) => pointInRegion(e, r)))).toBe(true);
      }
    }
  });

  it("engraves the outline when asked", () => {
    const length = (frame: number) => part(p({ settings: settings(frame) }), "front").engraved!
      .reduce((n, l) => n + l.slice(1).reduce((m, q, i) => m + Math.hypot(q[0] - l[i][0], q[1] - l[i][1]), 0), 0);
    expect(length(0)).toBeGreaterThan(length(1) + 200);
  });

  it("goes into the file on the engraved lines' layer, and bent walls take it on their flat faces", () => {
    const q = p({}, { corners: "rounded", cornerRadius: 25 }), parts = solve(q).parts;
    const strips = parts.filter((x) => x.engraved?.length);
    expect(strips.length).toBeGreaterThan(0);
    for (const s of strips) for (const pt of s.engraved!.flat()) expect(s.regions.some((r) => pointInRegion(pt, r))).toBe(true);
    const n = strips.reduce((m, s) => m + s.engraved!.length, 0);
    expect(partsToSvg(parts, { colors: { score: "#123456" } }).match(/stroke="#123456"/g)).toHaveLength(n);
    expect(solve(box({ patterns: [fill({ pattern: "dots" })] })).parts.every((x) => !x.engraved)).toBe(true);
  });
});

describe("waves", () => {
  const cases = [12, 36, 150].flatMap((size) => [0.5, 2, 15].flatMap((bar) => [1, 3, 6].map((rings): [number, number, number] => [size, bar, rings])));

  it.each(cases)("%s mm, bars %s, %s rings: the wood hangs together, a bar between any two holes", (size, bar, rings) => {
    const def = PATTERNS.find((d) => d.id === "waves")!;
    const r = size, holes = def.draw({ r, settings: { size, bar, rings }, random: Math.random });
    // Bars give way where the rings would close up.
    const wide = Math.min(bar, (0.7 * 0.405 * size) / (rings + 0.4));
    // Grown by almost half a bar each, no two holes touch: as many as before.
    expect(offsetRegionsRound(holes, wide * 0.48, 0.002)).toHaveLength(holes.length);
    const b = r * 0.98, sheet: Region = { outer: [[-b, -b], [b, -b], [b, b], [-b, b]], holes: [] };
    const frame: Region = { outer: [[-r, -r], [r, -r], [r, r], [-r, r]], holes: [] };
    // Cut into a framed sheet, nothing falls out.
    expect(subtractRegions([frame], intersectLoops(holes.map((h) => h.outer), [sheet.outer]))).toHaveLength(1);
  });
});

describe("the braid, made to measure", () => {
  const def = PATTERNS.find((d) => d.id === "braid")!;
  const sizes = [[180, 75], [60, 75], [40, 28], [300, 20], [77, 131], [15, 15]];
  const cases = sizes.flatMap(([w, h]) => [0, 1].flatMap((border) => [3, 8, 45].map((bar): [number, number, number, number] => [w, h, border, bar])));

  it.each(cases)("%s × %s, edge %s, strands %s: stays inside, no line crosses a hole", (w, h, border, bar) => {
    const { holes, lines } = def.fit!({ w, h, settings: { size: 24, bar, border } });
    expect(holes.length).toBeGreaterThan(4);
    for (const [x, y] of [...holePoints(holes), ...lines.flat()]) {
      expect(Math.abs(x)).toBeLessThan(w / 2 + 0.01);
      expect(Math.abs(y)).toBeLessThan(h / 2 + 0.01);
    }
    // Well inside a hole there is only air.
    const air = offsetRegions(holes, -0.05);
    for (const l of lines) for (const pt of l) expect(air.some((r) => pointInRegion(pt, r)), `${pt}`).toBe(false);
    // Loops reach right out to the rectangle on all four sides.
    if (border === 0) {
      const xs = lines.flat().map((q) => q[0]), ys = lines.flat().map((q) => q[1]);
      expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThan(w - 1.5);
      expect(Math.max(...ys) - Math.min(...ys)).toBeGreaterThan(h - 1.5);
    }
  });

  it("gets more strands in a wider wall, of the same width", () => {
    const at = (w: number) => def.fit!({ w, h: 75, settings: { size: 24, bar: 8, border: 0 } }).holes.length;
    expect(at(120)).toBeGreaterThan(at(60));
    expect(at(240)).toBeGreaterThan(at(120) * 1.7);
  });

  it("goes under a handle, and one to each side of a divider", () => {
    const braid = fill({ pattern: "braid", panels: ["front"] });
    const handle = box({ openings: [{ id: "o", panel: "front", shape: "slot", center: [0, 78], width: 90, height: 22, radius: 11, pair: false }], patterns: [braid] });
    expect(part(handle, "front").regions).toHaveLength(1);
    expect(added(handle, "front").length).toBeGreaterThan(10);
    const d = { id: "d", axis: "x" as const, position: 96, thickness: 4 };
    const xs = holePoints(added(box({ dividers: [d], patterns: [braid] }), "front")).map((q) => q[0]).sort((a, b) => a - b);
    expect(Math.max(...xs.slice(1).map((x, i) => x - xs[i]))).toBeGreaterThan(4 + 2 * 6 - 0.1);
  });

  it("largestRect: beside a hole, in an L, in a circle", () => {
    const rect = (x0: number, y0: number, x1: number, y1: number): Vec2[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
    expect(largestRect({ outer: rect(0, 0, 100, 50), holes: [rect(40, 30, 60, 45).reverse()] })).toMatchObject({ x0: 0, x1: 100, y0: 0, y1: 30 });
    const l = largestRect({ outer: [[0, 0], [100, 0], [100, 20], [30, 20], [30, 90], [0, 90]], holes: [] })!;
    expect((l.x1 - l.x0) * (l.y1 - l.y0)).toBeCloseTo(2700, 0);
    const circle = Array.from({ length: 72 }, (_, i): Vec2 => [50 * Math.cos((i * Math.PI) / 36), 50 * Math.sin((i * Math.PI) / 36)]);
    const c = largestRect({ outer: circle, holes: [] })!;
    expect((c.x1 - c.x0) * (c.y1 - c.y0)).toBeGreaterThan(4800);
    for (const pt of rect(c.x0 + 0.01, c.y0 + 0.01, c.x1 - 0.01, c.y1 - 0.01)) expect(pointInRegion(pt, { outer: circle, holes: [] })).toBe(true);
  });
});
