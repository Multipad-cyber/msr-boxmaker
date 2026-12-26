import { describe, expect, it } from "vitest";
import {
  type BoxParams, type Divider, DEFAULT_BOX, BOX_STYLES, boxDesign, boxPanelGroups, buildBox, dividerTopZ,
  isGrooveSlide, isRailSlide, isSlidingLid, outerSize, slideFits, slideGroove, slideMaxTravel, slideRails,
  slideRailsFit, thicknessKey, groovePegs,
} from "./box.js";
import { type Panel, type Part, type SolvedAssembly, localToWorld, worldToLocal } from "./assembly.js";
import { offsetRegions, pointInRegion, regionArea } from "./geometry.js";

const box = (over: Partial<BoxParams> = {}): BoxParams => ({
  ...DEFAULT_BOX, lid: "slide", slideStyle: "groove", width: 220, depth: 90, height: 55, minFingers: 2, ...over,
});

const solve = (p: BoxParams): SolvedAssembly =>
  buildBox(p, { fingerWidth: p.fingerWidth, minFingers: p.minFingers, fingerOverhang: p.fingerOverhang, kerf: 0.15 });

const panel = (p: BoxParams, id: string): Panel => {
  const found = boxDesign(p).panels.find((q) => q.id === id);
  if (!found) throw new Error(`no panel ${id}`);
  return found;
};

const part = (s: SolvedAssembly, id: string) => {
  const found = s.parts.find((q) => q.panel.id === id);
  if (!found) throw new Error(`no part ${id}`);
  return found;
};

/** What a panel claims for itself before any neighbour takes anything: its own
 * rectangle less whatever it gives up to a hole or a pull cut. */
const ownArea = (p: Panel): number => {
  const plain = (p.uRange[1] - p.uRange[0]) * (p.vRange[1] - p.vRange[0]);
  const given = (p.cutouts ?? []).reduce((sum, l) => sum + regionArea({ outer: l, holes: [] }), 0);
  return plain - given;
};

const area = (s: SolvedAssembly, id: string) =>
  part(s, id).regions.reduce((sum, r) => sum + regionArea(r), 0);

const div = (id: string, axis: Divider["axis"], position: number): Divider => ({ id, axis, position, thickness: 4 });

describe("a lid that slides", () => {
  it("stacks the groove out of boards instead of cutting a channel in a wall", () => {
    const p = box();
    const g = slideGroove(p);
    const t = p.thickness;
    expect(g.floor).toBeCloseTo(t.bottom + g.liner, 6);
    expect(g.lidTop - g.floor).toBeCloseTo(g.lid, 6);
    expect(g.ceiling - g.lidTop).toBeCloseTo(p.groovePlay, 6);
    expect(outerSize(p).height - g.ceiling).toBeCloseTo(p.railHeight, 6);
    // The lid rides on the liners, and the liners are as high as the front wall.
    expect(panel(p, "lid-slide").offset).toBeCloseTo(g.floor, 6);
    expect(panel(p, "liner-left").vRange).toEqual([t.bottom, g.floor]);
    expect(panel(p, "front").vRange[1]).toBeCloseTo(g.floor, 6);
    expect(panel(p, "back").vRange[1]).toBeCloseTo(outerSize(p).height, 6);
    // Rails overhang the lid right up to the walls' top, so it lifts out nowhere.
    expect(panel(p, "rail-left").vRange[0]).toBeCloseTo(g.ceiling, 6);
    expect(panel(p, "rail-left").vRange[1]).toBeCloseTo(outerSize(p).height, 6);
  });

  it("rests the lid on the liners, out to the walls, and stops it at the back wall", () => {
    const p = box();
    const { width: W, depth: D } = outerSize(p);
    const t = p.thickness;
    const lid = panel(p, "lid-slide");
    const strip = slideGroove(p).strip;
    // It reaches out to the walls' inner faces, less the play in the groove, so
    // the lid is never left standing on a tight spot in the plywood.
    expect(lid.uRange).toEqual([t.left + p.groovePlay, W - t.right - p.groovePlay]);
    expect(lid.vRange).toEqual([0, D - t.back - p.groovePlay]);
    // Its edges lie over the liners, nearly all their thickness: it cannot fall in.
    const left = panel(p, "liner-left"), right = panel(p, "liner-right");
    expect(left.offset + strip - lid.uRange[0]).toBeCloseTo(strip - p.groovePlay, 6);
    expect(lid.uRange[1] - right.offset).toBeCloseTo(strip - p.groovePlay, 6);
    expect(left.vRange[1]).toBeCloseTo(lid.offset, 6);
    // Nothing at the back: the back wall stops it.
    expect(boxDesign(p).panels.some((q) => q.id === "liner-back")).toBe(false);
    expect(left.uRange).toEqual([t.front, D - t.back]);
    // Its front edge is flush with the box's front face, so the whole lid comes
    // out in front, over the low wall, and travels its own length.
    expect(slideMaxTravel(p)).toBeCloseTo(lid.vRange[1] - lid.vRange[0], 6);
  });

  it("glues its groove boards without anything biting into anything", () => {
    const p = box();
    const s = solve(p);
    expect(s.warnings).toEqual([]);
    // The parts that only get glued keep the area they came with: no neighbour
    // took a finger out of them and none was left hollow.
    for (const id of ["lid-slide", "liner-left", "liner-right", "rail-left", "rail-right"]) {
      expect(area(s, id), id).toBeCloseTo(ownArea(panel(p, id)), 4);
      expect(part(s, id).regions.length, id).toBe(1);
    }
  });

  it("pulls with a slot through the lid, a bite out of its edge, or neither", () => {
    const withPull = (pull: BoxParams["pull"]) => {
      const p = box({ pull });
      const s = solve(p);
      return { lid: part(s, "lid-slide"), p };
    };
    const slot = withPull("slot");
    expect(slot.lid.regions.length).toBe(1);
    expect(slot.lid.regions[0].holes.length).toBe(1);
    const notch = withPull("notch");
    expect(notch.lid.regions[0].holes.length).toBe(0); // cut out of the edge, so no hole
    const none = withPull("none");
    expect(none.lid.regions[0].holes.length).toBe(0);
    expect(area(solve(none.p), "lid-slide")).toBeCloseTo(ownArea(panel(none.p, "lid-slide")), 4);
    expect(area(solve(slot.p), "lid-slide")).toBeLessThan(area(solve(none.p), "lid-slide"));
    expect(area(solve(notch.p), "lid-slide")).toBeLessThan(area(solve(none.p), "lid-slide"));
    for (const { p } of [slot, notch, none]) expect(solve(p).warnings).toEqual([]);
  });

  it("keeps its dividers under the lid and out of the groove", () => {
    const p = box({ dividers: [div("d1", "x", 70), div("d2", "y", 40)] });
    const g = slideGroove(p);
    expect(dividerTopZ(p)).toBeLessThanOrEqual(g.floor + 1e-9);
    expect(maxDividerStaysLow(p)).toBe(true);
    // One running front to back meets nothing of the groove and runs wall to
    // wall; one side to side stops at the liners at the sides, so it does not
    // end up behind a board the lid slides along.
    expect(panel(p, "d1").uRange).toEqual([0, outerSize(p).depth]);
    expect(panel(p, "d2").uRange).toEqual([p.thickness.left + g.strip, outerSize(p).width - p.thickness.right - g.strip]);
    expect(solve(p).warnings).toEqual([]);
  });

  it("says so when the box is too shallow for a groove", () => {
    const p = box({ height: 24, railHeight: 12, thickness: { ...DEFAULT_BOX.thickness, bottom: 6, "lid-top": 4 } });
    expect(slideFits(p)).toBe(false);
    expect(solve(p).warnings.map((w) => w.code)).toContain("grooveNoRoom");
    expect(slideFits(box())).toBe(true);
  });

  it("belongs to the square box, and no other shape pretends to have one", () => {
    for (const shape of ["polygon", "stadium"] as const) {
      const p = box({ shape, sides: 6, width: 140 });
      expect(isSlidingLid(p)).toBe(false);
      expect(boxPanelGroups(p).trim).toEqual([]);
      expect(boxPanelGroups(p).lid).toEqual(shape === "polygon" ? [] : expect.any(Array));
      expect(solve(p).warnings.map((w) => w.code)).not.toContain("grooveNoRoom");
    }
    expect(BOX_STYLES.find((s) => s.id === "slide")?.shapes).toEqual(["rectangle"]);
  });

  it("groups the groove boards apart from the box and the lid", () => {
    const g = boxPanelGroups(box());
    expect(g.lid).toEqual(["lid-slide"]);
    expect(g.trim).toEqual(["liner-left", "liner-right", "rail-left", "rail-right"]);
    expect(boxPanelGroups(box({ groovePegs: true })).trim).toEqual([
      "liner-left", "liner-right", "rail-left", "rail-right", ...Array.from({ length: 8 }, (_, i) => `groove-peg-${i + 1}`),
    ]);
    expect(boxPanelGroups(box({ lid: "none" })).trim).toEqual([]);
  });
});

describe("pegs through a groove's boards", () => {
  it("puts two through every liner and rail and on through the wall, holes to match", () => {
    const p = box({ groovePegs: true, dividers: [div("d1", "x", 70), div("d2", "y", 40)] });
    const s = solve(p);
    expect(s.warnings).toEqual([]);
    const pegs = groovePegs(p);
    expect(pegs).toHaveLength(8);
    const t = p.thickness, W = outerSize(p).width;
    for (const q of pegs) {
      const peg = part(s, q.id);
      // A square bar from the wall's outside face through the strip, left whole.
      expect(peg.panel.thickness).toBe(t.wall);
      expect(thicknessKey(q.id)).toBe("wall");
      expect(peg.panel.uRange).toEqual(q.side === "left" ? [0, t.left + t.wall] : [W - t.right - t.wall, W]);
      expect(peg.regions).toHaveLength(1);
      expect(area(s, q.id)).toBeCloseTo(ownArea(peg.panel), 6);
    }
    // Each strip and each side wall has a square hole for each of its pegs,
    // and gives up nothing else.
    for (const id of ["liner-left", "liner-right", "rail-left", "rail-right"]) {
      expect(part(s, id).regions[0].holes, id).toHaveLength(2);
      expect(area(s, id), id).toBeCloseTo(ownArea(panel(p, id)), 4);
    }
    for (const id of ["left", "right"]) {
      expect(part(s, id).regions[0].holes, id).toHaveLength(4);
      expect(area(s, id), id).toBeCloseTo(area(solve({ ...p, groovePegs: false }), id) - 4 * t.wall * t.wall, 3);
    }
  });

  it("leaves out a strip too low to hold a peg", () => {
    // A rail 6 mm tall has no 2 mm of board above and below a 4 mm peg.
    const p = box({ groovePegs: true, railHeight: 6 });
    expect(groovePegs(p).map((q) => q.strip)).toEqual(["liner-left", "liner-left", "liner-right", "liner-right"]);
    expect(solve(p).warnings).toEqual([]);
    expect(groovePegs(box())).toEqual([]);
    expect(groovePegs(box({ groovePegs: true, slideStyle: "rails" }))).toEqual([]);
  });
});

/** No divider of this box reaches above the lid's underside. */
function maxDividerStaysLow(p: BoxParams): boolean {
  return boxDesign(p).panels.filter((q) => q.group === "divider").every((q) => q.vRange[1] <= slideGroove(p).floor + 1e-9);
}

/** Whether a world point lies in a part's material, a hair inside its faces. */
function inside(q: Part, w: [number, number, number], hair = 0.05): boolean {
  const [u, v, n] = worldToLocal(q.panel, w);
  if (n < q.panel.offset + hair || n > q.panel.offset + q.panel.thickness - hair) return false;
  return q.regions.some((r) => pointInRegion([u, v], r));
}

/** Points through a part: a grid through its material, and a line a hair inside its outline. */
function samples(q: Part, step: number): [number, number, number][] {
  const out: [number, number, number][] = [];
  const pts = q.regions.flatMap((r) => r.outer);
  const [u0, u1] = [Math.min(...pts.map((p) => p[0])), Math.max(...pts.map((p) => p[0]))];
  const [v0, v1] = [Math.min(...pts.map((p) => p[1])), Math.max(...pts.map((p) => p[1]))];
  for (let u = u0 + step / 2; u < u1; u += step)
    for (let v = v0 + step / 2; v < v1; v += step)
      if (q.regions.some((r) => pointInRegion([u, v], r)))
        for (const f of [0.2, 0.5, 0.8]) out.push(localToWorld(q.panel, u, v, q.panel.offset + f * q.panel.thickness));
  for (const r of offsetRegions(q.regions, -0.05))
    for (const loop of [r.outer, ...r.holes])
      for (let i = 0; i < loop.length; i++) {
        const [a, b] = [loop[i], loop[(i + 1) % loop.length]];
        const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 0.5));
        for (let k = 0; k < n; k++)
          for (const f of [0.05, 0.5, 0.95])
            out.push(localToWorld(q.panel, a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n, q.panel.offset + f * q.panel.thickness));
      }
  return out;
}

describe("a lid running between two rails jointed into the walls", () => {
  const railed = (over: Partial<BoxParams> = {}): BoxParams => box({ slideStyle: "rails", ...over });

  it("is the sliding lid's default", () => {
    expect(isRailSlide({ ...DEFAULT_BOX, lid: "slide" })).toBe(true);
    expect(isRailSlide(box())).toBe(false);
  });

  it("stacks the upper rail as the box's top, the lid under it, the lower rail under that", () => {
    const p = railed();
    const r = slideRails(p);
    const { height: H } = outerSize(p);
    expect(panel(p, "rail-upper").offset + r.rail).toBeCloseTo(H, 6);
    expect(panel(p, "lid-slide").offset + r.lid + r.play).toBeCloseTo(H - r.rail, 6);
    expect(panel(p, "rail-lower").offset + r.rail).toBeCloseTo(r.lidBottom, 6);
    // The front wall stops where the lid lies, so the lid slides out over it;
    // the other walls stand to the top and are fingered into the upper rail.
    expect(panel(p, "front").vRange[1]).toBeCloseTo(r.lidBottom, 6);
    for (const id of ["back", "left", "right"]) expect(panel(p, id).vRange[1], id).toBeCloseTo(H, 6);
  });

  it("holds the lid's edges between the rails, which reach past the walls and are open at the front", () => {
    const p = railed();
    const r = slideRails(p);
    const t = p.thickness;
    const { width: W, depth: D } = outerSize(p);
    const s = solve(p);
    const [upper, lower, lid] = [part(s, "rail-upper"), part(s, "rail-lower"), part(s, "lid-slide")];
    const zU = panel(p, "rail-upper").offset + r.rail / 2, zL = r.lidBottom - r.rail / 2, zLid = r.lidBottom + r.lid / 2;
    for (const [x, y] of [[t.left + r.reach / 2, D / 2], [W - t.right - r.reach / 2, D / 2], [W / 2, D - t.back - r.reach / 2]]) {
      expect(inside(upper, [x, y, zU]), `upper at ${x},${y}`).toBe(true);
      expect(inside(lower, [x, y, zL]), `lower at ${x},${y}`).toBe(true);
      expect(inside(lid, [x, y, zLid]), `lid at ${x},${y}`).toBe(true);
    }
    // Open in the middle and at the front.
    expect(inside(upper, [W / 2, D / 2, zU])).toBe(false);
    expect(inside(upper, [W / 2, 1, zU])).toBe(false);
    expect(inside(upper, [t.left + r.reach + 1, D / 2, zU])).toBe(false);
    expect(inside(lower, [W / 2, t.front + 1, zL])).toBe(false);
  });

  it("joints both rails into the side and back walls, the lower one through slots, with nothing to warn about", () => {
    const p = railed({ minFingers: 0 });
    const s = solve(p);
    expect(s.warnings).toEqual([]);
    for (const q of s.parts) expect(q.regions, q.panel.id).toHaveLength(1);
    const pairs = s.joints.map((j) => [j.a, j.b].sort().join(" "));
    for (const w of ["back", "left", "right"])
      for (const rail of ["rail-upper", "rail-lower"]) expect(pairs).toContain([w, rail].sort().join(" "));
    expect(pairs.filter((x) => x.includes("lid-slide"))).toEqual([]);
    expect(pairs.filter((x) => x.includes("front") && x.includes("rail"))).toEqual([]);
    // The lower rail's tabs pass through the walls: the walls are holed, not notched.
    for (const w of ["back", "left", "right"]) expect(part(s, w).regions[0].holes.length, w).toBeGreaterThan(0);
  });

  it("lets the lid slide all the way out without touching anything", () => {
    const p = railed();
    const s = solve(p);
    const lid = part(s, "lid-slide");
    const rest = s.parts.filter((q) => q.panel.id !== "lid-slide");
    const pts = samples(lid, 1.5);
    const travel = slideMaxTravel(p);
    expect(travel).toBeCloseTo(outerSize(p).depth - p.thickness.back - slideRails(p).play, 6);
    for (const f of [0, 0.25, 0.5, 0.75, 1]) {
      for (const w of pts) {
        const at: [number, number, number] = [w[0], w[1] - f * travel, w[2]];
        for (const q of rest) expect(inside(q, at), `lid in ${q.panel.id} at ${f}`).toBe(false);
      }
    }
  }, 120_000);

  it("pulls by a tab standing out of the lid's front edge, if asked", () => {
    const p = railed({ pull: "tab" });
    const s = solve(p);
    const lid = part(s, "lid-slide");
    const r = slideRails(p);
    const { width: W } = outerSize(p);
    const z = r.lidBottom + r.lid / 2;
    expect(inside(lid, [W / 2, -2 * r.lid + 1, z])).toBe(true);
    expect(inside(lid, [W / 2, -2 * r.lid - 0.5, z])).toBe(false);
    expect(inside(lid, [p.thickness.left + 5, -1, z])).toBe(false);
    expect(lid.regions[0].holes).toEqual([]);
  });

  it("keeps its dividers under the lower rail", () => {
    const p = railed({ dividers: [div("d1", "x", 100), div("d2", "y", 40)] });
    expect(dividerTopZ(p)).toBeCloseTo(slideRails(p).lowerBottom, 6);
    expect(solve(p).warnings).toEqual([]);
  });

  it("says so when the box is too low for the rails", () => {
    expect(slideRailsFit(railed())).toBe(true);
    const low = railed({ height: 20 });
    expect(slideRailsFit(low)).toBe(false);
    expect(solve(low).warnings.map((w) => w.code)).toContain("railsNoRoom");
  });

  it("cuts both rails from the walls' board and groups them with the other trim", () => {
    const p = railed();
    expect(boxPanelGroups(p).trim).toEqual(["rail-upper", "rail-lower"]);
    expect(thicknessKey("rail-upper")).toBe("wall");
    expect(thicknessKey("rail-lower")).toBe("wall");
    expect(isGrooveSlide(p)).toBe(false);
    expect(isSlidingLid(p)).toBe(true);
  });
});
