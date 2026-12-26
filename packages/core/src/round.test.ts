import { describe, expect, it } from "vitest";
import { type BoxParams, DEFAULT_BOX, buildBox, innerSize, outerSize } from "./box.js";
import type { Part, SolvedAssembly } from "./assembly.js";
import { localToWorld } from "./assembly.js";
import { bentPoint } from "./flex.js";
import { type Region, type Vec2, intersectLoops, loopBounds, pointInLoop, regionArea } from "./geometry.js";
import { MIN_STAVES, flexSeamDepth, roundLayout, staveCount } from "./round.js";

const box = (over: Partial<BoxParams> = {}): BoxParams => ({
  ...DEFAULT_BOX, shape: "round", width: 150, depth: 150, height: 80, ...over,
});

const solve = (p: BoxParams): SolvedAssembly =>
  buildBox(p, { fingerWidth: p.fingerWidth, minFingers: p.minFingers, fingerOverhang: p.fingerOverhang, kerf: 0.1 });

const part = (s: SolvedAssembly, id: string): Part => {
  const found = s.parts.find((q) => q.panel.id === id);
  if (!found) throw new Error(`no part ${id}`);
  return found;
};

/** Whether a point of a plate, seen from above, is wood. */
const isWood = (regions: Region[], q: Vec2): boolean =>
  regions.some((r) => pointInLoop(q, r.outer) && !r.holes.some((h) => pointInLoop(q, h)));

const area = (loops: Vec2[][]) => loops.reduce((s, l) => s + regionArea({ outer: l, holes: [] }), 0);

/** Where a point of the bent strip ends up, seen from above. */
function rolled(band: Part, u: number, n: number): Vec2 {
  const p = band.panel;
  const q = bentPoint({ u0: p.uRange[0], bends: p.bend ?? [], offset: p.offset, thickness: p.thickness, outside: p.outside ?? 1 }, u, n);
  return [q.along, q.across];
}

describe("round box, flex wall", () => {
  it("is a bottom, a top ring and one strip, and a lid of a disc and a guide ring", () => {
    for (const lid of ["none", "fixed", "liftoff"] as const) {
      const s = solve(box({ lid }));
      expect(s.warnings, lid).toEqual([]);
      expect(s.parts.map((q) => q.panel.id), lid).toEqual([
        "bottom", "top", "band", ...(lid === "liftoff" ? ["lid-top", "lid-rim-1"] : []),
      ]);
      // Open or with a lid the top is a ring; closed, a whole disc.
      expect(part(s, "top").regions[0].holes.length, lid).toBe(lid === "fixed" ? 0 : 1);
      const band = part(s, "band");
      expect(band.regions.length).toBe(1);
      expect(band.panel.bend?.length).toBe(1);
      expect(Math.abs(band.panel.bend![0].sweep)).toBeCloseTo(2 * Math.PI, 9);
      expect(band.panel.bendCuts!.length).toBeGreaterThan(100);
    }
  });

  it("rolls up into a circle as wide as the plates", () => {
    const p = box();
    const band = part(solve(p), "band");
    const L = roundLayout(p, outerSize(p));
    const b = band.panel.bend![0];
    for (let i = 0; i <= 60; i++) {
      const u = b.at + (b.length * i) / 60;
      const out = rolled(band, u, band.panel.offset + band.panel.thickness);
      const inn = rolled(band, u, band.panel.offset);
      expect(Math.hypot(out[0] - L.cx, out[1] - L.cy)).toBeCloseTo(L.R, 6);
      expect(Math.hypot(inn[0] - L.cx, inn[1] - L.cy)).toBeCloseTo(L.R - p.thickness.wall, 6);
    }
  });

  it("drops every tab into a notch in the bottom and the top ring", () => {
    const p = box();
    const s = solve(p);
    const band = part(s, "band");
    const L = roundLayout(p, outerSize(p));
    const mid = band.panel.offset + band.panel.thickness / 2;
    const loops = band.regions.flatMap((r) => [r.outer, ...r.holes]);
    const tabs = intersectLoops(loops, [[[-1e4, -1], [1e4, -1], [1e4, L.tb - 0.5], [-1e4, L.tb - 0.5]]]);
    expect(tabs.length).toBe(L.tabs.angles.length);
    for (const plate of ["bottom", "top"]) {
      const regions = part(s, plate).regions;
      for (const t of tabs) {
        const b = loopBounds(t.outer);
        const at = rolled(band, (b.x0 + b.x1) / 2, mid);
        expect(isWood(regions, at), `${plate} tab`).toBe(false);
      }
      // Between the tabs the plate is under the wall.
      const between = rolled(band, (loopBounds(tabs[0].outer).x1 + loopBounds(tabs[1].outer).x0) / 2, mid);
      expect(isWood(regions, between), plate).toBe(true);
    }
  });

  it("closes its seam with dovetails that fill their sockets, rounded to lead in", () => {
    const p = box();
    const band = part(solve(p), "band");
    const L = roundLayout(p, outerSize(p));
    const depth = flexSeamDepth(p.thickness.wall);
    const [u0, u1] = band.panel.uRange;
    const end = u1 - depth;
    const loops = band.regions.flatMap((r) => [r.outer, ...r.holes]);
    const window = (x0: number): Vec2[] => [[x0, L.tb], [x0 + depth, L.tb], [x0 + depth, L.H - L.tt], [x0, L.H - L.tt]];
    const tails = intersectLoops(loops, [window(end)]).map((r) => r.outer.map(([u, v]) => [u - end + u0, v] as Vec2));
    const start = intersectLoops(loops, [window(u0)]).map((r) => r.outer);
    expect(tails.length).toBeGreaterThan(1);
    // The rounded corners either side are drawn in short chords: they meet to a few µm.
    expect(area(intersectLoops(tails, start).map((r) => r.outer))).toBeLessThan(0.05);
    // Together they are the whole wall there: the corners are rounded on both
    // sides alike, so a rounded tip fills a rounded socket.
    expect(Math.abs(area(tails) + area(start) - depth * (L.H - L.tt - L.tb))).toBeLessThan(0.3);
    // The tips' corners are rounded off, to lead the tails in.
    for (const tl of tails) {
      const b = loopBounds(tl);
      if (b.y1 - b.y0 > 0.8 * L.H) continue;
      expect(pointInLoop([b.x1 - 0.05, b.y0 + 0.05], tl)).toBe(false);
    }
    // A tail widens towards its tip: the seam cannot be pulled apart.
    const across = (u: number) => area(intersectLoops(tails, [[[u, 0], [u + 0.1, 0], [u + 0.1, L.H], [u, L.H]]]).map((r) => r.outer)) / 0.1;
    const past = 0.25 * p.thickness.wall + 0.1;
    expect(across(u0 + depth - past)).toBeGreaterThan(across(u0 + past) + 1);
  });

  it("sizes the box by the plates, and inside by the wall", () => {
    const p = box({ dimensions: "outer" });
    expect(outerSize(p).width).toBe(150);
    expect(outerSize(p).depth).toBe(150);
    expect(innerSize(p).width).toBeCloseTo(150 - 2 * p.thickness.wall, 9);
    expect(innerSize(p).height).toBeCloseTo(80 - p.thickness.bottom - p.thickness.top, 9);
  });

  it("guides the lid into the top ring's hole", () => {
    const p = box({ lid: "liftoff" });
    const s = solve(p);
    const L = roundLayout(p, outerSize(p));
    const ring = loopBounds(part(s, "lid-rim-1").regions[0].outer);
    expect((ring.x1 - ring.x0) / 2).toBeCloseTo(L.hole - p.lidClearance, 1);
    const top = loopBounds(part(s, "lid-top").regions[0].outer);
    expect((top.x1 - top.x0) / 2).toBeCloseTo(L.R, 1);
  });
});

describe("round box, staves", () => {
  const staves = (over: Partial<BoxParams> = {}) => box({ roundWall: "staves", sides: 16, ...over });

  it("is a ring of staves between a bottom and a top ring, without warnings", () => {
    for (const lid of ["none", "fixed", "liftoff"] as const) {
      const s = solve(staves({ lid }));
      expect(s.warnings, lid).toEqual([]);
      expect(s.parts.filter((q) => q.panel.id.startsWith("stave-")).length).toBe(16);
      for (const q of s.parts) expect(q.regions.length, q.panel.id).toBe(1);
    }
    expect(staveCount(staves({ sides: 2 }))).toBe(MIN_STAVES);
  });

  it("stands the staves edge to edge on the inside, with nothing overlapping", () => {
    const p = staves();
    const s = solve(p);
    const n = 16;
    const corner = (i: number, end: 0 | 1, face: "in" | "out"): Vec2 => {
      const q = part(s, `stave-${i}`).panel;
      const n2 = face === "in" ? q.offset : q.offset + q.thickness;
      const w = localToWorld(q, q.uRange[end], 40, n2);
      return [w[0], w[1]];
    };
    for (let i = 1; i <= n; i++) {
      const next = (i % n) + 1;
      const a = corner(i, 1, "in"), b = corner(next, 0, "in");
      expect(Math.hypot(a[0] - b[0], a[1] - b[1]), `${i}`).toBeLessThan(1e-6);
      // Outside they stand apart: the thin gap at each corner.
      const c = corner(i, 1, "out"), d = corner(next, 0, "out");
      expect(Math.hypot(c[0] - d[0], c[1] - d[1]), `${i}`).toBeGreaterThan(0.1);
    }
  });

  it("puts every tenon through a slot in the bottom and the top ring", () => {
    const p = staves();
    const s = solve(p);
    const L = roundLayout(p, outerSize(p));
    for (const plate of ["bottom", "top"]) {
      const regions = part(s, plate).regions;
      for (let i = 1; i <= 16; i++) {
        const q = part(s, `stave-${i}`).panel;
        const mid = (q.uRange[0] + q.uRange[1]) / 2;
        const z = plate === "bottom" ? L.tb / 2 : L.H - L.tt / 2;
        const w = localToWorld(q, mid, z, q.offset + q.thickness / 2);
        expect(isWood(regions, [w[0], w[1]]), `${plate} ${i}`).toBe(false);
        // Beside the tenon, under the stave's shoulder, the plate is wood.
        const s2 = localToWorld(q, q.uRange[0] + 0.5, z, q.offset + q.thickness / 2);
        expect(isWood(regions, [s2[0], s2[1]]), `${plate} ${i} shoulder`).toBe(true);
      }
    }
  });

  it("sets the staves a board in from the plates' edge", () => {
    const p = staves({ dimensions: "outer" });
    const L = roundLayout(p, outerSize(p));
    expect(L.staves.outer).toBeCloseTo(L.R - p.thickness.wall, 9);
    expect(innerSize(p).width).toBeCloseTo(2 * L.staves.inner, 9);
  });
});
