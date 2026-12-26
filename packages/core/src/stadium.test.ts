import { describe, expect, it } from "vitest";
import { type BoxParams, type Opening, type WallRef, DEFAULT_BOX, buildBox, openingSafeRect, outerSize } from "./box.js";
import type { SolvedAssembly } from "./assembly.js";
import { bentPoint, bendLength, POPLAR_PLYWOOD } from "./flex.js";
import { seamDepth, seamSetBack, stadiumStraight, stadiumWallLength } from "./stadium.js";
import { type Region, type Vec2, intersectLoops, loopBounds, pointInLoop, regionArea } from "./geometry.js";
import { partMarks, partsToSvg } from "./svg.js";
import { faceToUv, faceUvToPart, uvToFace, withFaces } from "./faces.js";

const box = (over: Partial<BoxParams> = {}): BoxParams => ({
  ...DEFAULT_BOX, shape: "stadium", width: 200, depth: 140, height: 90, minFingers: 2, ...over,
});

const solve = (p: BoxParams): SolvedAssembly =>
  buildBox(p, { fingerWidth: p.fingerWidth, minFingers: p.minFingers, fingerOverhang: p.fingerOverhang, kerf: 0.15 });

const part = (s: SolvedAssembly, id: string) => {
  const found = s.parts.find((q) => q.panel.id === id);
  if (!found) throw new Error(`no part ${id}`);
  return found;
};

const area = (loops: Vec2[][]) => loops.reduce((s, l) => s + regionArea({ outer: l, holes: [] }), 0);

/** The strip's rolled-up outline from u0 to u1, seen from above, in the box's own x, y. */
function rolledFace(p: BoxParams, face: "outside" | "inside", from?: number, to?: number): Vec2[] {
  const band = part(solve(p), "band").panel;
  const strip = {
    u0: band.uRange[0], bends: band.bend ?? [], offset: band.offset,
    thickness: band.thickness, outside: band.outside ?? 1,
  };
  const n = face === "outside" ? band.offset + band.thickness : band.offset;
  const [u0, u1] = [from ?? band.uRange[0], to ?? band.uRange[1]];
  return Array.from({ length: 241 }, (_, i) => {
    const q = bentPoint(strip, u0 + ((u1 - u0) * i) / 240, n);
    return [q.along, q.across] as Vec2;
  });
}

/** A stretch of the wall seen from above: the ring of wall it makes, as one loop. */
const rolledRing = (p: BoxParams, from: number, to: number): Vec2[] => [
  ...rolledFace(p, "outside", from, to), ...rolledFace(p, "inside", from, to).reverse(),
];

/** Where the strip is wood up a line across it at u, as z ranges. */
function woodAt(regions: Region[], u: number): number {
  const line = [[[u - 0.01, -1000], [u + 0.01, -1000], [u + 0.01, 1000], [u - 0.01, 1000]] as Vec2[]];
  return area(intersectLoops(regions.flatMap((r) => [r.outer, ...r.holes]), line).map((r) => r.outer)) / 0.02;
}

describe("stadium box", () => {
  it("is one wall strip, bent at both ends, and a plate under it", () => {
    for (const lid of ["none", "fixed", "liftoff"] as const) {
      const p = box({ lid });
      const s = solve(p);
      expect(s.warnings, `lid ${lid}`).toEqual([]);
      expect(s.parts.map((q) => q.panel.id)).toEqual([
        "bottom", ...(lid === "fixed" ? ["top"] : []), "band",
        // The lid is glued rings under a top: nothing bent (see gluedlid.test.ts).
        ...(lid === "liftoff" ? ["lid-top", "lid-rim-1"] : []),
      ]);
      const band = part(s, "band");
      expect(band.regions.length, lid).toBe(1);
      expect(band.panel.bend?.length, lid).toBe(2);
      expect(band.panel.bendCuts?.length ?? 0, lid).toBeGreaterThan(20);
      // Its straight stretches are the walls things are placed on.
      expect(band.panel.faces?.map((f) => f.panel.id)).toEqual(["back", "front"]);
      expect(s.parts.filter((q) => q.panel.bend).map((q) => q.panel.id)).toEqual(["band"]);
    }
  });

  it("lays the wall flat as two straight runs and two bends, and the tails past them", () => {
    const p = box();
    const size = outerSize(p);
    const t = p.thickness.wall, R = size.depth / 2;
    const want = 2 * stadiumStraight(size) + 2 * bendLength(R, Math.PI, t, POPLAR_PLYWOOD.k);
    expect(stadiumWallLength(size, t, POPLAR_PLYWOOD.k)).toBeCloseTo(want, 6);
    const band = part(solve(p), "band").panel;
    expect(band.uRange[1] - band.uRange[0]).toBeCloseTo(want + seamDepth(t), 6);
    // Each end is cut as long as the arc of the layer that keeps its length,
    // k of the board out from the inside: between the inside and outside arcs.
    for (const b of band.bend ?? []) {
      expect(b.length).toBeCloseTo(Math.PI * (R - t + POPLAR_PLYWOOD.k * t), 6);
      expect(b.length).toBeGreaterThan(Math.PI * (R - t));
      expect(b.length).toBeLessThan(Math.PI * R);
    }
  });

  it("rolls up into the box's outline and comes round to where it started", () => {
    const p = box();
    const size = outerSize(p);
    const R = size.depth / 2;
    const t = p.thickness.wall;
    const band = part(solve(p), "band").panel;
    const [b1, b2] = band.bend!;
    // Straight where the walls are, round where the ends are, on both faces.
    const onOutline = ([x, y]: Vec2, r: number) => {
      if (x < R - 1e-6) return Math.hypot(x - R, y - R) - r;
      if (x > size.width - R + 1e-6) return Math.hypot(x - (size.width - R), y - R) - r;
      return Math.min(Math.abs(y - (R - r)), Math.abs(y - (R + r)));
    };
    const end = b2.at + b2.length;
    for (const q of rolledFace(p, "outside", band.uRange[0], end)) expect(onOutline(q, R)).toBeCloseTo(0, 6);
    for (const q of rolledFace(p, "inside", band.uRange[0], end)) expect(onOutline(q, R - t)).toBeCloseTo(0, 6);
    // The bends sit at the box's ends.
    for (const [b, cx] of [[b1, size.width - R], [b2, R]] as const) {
      const mid = rolledFace(p, "outside", b.at + b.length / 2, b.at + b.length / 2)[0];
      expect(Math.abs(mid[0] - cx) + R, "end").toBeCloseTo(Math.max(Math.abs(mid[0] - cx) + R, R), 6);
      expect(mid[1]).toBeCloseTo(R, 6);
    }
    // Round the box it comes back past the back's left end to the seam,
    // which is where it starts, and the tails carry on into the start.
    const [start] = rolledFace(p, "outside", band.uRange[0], band.uRange[0]);
    expect(start[0]).toBeCloseTo(R + seamSetBack(t), 6);
    const [back] = rolledFace(p, "outside", end + seamSetBack(t), end + seamSetBack(t));
    expect(back[0]).toBeCloseTo(start[0], 6);
    expect(back[1]).toBeCloseTo(start[1], 6);
    const [tip] = rolledFace(p, "outside", band.uRange[1], band.uRange[1]);
    expect(tip[0]).toBeCloseTo(start[0] + seamDepth(t), 6);
    expect(tip[1]).toBeCloseTo(size.depth, 6);
  });

  it("closes the seam with dovetails that fill the sockets, and hold", () => {
    for (const over of [{}, { lid: "fixed" as const }, { height: 40 }, { lid: "fixed" as const, brim: 4, topBrim: 4 }]) {
      const p = box(over);
      const band = part(solve(p), "band");
      const depth = seamDepth(p.thickness.wall);
      const [u0, u1] = band.panel.uRange;
      const end = u1 - depth;
      const loops = band.regions.flatMap((r) => [r.outer, ...r.holes]);
      const window = (x0: number): Vec2[] => [[x0, -1000], [x0 + depth, -1000], [x0 + depth, 1000], [x0, 1000]];
      // The tails, moved round the box onto the start.
      const tails = intersectLoops(loops, [window(end)]).map((r) => ({
        outer: r.outer.map(([u, v]) => [u - end + u0, v] as Vec2), holes: r.holes,
      }));
      const start = intersectLoops(loops, [window(u0)]);
      const tailArea = area(tails.map((r) => r.outer));
      expect(tailArea, JSON.stringify(over)).toBeGreaterThan(depth * 10);
      // Nothing of a tail lands on wood, and together they are the whole wall there.
      const clash = intersectLoops(tails.map((r) => r.outer), start.map((r) => r.outer));
      expect(area(clash.map((r) => r.outer)), JSON.stringify(over)).toBeLessThan(0.05);
      // Up the middle of the wall, well inside the dovetails, the seam is wood
      const H = outerSize(p).height;
      const mid: Vec2[] = [[u0, 0.3 * H], [u0 + depth, 0.3 * H], [u0 + depth, 0.7 * H], [u0, 0.7 * H]];
      const inMid = (rs: { outer: Vec2[] }[]) => area(intersectLoops(rs.map((r) => r.outer), [mid]).map((r) => r.outer));
      // all the way across: the corners are rounded on both sides alike, so a
      // rounded tip fills a rounded socket.
      // (The arcs either side are drawn in short chords: they meet to a few µm, no more.)
      expect(Math.abs(inMid(start) + inMid(tails) - depth * 0.4 * H), JSON.stringify(over)).toBeLessThan(0.3);
      // The tips' corners are rounded off, to lead the tails in.
      for (const tl of tails) {
        const b = loopBounds(tl.outer);
        if (b.y1 - b.y0 > 0.8 * H) continue;
        expect(pointInLoop([b.x1 - 0.05, b.y0 + 0.05], tl.outer), JSON.stringify(over)).toBe(false);
      }
      // A tail is wider at its tip than at its root: pulling the seam apart
      // would have to break it.
      // Measured past the rounded corners at either end.
      const past = 0.25 * p.thickness.wall + 0.1;
      expect(woodAt(tails, u0 + depth - past), JSON.stringify(over)).toBeGreaterThan(woodAt(tails, u0 + past) + 1);
    }
  });

  it("gives the plate's rim room where the wall bends", () => {
    const p = box();
    const size = outerSize(p);
    const plate = part(solve(p), "bottom").regions[0].outer;
    const b = loopBounds(plate);
    // The rim runs from wall face to wall face, and stops a board's thickness
    // inside the box's own ends - that is where the wall starts to curve.
    expect(b.y0).toBeCloseTo(0, 6);
    expect(b.y1).toBeCloseTo(size.depth, 6);
    expect(b.x0).toBeGreaterThan(0);
    expect(b.x0).toBeCloseTo(size.depth / 2 - (size.depth / 2 - p.thickness.wall - 0.075), 6);
    expect(b.x1).toBeCloseTo(size.width - b.x0, 6);
  });

  it("never lets a bent end ride over the plate", () => {
    for (const lid of ["none", "liftoff"] as const) {
      const p = box({ lid });
      const plate = part(solve(p), "bottom").regions[0];
      for (const b of part(solve(p), "band").panel.bend!) {
        const overlap = intersectLoops([plate.outer], [rolledRing(p, b.at, b.at + b.length)]);
        expect(area(overlap.map((r) => r.outer)), `${b.at} ${lid}`).toBeLessThan(0.01);
      }
    }
  });

  it("interlocks with the plate along each straight rim", () => {
    const p = box();
    const s = solve(p);
    const size = outerSize(p);
    const t = p.thickness.wall;
    const faces = withFaces(s.parts);
    const plate = part(s, "bottom").regions;
    for (const [id, y] of [["front", 0], ["back", size.depth - t]] as const) {
      const band = { x0: size.depth / 2, y0: y, x1: size.width - size.depth / 2, y1: y + t };
      const wall = faces.find((q) => q.panel.id === id)!.regions;
      const strip = (y0: number): Vec2[] => [[band.x0, y0], [band.x1, y0], [band.x1, y0 + t], [band.x0, y0 + t]];
      const inBand = (regions: typeof plate, y0: number) =>
        area(intersectLoops(regions.flatMap((r) => [r.outer, ...r.holes]), [strip(y0)]).map((r) => r.outer));
      const wanted = (band.x1 - band.x0) * t;
      // Everything of the joint band is wood once, from one of the two, and
      // never from both - that is what a finger joint is. The wall's band is
      // its bottom edge, the plate's its rim.
      expect(inBand(plate, y) + inBand(wall, 0), id).toBeCloseTo(wanted, 1);
      expect(inBand(plate, y), id).toBeGreaterThan(wanted * 0.3);
      expect(inBand(wall, 0), id).toBeGreaterThan(wanted * 0.3);
    }
  });

  it("says so when there is nothing straight left to joint", () => {
    const s = solve(box({ width: 140 })); // as wide as it is deep: a circle, with no straight wall at all
    expect(s.warnings.map((w) => w.code)).toContain("noFingers");
  });

  it("says so when an end is too tight or too low to bend", () => {
    const codes = (p: BoxParams) => solve(p).warnings.filter((w) => w.code === "bendTooSmall" || w.code === "bendTight").length;
    expect(codes(box({ depth: 12, height: 90 }))).toBeGreaterThan(0); // an end no thicker than the board
    expect(codes(box({ height: 6 }))).toBeGreaterThan(0); // no room for the pattern up the wall
    expect(codes(box())).toBe(0);
  });

  it("cuts the bend lines in a colour of their own", () => {
    const svg = partsToSvg(solve(box()).parts, { kerf: 0.15, colors: { bendCuts: "#abcdef" } });
    expect(svg).toContain('stroke="#abcdef"');
  });

  it("takes an opening on a straight wall, cut into the strip there, and none on a bend", () => {
    const wall = (panel: string, id: string): Opening => {
      const r = openingSafeRect(box(), panel as WallRef);
      return {
        id, panel: panel as WallRef, shape: "slot", width: 40, height: 20, radius: 10, pair: false,
        center: r ? [(r.x0 + r.x1) / 2, (r.y0 + r.y1) / 2] : [0, 40],
      };
    };
    for (const id of ["front", "back"]) {
      const s = solve(box({ openings: [wall(id, "o")] }));
      expect(s.warnings, id).toEqual([]);
      const band = part(s, "band");
      expect(band.panel.cutouts?.length, id).toBe(1);
      expect(band.regions[0].holes.length, id).toBe(1);
      // The hole is where that wall stands: on the strip's straight stretch for it.
      const face = band.panel.faces!.find((f) => f.panel.id === id)!;
      const hb = loopBounds(band.regions[0].holes[0]);
      const [a, b] = face.panel.uRange.map((u) => faceUvToPart(face, [u, 0])[0]).sort((x, y) => x - y);
      expect(hb.x0, id).toBeGreaterThan(a);
      expect(hb.x1, id).toBeLessThan(b);
    }
    // The bends have no face to place anything on: it would come out crooked.
    expect(openingSafeRect(box(), "band")).toBeNull();
    const bent = solve(box({ openings: [wall("band", "o-bend")] }));
    expect(part(bent, "band").panel.cutouts).toBeUndefined();
  });

  it("keeps an opening on the back clear of the seam", () => {
    const p = box();
    const back = withFaces(solve(p).parts).find((q) => q.panel.id === "back")!.panel;
    const r = openingSafeRect(p, "back")!;
    // The seam is at the back's left end along the strip, u = uRange[0]; in
    // face coordinates seen from behind that is the right-hand edge.
    const seamFace = uvToFace(back, [back.uRange[0], 0])[0];
    const edge = Math.abs(seamFace - r.x0) < Math.abs(seamFace - r.x1) ? r.x0 : r.x1;
    expect(Math.abs(seamFace - edge)).toBeGreaterThanOrEqual(seamDepth(p.thickness.wall) + 3 - 1e-9);
  });

  it("carries artwork on a straight wall onto the strip where that wall is", () => {
    const s = solve(box());
    const band = part(s, "band").panel;
    const front = band.faces!.find((f) => f.panel.id === "front")!;
    const at: Vec2 = uvToFace(front.panel, [front.panel.uRange[0] + 10, 30]);
    const [m] = partMarks(band, { front: [{ fill: [], lines: [[at, at]] }] });
    // Back on the strip's own (u, v): the front's left end is 10 mm from it.
    const [u, v] = faceToUv(band, m.lines[0][0]);
    expect(u).toBeCloseTo(front.shift - (front.panel.uRange[0] + 10), 6);
    expect(v).toBeCloseTo(30, 6);
  });
});
