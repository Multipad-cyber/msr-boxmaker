import { describe, expect, it } from "vitest";
import { dividerPieces, movePiece, presetDividers } from "./compartments.js";
import {
  type BoxParams, type BoxPanelId, type Design, type Divider, type LidStyle, type Opening, type Panel, type Region, type SolvedAssembly,
  type Vec2, type WallRef, DEFAULT_BOX,
  boxDesign, boxPanelGroups, circleLoop, clampDividerHeight, clampOpening, distributeDividers, dividerGaps,
  dividerTopZ, intersectLoops, intersectPrisms, layoutParts, loopBounds, maxDividerHeight, MIN_DIVIDER_HEIGHT, MIN_OPENING_SIZE,
  maxOpeningWidth, maxOpeningWidthFor, openingOutline, openingSafeRect, openingSize,
  offsetRegions, oppositeWall, orientLoop, outerAcrossFlats, outerApothem, outerSize, panelAxes, panelFrame, partsToSvg,
  pointInRegion, polygonBoardLength, polygonBounds, regionArea,
  MAX_SIDES, MIN_SIDES, maxSidesFor, rectLoop, slabOf, solveAssembly, subtractLoops, subtractFromRegions, subtractRegions, unionLoops, voidsOf, fingerCount, MIN_FINGER_LENGTH,
  cornerRelief, innerAcrossFlats, innerCorners, reliefRadius, uvToFace, wallFaceRect, wallHalfLength,
  boxDividers, clampDividerPosition, dividerLine, dividerMiddle, hasDividers, placeDivider,
} from "./index.js";

/** Which parts of a solved design came apart into more than one piece. */
const pieces = (s: SolvedAssembly) => s.parts.filter((q) => q.regions.length > 1).map((q) => q.panel.id);

const solveBox = (p: BoxParams) =>
  solveAssembly(boxDesign(p), { fingerWidth: p.fingerWidth, minFingers: p.minFingers, fingerOverhang: p.fingerOverhang });

const areaOf = (regions: Region[]) => regions.reduce((s, r) => s + regionArea(r), 0);

/** All loops of some regions, outer and holes, as Clipper wants them. */
const loopsOf = (regions: Region[]): Vec2[][] => regions.flatMap((r) => [r.outer, ...r.holes]);

/**
 * Exact fit check. Panels and joint cells are all prisms, so at any height the
 * whole design is a flat picture: a panel is its own outline, the cells it owns
 * are added to it and the cells another panel owns are cut away. Two checks,
 * for every band between two heights where anything changes:
 * - no two parts share material (no collisions),
 * - together the parts cover exactly the panels plus the fingers made long on
 *   purpose (no gaps, nothing cut twice).
 */
function expectExactFit(design: Design, solved: SolvedAssembly) {
  const slabs = design.panels.map(slabOf);
  const heights = new Set<number>();
  // A cut-out that starts or stops partway up a band would otherwise be judged
  // over the whole band, so its heights are band edges too.
  for (const p of [...slabs, ...solved.cells.map((c) => c.prism), ...design.panels.flatMap(voidsOf)]) {
    heights.add(p.z[0]);
    heights.add(p.z[1]);
  }
  const zs = [...heights].sort((a, b) => a - b);

  for (let i = 0; i + 1 < zs.length; i++) {
    const [z0, z1] = [zs[i], zs[i + 1]];
    if (z1 - z0 < 1e-9) continue;
    const at = (p: { z: [number, number] }) => p.z[0] <= z0 + 1e-9 && p.z[1] >= z1 - 1e-9;
    const here = solved.cells.filter((c) => at(c.prism));
    const voidRegions = (idx: number) =>
      voidsOf(design.panels[idx]).filter(at).map((sl): Region => ({ outer: sl.poly, holes: [] }));
    const where = `at height ${(z0 + z1) / 2}`;

    // The solid one panel holds on its own at this height: its own shape plus
    // the material its joints give it, less what its own cut-outs take away -
    // holes, and the corners a lift-off lid needs room for.
    const owned = solved.parts.map((part, idx) => subtractRegions(
      unionLoops([
        ...(at(slabs[idx]) ? [slabs[idx].poly] : []),
        ...here.filter((c) => c.owner === part.panel.id).map((c) => c.prism.poly),
      ].map((l) => orientLoop(l, true))),
      voidRegions(idx),
    ));
    // Where two panels claim the same spot, the one whose joint cell reaches in
    // owns it: the other one's shape has a slot there, even though the slot is
    // not modelled in its outline. A neighbour's finger standing in one of my
    // own cut-outs is a hollow joint, so what the neighbour gives up there is
    // not taken from me either.
    const material = owned.map((mine, idx) => subtractRegions(
      mine,
      solved.parts.flatMap((other, j) => {
        if (j === idx) return [];
        const cells = here.filter((c) => c.owner === other.panel.id).map((c) => orientLoop(c.prism.poly, true));
        return cells.length ? subtractRegions(unionLoops(cells), voidRegions(j)) : [];
      }),
    ));

    for (let a = 0; a < material.length; a++)
      for (let b = a + 1; b < material.length; b++) {
        const both = intersectLoops(loopsOf(material[a]), loopsOf(material[b]));
        expect(areaOf(both), `${where}: ${solved.parts[a].panel.name} and ${solved.parts[b].panel.name} overlap`).toBeLessThan(1e-3);
      }

    const covered = areaOf(unionLoops(material.flatMap(loopsOf)));
    // The same solid again, this time without giving anyone priority: what the
    // design occupies, whether or not two panels agree on who holds it.
    const wanted = areaOf(unionLoops(owned.flatMap((regions) => regions.flatMap((r) => [r.outer, ...r.holes]))));
    // Rectangles are on the grid, so their coverage is exact to the micro.
    // Rotated walls are not: walls meet at angles whose sines and tangents are
    // irrational, several panels cut the same corner, and the boolean algebra
    // leaves slivers of a square millimetre behind. Collisions stay checked to
    // the micro above; this is the sanity bound on the total.
    const slop = design.panels.some((panel) => panel.yaw) ? Math.max(1e-3, wanted * 1e-3) : 1e-9 * wanted;
    expect(Math.abs(covered - wanted), `${where}: material covers`).toBeLessThan(Math.max(1e-3, Math.max(slop, wanted * 1e-9)));
  }
}

const div = (id: string, axis: "x" | "y", position: number, extra: Partial<Divider> = {}): Divider => ({
  id, axis, position, thickness: 3, ...extra,
});

const cases: [string, BoxParams][] = [
  ["open box, mixed thickness", DEFAULT_BOX],
  ["closed box, all different", {
    ...DEFAULT_BOX, lid: "fixed",
    thickness: { ...DEFAULT_BOX.thickness, bottom: 6, top: 3, front: 4, back: 5, left: 3, right: 4.5 },
  }],
  ["small box, big fingers", { ...DEFAULT_BOX, width: 40, depth: 30, height: 25, fingerWidth: 20, minFingers: 1 }],
  ["inner dimensions, closed", { ...DEFAULT_BOX, dimensions: "inner", lid: "fixed", width: 123.4, depth: 77.7, height: 51 }],
  ["lift-off lid", { ...DEFAULT_BOX, lid: "liftoff", minFingers: 1, thickness: { ...DEFAULT_BOX.thickness, "lid-top": 3, "lid-left": 5 } }],
  ["dividers crossing, open", { ...DEFAULT_BOX, dividers: [div("d1", "x", 60), div("d2", "x", 130), div("d3", "y", 50, { thickness: 4 })] }],
  ["compartments: one big, two small", { ...DEFAULT_BOX, dividers: presetDividers(DEFAULT_BOX, "oneTwo", 3) }],
  ["compartments: three over two, closed", { ...DEFAULT_BOX, lid: "fixed", dividers: presetDividers(DEFAULT_BOX, "threeOverTwo", 4) }],
  ["compartments: a tray and three, low", { ...DEFAULT_BOX, dividerHeight: 40, dividers: presetDividers(DEFAULT_BOX, "trayThree", 3) }],
  ["compartments: a piece moved off its line", { ...DEFAULT_BOX, dividers: (() => {
    const p = { ...DEFAULT_BOX, dividers: presetDividers(DEFAULT_BOX, "grid3x3", 3) };
    const piece = dividerPieces(p).find((q) => q.axis === "x" && q.from > 0 && q.to < outerSize(p).depth - 20)!;
    return movePiece(p, piece.key, piece.position + 12).dividers;
  })() }],
  ["dividers in closed box, full height", {
    ...DEFAULT_BOX, lid: "fixed",
    dividers: [div("d1", "x", 90), div("d2", "y", 40), div("d3", "y", 90)],
  }],
  ["dividers in closed box, shared partial height", {
    ...DEFAULT_BOX, lid: "fixed", dividerHeight: 40,
    dividers: [div("d1", "x", 90), div("d2", "y", 40), div("d3", "y", 90)],
  }],
  ["dividers taller than the box are cut to the walls", {
    ...DEFAULT_BOX, lid: "fixed", dividerHeight: 999,
    dividers: [div("d1", "x", 90), div("d2", "y", 40)],
  }],
  ["lid slipping inside the walls", { ...DEFAULT_BOX, lid: "liftoff", lidFit: "inside", minFingers: 1, thickness: { ...DEFAULT_BOX.thickness, "lid-top": 3, "lid-left": 5 } }],
  ["dividers with a lid slipping inside", { ...DEFAULT_BOX, lid: "liftoff", lidFit: "inside", minFingers: 1, dividers: [div("d1", "x", 96), div("d2", "y", 66)] }],
  ["dividers with lift-off lid", { ...DEFAULT_BOX, lid: "liftoff", minFingers: 1, dividers: [div("d1", "x", 96), div("d2", "y", 66)] }],
  ["hinged lid on rings", { ...DEFAULT_BOX, lid: "chest", hingeStyle: "ring", minFingers: 1 }],
  ["hinged lid on rings, with a divider", { ...DEFAULT_BOX, lid: "chest", hingeStyle: "ring", minFingers: 1, dividers: [div("d1", "x", 96)] }],
  ["door lid", { ...DEFAULT_BOX, lid: "chest", hingeStyle: "door", minFingers: 1 }],
  ["sliding lid between rails", { ...DEFAULT_BOX, lid: "slide", slideStyle: "rails", minFingers: 1 }],
  ["sliding lid between rails, with dividers", { ...DEFAULT_BOX, lid: "slide", slideStyle: "rails", minFingers: 1, dividers: [div("d1", "x", 96), div("d2", "y", 66)] }],
  ["sliding lid between rails, with a tab", { ...DEFAULT_BOX, lid: "slide", slideStyle: "rails", pull: "tab", minFingers: 1 }],
  ["door lid in two leaves", { ...DEFAULT_BOX, lid: "chest", hingeStyle: "door", twoLeaves: true, minFingers: 1 }],
  ["lid on rings in two leaves, latched", { ...DEFAULT_BOX, lid: "chest", hingeStyle: "ring", twoLeaves: true, ringLatch: true, hingeSide: "left", minFingers: 1 }],
  ["door lid hinged at the back", { ...DEFAULT_BOX, lid: "chest", hingeStyle: "door", hingeSide: "back", minFingers: 1 }],
  ["hinged lid on rings at the left", { ...DEFAULT_BOX, lid: "chest", hingeStyle: "ring", hingeSide: "left", minFingers: 1 }],
  ["door lid hinged at the front", { ...DEFAULT_BOX, lid: "chest", hingeStyle: "door", hingeSide: "front", minFingers: 1, dividers: [div("d1", "x", 96)] }],
  ["door lid, with dividers", { ...DEFAULT_BOX, lid: "chest", hingeStyle: "door", minFingers: 1, dividers: [div("d1", "x", 96), div("d2", "y", 66)] }],
  ...polygonDividerCases(),
  ["raised bottom, open", { ...DEFAULT_BOX, bottomRaise: 15, minFingers: 1 }],
  ["raised bottom, closed, mixed thickness", {
    ...DEFAULT_BOX, lid: "fixed", bottomRaise: 20,
    thickness: { ...DEFAULT_BOX.thickness, bottom: 6, top: 3, front: 4, back: 5, left: 3, right: 4.5 },
  }],
  ["raised bottom, with dividers", { ...DEFAULT_BOX, bottomRaise: 15, minFingers: 1, dividers: [div("d1", "x", 96), div("d2", "y", 66)] }],
  ["raised bottom, lid slipping inside", { ...DEFAULT_BOX, lid: "liftoff", lidFit: "inside", bottomRaise: 15, minFingers: 1 }],
  ["raised bottom, door lid", { ...DEFAULT_BOX, lid: "chest", hingeStyle: "door", bottomRaise: 15, minFingers: 1 }],
  ["raised bottom, sliding lid in a groove", { ...DEFAULT_BOX, lid: "slide", slideStyle: "groove", bottomRaise: 15, minFingers: 1 }],
  ["raised bottom, hexagon", { ...DEFAULT_BOX, shape: "polygon", sides: 6, bottomRaise: 15, minFingers: 1 }],
  ["stacking, open rectangle", { ...DEFAULT_BOX, stackAbove: true, stackBelow: true, minFingers: 1 }],
  ["stacking, open hexagon with dividers", { ...polygonDividerCases()[3][1], stackAbove: true, stackBelow: true }],
  ["stacking, closed box with a recess only", { ...DEFAULT_BOX, lid: "fixed", stackBelow: true, minFingers: 1 }],
  ["raised bottom, pentagon, closed", { ...DEFAULT_BOX, shape: "polygon", sides: 5, lid: "fixed", bottomRaise: 15, minFingers: 1 }],
];

/**
 * Dividers in even polygons, given as fractions along their wall's inner face
 * (0.5 runs through the middle): three crossing at one spot in a hexagon, four
 * in an octagon, crossings off the middle, parallel ones, a closed box.
 */
function polygonDividerCases(): [string, BoxParams][] {
  const poly = (sides: number, ds: [number, number][], extra: Partial<BoxParams> = {}): BoxParams => {
    const p: BoxParams = { ...DEFAULT_BOX, shape: "polygon", sides, minFingers: 1, ...extra };
    const face = 2 * (outerApothem(p) - p.thickness.wall) * Math.tan(Math.PI / sides);
    return { ...p, dividers: ds.map(([pair, f], k) => div(`d${k + 1}`, "x", f * face, { pair })) };
  };
  return [
    ["square box, two dividers crossing", poly(4, [[0, 0.5], [1, 0.3]])],
    ["hexagon, one divider", poly(6, [[0, 0.5]])],
    ["hexagon, two dividers crossing", poly(6, [[0, 0.5], [1, 0.5]])],
    ["hexagon, three through the middle", poly(6, [[0, 0.5], [1, 0.5], [2, 0.5]])],
    ["hexagon, three crossing off the middle", poly(6, [[0, 0.3], [1, 0.6], [2, 0.45]])],
    ["hexagon, two parallel and one across", poly(6, [[0, 0.3], [0, 0.7], [1, 0.5]])],
    ["hexagon, closed, three through the middle", poly(6, [[0, 0.5], [1, 0.5], [2, 0.5]], { lid: "fixed" })],
    ["octagon, four through the middle", poly(8, [[0, 0.5], [1, 0.5], [2, 0.5], [3, 0.5]])],
    ["octagon, three through the middle, listed out of turn", poly(8, [[2, 0.5], [0, 0.5], [3, 0.5]])],
  ];
}

describe("box designs fit exactly", () => {
  for (const [name, p] of cases) {
    it(`${name}: no gaps, no collisions`, () => {
      const design = boxDesign(p);
      expectExactFit(design, solveAssembly(design, { fingerWidth: p.fingerWidth, minFingers: p.minFingers }));
    });

    it(`${name}: every part is one connected piece, no warnings`, () => {
      const solved = solveBox(p);
      expect(solved.warnings).toEqual([]);
      for (const part of solved.parts) expect(part.regions, part.panel.name).toHaveLength(1);
    });
  }
});

describe("box details", () => {
  it("inner dimensions convert to outer by adding wall thicknesses", () => {
    const p: BoxParams = { ...DEFAULT_BOX, dimensions: "inner", lid: "fixed" };
    const o = outerSize(p);
    expect(o.width).toBe(p.width + p.thickness.left + p.thickness.right);
    expect(o.height).toBe(p.height + p.thickness.bottom + p.thickness.top);
  });

  it("lift-off lid is not joined to the body", () => {
    const solved = solveBox({ ...DEFAULT_BOX, lid: "liftoff" });
    const group = (id: string) => solved.parts.find((p) => p.panel.id === id)!.panel.group;
    for (const j of solved.joints) expect(group(j.a)).toBe(group(j.b));
    expect(solved.parts.filter((p) => p.panel.group === "lid")).toHaveLength(5);
  });

  it("crossing dividers use a halving joint; dividers make slots in the bottom", () => {
    const solved = solveBox({ ...DEFAULT_BOX, dividers: [div("d1", "x", 60), div("d2", "y", 50)] });
    expect(solved.joints.find((j) => [j.a, j.b].sort().join() === "d1,d2")?.type).toBe("halving");
    const bottom = solved.parts.find((p) => p.panel.id === "bottom")!;
    expect(bottom.regions[0].holes.length).toBeGreaterThan(2);
  });

  it("one shared divider height shortens every divider", () => {
    const p: BoxParams = {
      ...DEFAULT_BOX, lid: "fixed", dividerHeight: 30,
      dividers: [div("d1", "x", 60), div("d2", "y", 50)],
    };
    expect(dividerTopZ(p)).toBe(p.thickness.bottom + 30);
    const solved = solveBox(p);
    // Stops below the top panel, so the top stays whole; the bottom still has slots.
    expect(solved.parts.find((x) => x.panel.id === "top")!.regions[0].holes).toHaveLength(0);
    expect(solved.parts.find((x) => x.panel.id === "bottom")!.regions[0].holes.length).toBeGreaterThan(0);
    expect(clampDividerHeight(p, 1)).toBe(MIN_DIVIDER_HEIGHT);
    expect(clampDividerHeight(p, 9999)).toBe(maxDividerHeight(p));
    expect(clampDividerHeight(p, null)).toBeNull();
    // Full height reaches the outer top of the walls and slots through the top.
    expect(dividerTopZ({ ...p, dividerHeight: null })).toBe(outerSize(p).height);
  });

  it("divider gaps and even distribution", () => {
    const p: BoxParams = { ...DEFAULT_BOX, dividers: [div("a", "x", 10), div("b", "x", 20)] };
    const even = { ...p, dividers: distributeDividers(p, p.dividers[0]) };
    const [g1, g2] = dividerGaps(even, even.dividers[0]);
    const [, g3] = dividerGaps(even, even.dividers[1]);
    expect(g1).toBeCloseTo(g2);
    expect(g2).toBeCloseTo(g3);
    expect(g1 * 3 + 6).toBeCloseTo(200 - 8); // inner width minus divider thicknesses
  });

  it("produces an SVG with one path per part", () => {
    const svg = partsToSvg(solveBox(DEFAULT_BOX).parts, { kerf: 0.1, labels: true, scaleBar: false });
    expect(svg.match(/<path /g)).toHaveLength(5);
  });
});

describe("openings", () => {
  const open = (panel: BoxPanelId, extra: Partial<Opening> = {}): Opening => ({
    id: `o-${panel}`, panel, shape: "slot", center: [0, 0], width: 100, height: 25, radius: 12.5, pair: false,
    ...extra,
  });
  const withOpenings = (...os: Opening[]): BoxParams => ({ ...DEFAULT_BOX, openings: os });
  const holesOf = (solved: SolvedAssembly, id: string) =>
    solved.parts.find((x) => x.panel.id === id)!.regions[0].holes;
  const centred = (p: BoxParams, id: BoxPanelId, extra: Partial<Opening> = {}): Opening => {
    const r = openingSafeRect(p, id)!;
    return open(id, { center: [(r.x0 + r.x1) / 2, (r.y0 + r.y1) / 2], ...extra });
  };

  it("cuts the outline where the opening sits", () => {
    const p = withOpenings(centred(DEFAULT_BOX, "front", { center: [70, 60] }));
    const solved = solveBox(p);
    expect(holesOf(solved, "front")).toHaveLength(1);
    expect(holesOf(solved, "back")).toHaveLength(0);
    const b = loopBounds(holesOf(solved, "front")[0]);
    expect((b.x0 + b.x1) / 2).toBeCloseTo(70); // face a of the front wall is world x
    expect((b.y0 + b.y1) / 2).toBeCloseTo(60);
    expect(b.x1 - b.x0).toBeCloseTo(100);
    expect(b.y1 - b.y0).toBeCloseTo(25);
  });

  it("cuts the paired wall on the same line through the box", () => {
    const p = withOpenings(centred(DEFAULT_BOX, "front", { center: [70, 60], pair: true }));
    const solved = solveBox(p);
    expect(oppositeWall(p, "front")).toBe("back");
    expect(holesOf(solved, "back")).toHaveLength(1);
    for (const id of ["front", "back"] as const) {
      const b = loopBounds(holesOf(solved, id)[0]);
      expect((b.x0 + b.x1) / 2, id).toBeCloseTo(70); // both walls' u is world x
      expect((b.y0 + b.y1) / 2, id).toBeCloseTo(60);
    }
  });

  it("gives every shape its own outline", () => {
    const at: Vec2 = [100, 45];
    const bounds = (o: Opening) => loopBounds(openingOutline(o)[0]);
    const oval = bounds(open("front", { shape: "oval", center: at, width: 60, height: 30 }));
    expect(oval.x1 - oval.x0).toBeCloseTo(60);
    expect(oval.y1 - oval.y0).toBeCloseTo(30);
    const round = bounds(open("front", { shape: "round", center: at, width: 40 }));
    expect(round.x1 - round.x0).toBeCloseTo(40);
    expect(round.y1 - round.y0).toBeCloseTo(40); // round ignores a stale height
    expect(openingSize(open("front", { shape: "round", width: 40, height: 99 }))).toEqual([40, 40]);
    const square = bounds(open("front", { shape: "square", center: at, width: 40, height: 25 }));
    expect(square.x1 - square.x0).toBeCloseTo(40);
    expect(square.y1 - square.y0).toBeCloseTo(25); // any rectangle
    // A slot keeps its corners, a square does not.
    expect(openingOutline(open("front", { shape: "slot", center: at, width: 40, height: 20, radius: 10 }))[0].length)
      .toBeGreaterThan(openingOutline(open("front", { shape: "square", center: at, width: 40, height: 20 }))[0].length);
  });

  it("narrows an opening that would eat a joint", () => {
    const p = withOpenings(open("front", { center: [outerSize(DEFAULT_BOX).width / 2, 45], width: 999 }));
    const b = loopBounds(holesOf(solveBox(p), "front")[0]);
    expect(b.x1 - b.x0).toBeCloseTo(maxOpeningWidth(p, "front"));
    expect(maxOpeningWidthFor(p, p.openings[0])).toBeCloseTo(maxOpeningWidth(p, "front"));
  });

  it("slides an opening back inside its wall instead of cutting the wall apart", () => {
    const p = withOpenings(open("front", { center: [4, 45] })); // hard against the left corner
    const solved = solveBox(p);
    expect(solved.warnings).toEqual([]);
    for (const part of solved.parts) expect(part.regions, part.panel.name).toHaveLength(1);
    const safe = openingSafeRect(p, "front")!;
    const b = loopBounds(holesOf(solved, "front")[0]);
    expect(b.x0).toBeGreaterThanOrEqual(safe.x0 - 1e-6);
    expect(b.y1).toBeLessThanOrEqual(safe.y1 + 1e-6);
  });

  it("drops an opening there is no room for", () => {
    // 20 mm wide with 4 mm walls leaves 6 mm between the joints: nothing fits.
    const tiny: BoxParams = { ...DEFAULT_BOX, width: 20, depth: 40, height: 30 };
    const tooBig = open("front", { center: [10, 15], width: 90, height: 28 });
    expect(clampOpening(tiny, tooBig)).toBeNull();
    expect(maxOpeningWidth(tiny, "front")).toBeLessThan(MIN_OPENING_SIZE);
    expect(holesOf(solveBox({ ...tiny, openings: [tooBig] }), "front")).toHaveLength(0);
  });

  it("stays out of the panel joined along the top edge", () => {
    const p: BoxParams = { ...DEFAULT_BOX, lid: "fixed", openings: [open("front", { center: [100, 1e9], height: 20 })] };
    const solved = solveBox(p);
    expect(solved.warnings).toEqual([]);
    const top = outerSize(p).height - p.thickness.top;
    expect(loopBounds(holesOf(solved, "front")[0]).y1).toBeLessThan(top);
  });

  it("pairs walls of different thickness without breaking either joint", () => {
    const p: BoxParams = {
      ...DEFAULT_BOX,
      thickness: { ...DEFAULT_BOX.thickness, left: 10, right: 3 },
      openings: [open("front", { center: [DEFAULT_BOX.width / 2, 45], width: 999, pair: true })],
    };
    const solved = solveBox(p);
    expect(solved.warnings.filter((w) => w.code === "pieces" || w.code === "empty")).toEqual([]);
    const width = (id: string) => { const b = loopBounds(holesOf(solved, id)[0]); return b.x1 - b.x0; };
    expect(width("front")).toBeCloseTo(width("back"));
    expect(width("front")).toBeCloseTo(maxOpeningWidth(p, "front"));
  });

  it("works on lid walls too", () => {
    const p: BoxParams = {
      ...DEFAULT_BOX, lid: "liftoff", lidHeight: 40, minFingers: 1,
      openings: [open("lid-front", { center: [0, 0], width: 60, height: 12, radius: 6, pair: true })],
    };
    const rect = openingSafeRect(p, "lid-front")!;
    p.openings[0].center = [(rect.x0 + rect.x1) / 2, (rect.y0 + rect.y1) / 2];
    const solved = solveBox(p);
    expect(solved.warnings).toEqual([]);
    expect(holesOf(solved, "lid-front")).toHaveLength(1);
    expect(holesOf(solved, "lid-back")).toHaveLength(1);
    expect(holesOf(solved, "front")).toHaveLength(0);
    expect(wallFaceRect(p, "lid-front")!.y1).toBeCloseTo(outerSize(p).height + p.thickness["lid-top"]);
  });

  it("leaves the rest of the box solvable, dividers included", () => {
    const p: BoxParams = {
      ...DEFAULT_BOX, lid: "fixed", dividerHeight: 40,
      dividers: [div("d1", "x", 60), div("d2", "y", 50)],
      openings: [
        centred(DEFAULT_BOX, "front", { center: [60, 60] }), centred(DEFAULT_BOX, "left", { center: [-40, 50], shape: "round", width: 30, pair: true }),
      ],
    };
    const solved = solveBox(p);
    expect(solved.warnings).toEqual([]);
    for (const part of solved.parts) expect(part.regions, part.panel.name).toHaveLength(1);
  });
});

describe("a handle hole in front of a divider", () => {
  // A slot 25 mm tall whose centre sits at world (along the wall) `at`, z = 60.
  const handle = (p: BoxParams, wall: BoxPanelId, at: number, extra: Partial<Opening> = {}): Opening => {
    const panel = boxDesign(p).panels.find((x) => x.id === wall)!;
    return {
      id: `o-${wall}`, panel: wall, shape: "slot", center: uvToFace(panel, [at, 60]),
      width: 80, height: 25, radius: 12.5, pair: false, ...extra,
    };
  };
  // A divider across the width, right in the middle (world x = 100), with a
  // handle through front and back right where it stands; another divider
  // across the depth (world y = 70) behind a round hole in the left wall.
  const base: BoxParams = { ...DEFAULT_BOX, dividers: [div("d1", "x", 96), div("d2", "y", 66)] };
  const p: BoxParams = {
    ...base,
    openings: [handle(base, "front", 100, { pair: true }), handle(base, "left", 70, { id: "o-l", shape: "round", width: 30 })],
  };
  const low: BoxParams = { ...p, dividerHeight: 55 }; // its top, z = 61, ends inside the hole

  for (const [name, q] of [["full height", p], ["top inside the hole", low]] as const) {
    it(`${name}: fits exactly, one piece each, no warnings`, () => {
      const design = boxDesign(q);
      expectExactFit(design, solveAssembly(design, { fingerWidth: q.fingerWidth, minFingers: q.minFingers }));
      const solved = solveBox(q);
      expect(solved.warnings).toEqual([]);
      for (const part of solved.parts) expect(part.regions, part.panel.name).toHaveLength(1);
    });
  }

  it("keeps the divider jointed to the wall above and below the hole", () => {
    const solved = solveBox(p);
    for (const wall of ["front", "back"]) expect(solved.joints.some((j) => [j.a, j.b].includes("d1") && [j.a, j.b].includes(wall)), wall).toBe(true);
    expect(solved.joints.some((j) => [j.a, j.b].includes("d2") && [j.a, j.b].includes("left"))).toBe(true);
    // Fingers of the divider reach into the front wall (u < 4) below the hole and above it.
    const d1 = solved.parts.find((x) => x.panel.id === "d1")!.regions[0];
    const reaches = (z0: number, z1: number) => {
      for (let z = z0; z <= z1; z += 0.5) if (pointInRegion([2, z], d1)) return true;
      return false;
    };
    expect(reaches(6, 47)).toBe(true);
    expect(reaches(73, 90)).toBe(true);
    expect(reaches(48, 72)).toBe(false);
  });

  it("cuts a half circle into the divider where the hole is", () => {
    const d1 = solveBox(p).parts.find((x) => x.panel.id === "d1")!.regions[0];
    // Front wall 4 mm, slot 25 mm tall from z = 47.5: the notch reaches 12.5 mm
    // past the wall's inner face at the hole's middle, less above and below it.
    expect(pointInRegion([4 + 12, 60], d1)).toBe(false);
    expect(pointInRegion([4 + 13, 60], d1)).toBe(true);
    expect(pointInRegion([4 + 6, 49], d1)).toBe(true);
    // ... and the same at the back, the hole being paired.
    expect(pointInRegion([140 - 4 - 12, 60], d1)).toBe(false);
    expect(pointInRegion([140 - 4 - 13, 60], d1)).toBe(true);
  });

  it("leaves a divider alone when the hole is beside it", () => {
    const q: BoxParams = { ...base, openings: [handle(base, "front", 50, { width: 40 })] };
    expect(boxDesign(q).panels.find((x) => x.id === "d1")!.cutouts).toBeUndefined();
  });
});

describe("fingers never vanish silently", () => {
  const huge: BoxParams = { ...DEFAULT_BOX, lid: "fixed", fingerWidth: 70, dividerHeight: 20, dividers: [div("d1", "x", 60)] };

  it("warns about every finger joint left without fingers", () => {
    const noFingers = solveBox(huge).warnings.filter((w) => w.code === "noFingers");
    // 4 vertical wall joints (84 mm) + 2 depth edges of bottom and top (132 mm) + divider joints
    expect(noFingers.length).toBeGreaterThanOrEqual(8);
  });

  it("minFingers resolves it: every finger joint interlocks, still an exact fit", () => {
    const p = { ...huge, minFingers: 1 };
    const design = boxDesign(p);
    const solved = solveAssembly(design, { fingerWidth: p.fingerWidth, minFingers: 1 });
    expect(solved.warnings.filter((w) => w.code === "noFingers")).toEqual([]);
    expectExactFit(design, solved);
    for (const part of solved.parts) expect(part.regions, part.panel.name).toHaveLength(1);
  });

  it("finger counts stay odd and respect the minimum finger length", () => {
    for (const len of [1, 3, 5.9, 6, 30, 84, 192])
      for (const fw of [4, 12, 40, 100]) {
        const n = fingerCount(len, fw, 1);
        expect(n % 2).toBe(1);
        if (n > 1) expect(len / n).toBeGreaterThanOrEqual(Math.min(fw, MIN_FINGER_LENGTH) - 1e-9);
        if (len >= 3 * MIN_FINGER_LENGTH) expect(n).toBeGreaterThanOrEqual(3);
      }
  });
});

describe("panels at an angle", () => {
  const t = 5;
  /** A wall standing on x = 0..t, turned about the z axis. */
  const wall = (id: string, yaw: number, priority: number): Panel => ({
    id, name: id, normal: 0, offset: 0, thickness: t, uRange: [0, 80], vRange: [0, 40], priority, yaw, outside: yaw ? 1 : -1,
  });
  /** Two walls meeting at an angle, standing on one bottom. */
  const corner = (): Design => ({
    panels: [
      { id: "bottom", name: "Bottom", normal: 2, offset: 0, thickness: 6, uRange: [-70, 100], vRange: [-5, 90], priority: 5, outside: -1 },
      wall("a", 0, 3),
      wall("b", (60 * Math.PI) / 180, 1),
    ],
  });
  const solve = (design: Design, fingerOverhang = 0) =>
    solveAssembly(design, { fingerWidth: 10, minFingers: 1, fingerOverhang });

  it("a wall turned by an angle still joins the bottom and the other wall", () => {
    const design = corner();
    const solved = solve(design);
    expect(solved.joints.map((j) => [j.a, j.b].sort().join("+")).sort())
      .toEqual(["a+b", "a+bottom", "b+bottom"]);
    expect(solved.warnings).toEqual([]);
    expectExactFit(design, solved);
    for (const part of solved.parts) expect(part.regions, part.panel.name).toHaveLength(1);
  });

  it("the angled corner gets fingers that alternate along the height", () => {
    const solved = solve(corner());
    const joint = solved.joints.find((j) => [j.a, j.b].sort().join("+") === "a+b")!;
    // Both walls stand upright, so their fingers alternate along the height.
    expect(joint.dir[2]).toBeCloseTo(1);
    const corners = (id: string) => solved.parts.find((p) => p.panel.id === id)!.regions[0].outer.length;
    // A plain rectangle has 4 corners; both walls are combs by now, and the
    // bottom has slots where the walls pass through it.
    expect(corners("a")).toBeGreaterThan(4);
    expect(corners("b")).toBeGreaterThan(4);
    expect(solved.parts.find((p) => p.panel.id === "bottom")!.regions[0].holes.length).toBeGreaterThan(2);
  });

  it("long fingers stick out of the wall they pass and collide with nothing", () => {
    const design = corner();
    const solved = solve(design, 4);
    expect(solved.cells.some((c) => c.long)).toBe(true);
    expect(solved.warnings.filter((w) => w.code === "fingerClash")).toEqual([]);
    expectExactFit(design, solved);
    for (const part of solved.parts) expect(part.regions, part.panel.name).toHaveLength(1);
    // The turned wall now reaches past the far side of the wall it is joined to;
    // without the extra length its fingers stop exactly there. In its own plane
    // the corner is at u = 0, so a long finger is material at negative u.
    const flush = solve(design, 0);
    const reach = (s: SolvedAssembly, id: string) =>
      loopBounds(s.parts.find((p) => p.panel.id === id)!.regions[0].outer).x0;
    expect(reach(flush, "b")).toBeCloseTo(0, 6);
    expect(reach(solved, "b")).toBeLessThan(-3);
  });
});

describe("polygon boxes", () => {
  /** A regular polygon box: `width` is the distance across its flats. */
  const poly = (sides: number, extra: Partial<BoxParams> = {}): BoxParams => ({
    ...DEFAULT_BOX, shape: sides === 4 ? "rectangle" : "polygon", sides, width: 120, depth: 120, height: 60, minFingers: 2, ...extra,
  });
  const lids: LidStyle[] = ["none", "fixed", "liftoff"];
  /** A slot in the middle of a wall's safe area, in that wall's face coordinates. */
  const onWall = (p: BoxParams, panel: WallRef, extra: Partial<Opening> = {}): Opening => {
    const r = openingSafeRect(p, panel)!;
    return {
      id: `o-${panel}`, panel, shape: "slot", width: 40, height: 20, radius: 10, pair: false,
      center: [(r.x0 + r.x1) / 2, (r.y0 + r.y1) / 2], ...extra,
    };
  };

  for (const n of [3, 5, 6, 7, 8, 12])
    for (const lid of lids)
      it(`n=${n}, ${lid}: fits exactly, one piece per part, nothing to complain about`, () => {
        const p = poly(n, { lid });
        const design = boxDesign(p);
        const solved = solveBox(p);
        expect(solved.warnings).toEqual([]);
        for (const part of solved.parts) expect(part.regions, part.panel.name).toHaveLength(1);
        expectExactFit(design, solved);
      });

  it("has one wall panel per side, plus bottom and lid", () => {
    const p = poly(6, { lid: "liftoff" });
    const ids = boxDesign(p).panels.map((x) => x.id);
    expect(ids).toEqual([
      "bottom", "wall-1", "wall-2", "wall-3", "wall-4", "wall-5", "wall-6",
      "lid-top", "lid-wall-1", "lid-wall-2", "lid-wall-3", "lid-wall-4", "lid-wall-5", "lid-wall-6",
    ]);
    expect(boxPanelGroups(p)).toEqual({
      body: ["bottom", "wall-1", "wall-2", "wall-3", "wall-4", "wall-5", "wall-6"],
      lid: ["lid-top", "lid-wall-1", "lid-wall-2", "lid-wall-3", "lid-wall-4", "lid-wall-5", "lid-wall-6"],
      dividers: [],
  trim: [],
    });
  });

  it("turns every wall to face outwards, and its board reaches into the corners", () => {
    const p = poly(6);
    const walls = boxDesign(p).panels.filter((x) => x.id.startsWith("wall-"));
    const apothem = outerApothem(p);
    const { width: W, depth: D } = outerSize(p);
    const centre: Vec2 = [W / 2, D / 2];
    const angles: number[] = [];
    for (const w of walls) {
      const { en, eu } = panelFrame(w.normal, w.yaw);
      // Its outer face stands at one apothem from the middle of the box.
      expect(w.offset + w.thickness - (centre[0] * en[0] + centre[1] * en[1])).toBeCloseTo(apothem);
      // Its board is centred on that face, and longer than the flat itself.
      const mid = (w.uRange[0] + w.uRange[1]) / 2 - (centre[0] * eu[0] + centre[1] * eu[1]);
      expect(mid).toBeCloseTo(0);
      expect(w.uRange[1] - w.uRange[0]).toBeGreaterThan(2 * apothem * Math.tan(Math.PI / 6));
      angles.push(Math.atan2(en[1], en[0]));
    }
    // Turned by 60 degrees from each other, all the way round.
    const turns = angles
      .map((a) => (((a - angles[0]) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI))
      .sort((x, y) => x - y);
    for (let i = 1; i < angles.length; i++) expect(turns[i]).toBeCloseTo(i * (Math.PI / 3));
  });

  it("measures the box around it, and its walls from flat to flat", () => {
    const square = poly(4);
    expect(outerSize(square).width).toBeCloseTo(120); // the rectangle is unchanged
    const hex = poly(6);
    expect(outerAcrossFlats(hex)).toBeCloseTo(120);
    expect(innerAcrossFlats(hex)).toBeCloseTo(120 - 2 * hex.thickness.wall);
    // A hexagon standing on a flat face is wider across its corners than flat to flat.
    expect(outerSize(hex).width).toBeGreaterThan(120);
    // Inner dimensions add the walls back on.
    expect(outerAcrossFlats({ ...hex, dimensions: "inner" })).toBeCloseTo(120 + 2 * hex.thickness.wall);
    expect(polygonBoardLength(hex)).toBeCloseTo(2 * wallHalfLength(outerApothem(hex), 6, hex.thickness.wall));
  });

  it("walls reach into the corners, further the blunter the angle", () => {
    // How far a wall's corner stands past the box's own outline: that is what
    // gets sanded flush, and what a lift-off lid has to have room for.
    const stickOut = (n: number) => {
      const p = poly(n);
      const apothem = outerApothem(p);
      return wallHalfLength(apothem, n, p.thickness.wall) - apothem * Math.tan(Math.PI / n);
    };
    // A right angle ends flush, and an acute corner reaches to the point and
    // no further; from five sides on there is more and more to sand off.
    expect(stickOut(3)).toBeCloseTo(0);
    expect(stickOut(4)).toBeCloseTo(0);
    expect(stickOut(5)).toBeGreaterThan(0);
    expect(stickOut(5)).toBeLessThan(stickOut(6));
    expect(stickOut(6)).toBeLessThan(stickOut(8));
    expect(stickOut(8)).toBeLessThan(DEFAULT_BOX.thickness.wall * 2);
    // And the board really is that long: half a face plus the corner, twice.
    for (const n of [3, 4, 5, 6, 8]) {
      const p = poly(n);
      // Four sides still go by their familiar names.
      const wall = boxDesign(p).panels.find((x) => x.id === (n === 4 ? "front" : "wall-1"))!;
      expect(wall.uRange[1] - wall.uRange[0]).toBeCloseTo(2 * wallHalfLength(outerApothem(p), n, p.thickness.wall));
    }
  });

  it("never asks for more sides than the corners leave room to join", () => {
    // A blunt corner reaches far along its neighbour; past some number of sides
    // the boards have nothing left between the corners.
    expect(maxSidesFor(poly(4, { width: 200 }))).toBeGreaterThanOrEqual(12);
    expect(maxSidesFor(poly(4, { width: 60 }))).toBeLessThan(12);
    for (const width of [60, 120, 200, 400]) {
      const p = poly(4, { width });
      const cap = maxSidesFor(p);
      expect(cap).toBeGreaterThanOrEqual(MIN_SIDES);
      expect(cap).toBeLessThanOrEqual(MAX_SIDES);
      // Up to the cap the box still solves; past it the walls would eat themselves.
      const solved = solveBox({ ...p, sides: cap });
      expect(solved.warnings.filter((w) => w.code === "pieces" || w.code === "empty"), `${width} mm at ${cap} sides`).toEqual([]);
    }
  });

  it("a corner trimmed for the lid leaves no island and no hollow joint", () => {
    // A lift-off lid needs the wall's corner tip gone. What is left of the
    // corner must still be one piece with the wall, and the fingers crossing
    // that stretch must stop short of the lid's room rather than be sawn off.
    for (const [n, overhang] of [[5, 2], [6, 3], [7, 2], [9, 2]] as [number, number][]) {
      const p = poly(n, { lid: "liftoff", fingerOverhang: overhang });
      const solved = solveBox(p);
      expect(solved.warnings, `n=${n}`).toEqual([]);
      expect(pieces(solved), `n=${n}`).toEqual([]);
      expect(solved.cells.some((c) => c.long), `n=${n} has long fingers`).toBe(true);
      expectExactFit(boxDesign(p), solved);
    }
  });

  it("long fingers reach past the corner too, without running into each other", () => {
    for (const n of [3, 5, 6, 8]) {
      const p = poly(n, { fingerOverhang: 3 });
      const solved = solveBox(p);
      expect(solved.cells.some((c) => c.long), `n=${n}`).toBe(true);
      expect(solved.warnings.filter((w) => w.code === "fingerClash"), `n=${n}`).toEqual([]);
      expectExactFit(boxDesign(p), solved);
    }
  });

  it("cuts openings in polygon walls and pairs them only where walls face each other", () => {
    const hex = poly(6);
    expect(oppositeWall(hex, "wall-2")).toBe("wall-5");
    expect(oppositeWall(hex, "lid-wall-1")).toBe("lid-wall-4");
    expect(oppositeWall(poly(5), "wall-2")).toBeNull();

    /** The hole where an opening of this size was cut, or null. */
    const openingHole = (part: SolvedAssembly["parts"][number], width: number, height: number) =>
      part.regions.flatMap((r) => r.holes).find((h) => {
        const b = loopBounds(h);
        return Math.abs(b.x1 - b.x0 - width) < 0.01 && Math.abs(b.y1 - b.y0 - height) < 0.01;
      }) ?? null;

    for (const n of [3, 5, 6]) {
      const base = poly(n);
      const p = { ...base, openings: [onWall(base, "wall-2", { pair: true })] };
      const solved = solveBox(p);
      expect(solved.warnings, `n=${n}`).toEqual([]);
      const wall = solved.parts.find((x) => x.panel.id === "wall-2")!;
      expect(openingHole(wall, 40, 20), `n=${n} wall-2`).not.toBeNull();
      // A wall no wall faces keeps the opening to itself; a paired one is cut
      // through the box, so its mate has the same hole.
      const mate = oppositeWall(p, "wall-2");
      const other = mate ? solved.parts.find((x) => x.panel.id === mate) : null;
      expect(other ? (openingHole(other!, 40, 20) !== null) : false, `n=${n} mate`).toBe(mate !== null);
      // An opening never eats a joint: the wall stays one piece.
      for (const part of solved.parts) expect(part.regions, part.panel.name).toHaveLength(1);
    }
  });

  it("keeps openings out of the angled corners", () => {
    const base = poly(5);
    const p = { ...base, openings: [onWall(base, "wall-1", { width: 1e9, height: 40 })] };
    const solved = solveBox(p);
    expect(solved.warnings).toEqual([]);
    const wall = solved.parts.find((x) => x.panel.id === "wall-1")!;
    const hole = loopBounds(wall.regions[0].holes[0]);
    const safe = openingSafeRect(p, "wall-1")!;
    expect(hole.x0).toBeGreaterThanOrEqual(safe.x0 - 1e-6);
    expect(hole.x1).toBeLessThanOrEqual(safe.x1 + 1e-6);
  });

  it("a polygon box laid out has as many parts as it has panels", () => {
    const p = poly(6, { lid: "liftoff", fingerOverhang: 2 });
    const svg = partsToSvg(solveBox(p).parts, { kerf: 0.1, labels: true });
    // One cut outline per panel; the engrave, score and sand layers add the rest.
    expect(svg.match(/<path id="/g)).toHaveLength(boxDesign(p).panels.length);
  });
});

describe("sand lines in the cut layout", () => {
  const lines = (p: BoxParams) =>
    layoutParts(solveBox(p).parts).placed.reduce((s, part) => s + part.sand.length, 0);

  it("none where nothing sticks out", () => {
    expect(lines(DEFAULT_BOX)).toBe(0);
    expect(lines({ ...DEFAULT_BOX, lid: "fixed", minFingers: 1, dividers: [div("d1", "x", 60)] })).toBe(0);
  });

  it("one where a long finger sticks out", () => {
    const p: BoxParams = { ...DEFAULT_BOX, fingerOverhang: 3 };
    expect(lines(p)).toBeGreaterThan(0);
    // Every line lies inside its part, and is a straight run with 2 points or more.
    for (const part of layoutParts(solveBox(p).parts).placed)
      for (const l of part.sand) {
        expect(l.length).toBeGreaterThanOrEqual(2);
        expect(l.every(([x, y]) => Number.isFinite(x) && Number.isFinite(y))).toBe(true);
      }
  });
});

describe("inner corner relief", () => {
  // A plate with one 10 x 5 notch in its top edge: two inner corners.
  const plate = subtractLoops([rectLoop({ x0: 0, y0: 0, x1: 40, y1: 20 })], [rectLoop({ x0: 15, y0: 15, x1: 25, y1: 25 })]);
  const inside = (p: [number, number], rs = plate) => rs.some((r) => pointInRegion(p, r));

  it("finds exactly the concave corners, pointing into the material", () => {
    const corners = innerCorners(plate);
    expect(corners).toHaveLength(2);
    for (const c of corners) {
      expect(inside([c.point[0] + c.into[0] * 0.5, c.point[1] + c.into[1] * 0.5])).toBe(true);
      expect(inside([c.point[0] - c.into[0] * 0.5, c.point[1] - c.into[1] * 0.5])).toBe(false);
    }
  });

  const rotate = ([x, y]: [number, number], deg: number): [number, number] => {
    const a = (deg * Math.PI) / 180;
    return [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)];
  };

  it("dog-bones bite lobes beside each corner and leave the material behind it", () => {
    const r = 1.5;
    const relieved = cornerRelief(plate, r);
    const removed = regionArea(plate[0]) - regionArea(relieved[0]);
    expect(removed).toBeGreaterThan(0);
    expect(removed).toBeLessThan(2 * Math.PI * r * r);
    expect(relieved).toHaveLength(1);
    for (const c of innerCorners(plate)) {
      const out: [number, number] = [-c.into[0], -c.into[1]];
      for (const side of [-60, 60]) {
        // Beside the corner, inside the tool circle: material before, cut after.
        const [dx, dy] = rotate(out, side);
        const p: [number, number] = [c.point[0] + dx * 0.5 * r, c.point[1] + dy * 0.5 * r];
        expect(inside(p)).toBe(true);
        expect(inside(p, relieved)).toBe(false);
      }
      // Straight behind the corner the material stays.
      expect(inside([c.point[0] + c.into[0] * 0.5 * r, c.point[1] + c.into[1] * 0.5 * r], relieved)).toBe(true);
    }
    // Outer (convex) corners are untouched.
    expect(inside([0.01, 0.01], relieved)).toBe(true);
    expect(inside([39.99, 19.99], relieved)).toBe(true);
  });

  it("laser relief brings the beam centre within one beam radius of the true corner", () => {
    const kerf = 0.2, k = kerf / 2;
    const deepest = (cut: typeof plate) => innerCorners(plate).map((c) =>
      Math.min(...cut[0].outer.map(([x, y]) => Math.hypot(x - c.point[0], y - c.point[1]))));
    const sharp = offsetRegions(plate, k);
    const relieved = offsetRegions(cornerRelief(plate, reliefRadius({ innerCorners: "relief", kerf })), k);
    // Without relief the beam centre stops k*sqrt(2) away: a fillet of material stays.
    for (const d of deepest(sharp)) expect(d).toBeCloseTo(k * Math.SQRT2, 4);
    for (const d of deepest(relieved)) expect(d).toBeLessThanOrEqual(k + 0.005);
    expect(reliefRadius({ innerCorners: "sharp", kerf })).toBe(0);
    expect(reliefRadius({ innerCorners: "dogbone", toolDiameter: 3 })).toBe(1.5);
  });

  it("exports relieved outlines for a whole box", () => {
    const parts = solveBox(DEFAULT_BOX).parts;
    const sharp = partsToSvg(parts, { kerf: 0.1 });
    const relief = partsToSvg(parts, { kerf: 0.1, innerCorners: "relief", scaleBar: false });
    expect(relief.length).toBeGreaterThan(sharp.length);
    expect(relief.match(/<path /g)).toHaveLength(5);
  });
});

describe("geometry", () => {
  it("cuts a hole out of the middle", () => {
    const [r, ...rest] = subtractLoops([rectLoop({ x0: 0, y0: 0, x1: 10, y1: 10 })], [rectLoop({ x0: 4, y0: 4, x1: 6, y1: 6 })]);
    expect(rest).toHaveLength(0);
    expect(r.holes).toHaveLength(1);
    expect(regionArea(r)).toBeCloseTo(96);
  });

  it("splits regions that only touch at a corner", () => {
    const regions = subtractLoops([rectLoop({ x0: 0, y0: 0, x1: 2, y1: 2 })], [
      rectLoop({ x0: 1, y0: 0, x1: 2, y1: 1 }), rectLoop({ x0: 0, y0: 1, x1: 1, y1: 2 }),
    ]);
    expect(regions).toHaveLength(2);
  });

  it("kerf offset grows material and shrinks holes, keeping sharp corners", () => {
    const regions = subtractLoops([rectLoop({ x0: 0, y0: 0, x1: 10, y1: 10 })], [rectLoop({ x0: 4, y0: 4, x1: 6, y1: 6 })]);
    const grown = offsetRegions(regions, 0.5);
    expect(regionArea(grown[0])).toBeCloseTo(121 - 1, 3);
  });

  it("panel cut-outs of any shape are subtracted", () => {
    const design = boxDesign(DEFAULT_BOX);
    const base = solveAssembly(design, { fingerWidth: 12 });
    design.panels[1].cutouts = [circleLoop(100, 50, 15)];
    const solved = solveAssembly(design, { fingerWidth: 12 });
    const area = (s: typeof solved) => regionArea(s.parts[1].regions[0]);
    expect(area(base) - area(solved)).toBeCloseTo(Math.PI * 15 * 15, -1);
    expect(intersectPrisms(slabOf(design.panels[0]), slabOf(design.panels[1]))).not.toBeNull();
  });
});

describe("dividers in even polygons", () => {
  const hexagon = (ds: Partial<Divider>[], extra: Partial<BoxParams> = {}): BoxParams => ({
    ...DEFAULT_BOX, shape: "polygon", sides: 6, minFingers: 1, ...extra,
    dividers: ds.map((d, k) => ({ id: `d${k + 1}`, axis: "x", position: 0, thickness: 3, ...d })),
  });
  // An even polygon is symmetric, so its middle is the middle of the box.
  const middleOf = (p: BoxParams) => [outerSize(p).width / 2, outerSize(p).depth / 2];

  it("runs across from its wall, square to it, through the middle at half its face", () => {
    const p = hexagon([{ pair: 1 }]);
    const d = { ...p.dividers[0], position: dividerLine(p, p.dividers[0]).length / 2 };
    const [mx, my] = dividerMiddle(p, d);
    const [cx, cy] = middleOf(p);
    expect(mx).toBeCloseTo(cx, 6);
    expect(my).toBeCloseTo(cy, 6);
    const l = dividerLine(p, d);
    // Wall 2 (pair 1) faces outwards 60 degrees on from the front wall, which
    // faces -y; the divider runs along that.
    const out = -Math.PI / 2 + Math.PI / 3;
    expect(Math.abs(l.along[0] * Math.cos(out) + l.along[1] * Math.sin(out))).toBeCloseTo(1, 9);
    expect(l.span).toBeCloseTo(2 * outerApothem(p), 9);
  });

  it("stays a wall's thickness clear of the corners", () => {
    const p = hexagon([{ pair: 0 }]);
    const d = p.dividers[0];
    const l = dividerLine(p, d);
    expect(clampDividerPosition(p, d, -50)).toBeCloseTo(p.thickness.wall + 1.5, 9);
    expect(clampDividerPosition(p, d, 1e4)).toBeCloseTo(l.length - p.thickness.wall - 1.5, 9);
  });

  it("a wall split by a divider keeps fingers to the bottom, narrower if it must", () => {
    // An octagon's walls are short: split in the middle, each half is too
    // short for three fingers of 12 mm, so they get narrower ones.
    for (const sides of [8, 10, 12]) {
      const p0: BoxParams = { ...DEFAULT_BOX, shape: "polygon", sides, minFingers: 0 };
      const ds = Array.from({ length: sides / 2 }, (_, pair) => {
        const d = div(`d${pair + 1}`, "x", 0, { pair });
        return { ...d, position: dividerLine(p0, d).length / 2 };
      });
      expect(solveBox({ ...p0, dividers: ds }).warnings, `${sides} sides`).toEqual([]);
    }
  });

  it("pushed into a corner, keeps clear of the next wall's board, however blunt the corner", () => {
    for (const sides of [4, 6, 8, 10, 12, 16, 18])
      for (const position of [0, 1e4]) {
        const p: BoxParams = { ...DEFAULT_BOX, shape: "polygon", sides, dividers: [div("d", "x", position, { pair: 1 })] };
        const s = solveBox(p);
        expect(s.warnings.filter((w) => w.code !== "noFingers"), `${sides} sides at ${position}`).toEqual([]);
        expect(pieces(s)).toEqual([]);
      }
  });

  it("each shape keeps its own: a rectangle's stay hidden on a polygon and back", () => {
    const both: Divider[] = [div("r", "x", 50), div("h", "x", 40, { pair: 4 })];
    const ids = (p: BoxParams) => boxDividers(p).map((d) => d.id);
    expect(ids({ ...DEFAULT_BOX, dividers: both })).toEqual(["r"]);
    expect(ids({ ...DEFAULT_BOX, shape: "polygon", sides: 6, dividers: both })).toEqual(["h"]);
    // Pair 4 of a 10-gon becomes pair 1 of a hexagon.
    expect(boxDividers({ ...DEFAULT_BOX, shape: "polygon", sides: 6, dividers: both })[0].pair).toBe(1);
    expect(ids({ ...DEFAULT_BOX, shape: "polygon", sides: 5, dividers: both })).toEqual([]);
    expect(hasDividers({ ...DEFAULT_BOX, shape: "polygon", sides: 7 })).toBe(false);
    expect(hasDividers({ ...DEFAULT_BOX, shape: "stadium" })).toBe(false);
  });

  it("stacks dividers crossing at one spot so they go in one after another from above", () => {
    for (const sides of [6, 8]) {
      const p0: BoxParams = { ...DEFAULT_BOX, shape: "polygon", sides, minFingers: 1 };
      const half = (outerApothem(p0) - p0.thickness.wall) * Math.tan(Math.PI / sides);
      const order = sides === 6 ? [2, 0, 1] : [1, 3, 0, 2];
      const p = { ...p0, dividers: order.map((pair, k) => div(`d${k + 1}`, "x", half, { pair })) };
      const s = solveBox(p);
      expect(s.warnings).toEqual([]);
      const rank = (id: string) => p.dividers.findIndex((d) => d.id === id);
      // Every spot of the crossing: up from the bottom, owners in design order.
      const byPlace = new Map<string, { z: [number, number]; owner: string }[]>();
      for (const c of s.cells.filter((x) => x.corner && rank(x.owner) >= 0)) {
        const key = c.prism.poly.map((q) => q.map((v) => v.toFixed(4)).join(",")).join(" ");
        byPlace.set(key, [...(byPlace.get(key) ?? []), { z: c.prism.z, owner: c.owner }]);
      }
      expect(byPlace.size).toBeGreaterThan(0);
      let full = 0;
      for (const stack of byPlace.values()) {
        stack.sort((a, b) => a.z[0] - b.z[0]);
        for (let k = 1; k < stack.length; k++) {
          expect(stack[k].z[0]).toBeCloseTo(stack[k - 1].z[1], 9);
          expect(rank(stack[k].owner)).toBeGreaterThan(rank(stack[k - 1].owner));
        }
        if (new Set(stack.map((c) => c.owner)).size === sides / 2) full++;
      }
      // The middle, where all of them stand, is shared by all of them.
      expect(full, `${sides} sides`).toBeGreaterThan(0);
    }
  });
});

describe("dropping a divider", () => {
  it("on a polygon runs across from the nearest wall, where it was dropped", () => {
    const p: BoxParams = { ...DEFAULT_BOX, shape: "polygon", sides: 6 };
    const [cx, cy] = [outerSize(p).width / 2, outerSize(p).depth / 2];
    // Just inside wall 1 (the front, facing -y), 10 mm right of the middle.
    const front = placeDivider(p, [cx + 10, cy - 50], "x", 3);
    expect(front.pair).toBe(0);
    const d = { id: "d", thickness: 3, ...front };
    expect(dividerMiddle(p, d)[0]).toBeCloseTo(cx + 10, 6);
    // Near wall 5 (facing up-left): the pair of walls 2 and 5.
    const a = -Math.PI / 2 + (4 * 2 * Math.PI) / 6;
    expect(placeDivider(p, [cx + 40 * Math.cos(a), cy + 40 * Math.sin(a)], "x", 3).pair).toBe(1);
  });

  it("on a rectangle splits the chip's axis where it was dropped", () => {
    const r = placeDivider(DEFAULT_BOX, [80, 30], "x", 3);
    expect(r.pair).toBeUndefined();
    expect(r.position).toBeCloseTo(80 - DEFAULT_BOX.thickness.left, 9);
  });
});
