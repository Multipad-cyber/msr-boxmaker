import { describe, expect, it } from "vitest";
import {
  type BoxParams, type Part, type SolvedAssembly, BOX_STYLES, DEFAULT_BOX,
  boxPanelGroups, buildBox, chestDoor, chestFits, chestLatches, chestPivot, chestRing, dividerCenter, dividerTopZ, hingeFrame, isChestLid,
  isDoorLid, isRingHinge, leafOf, thicknessKey,
  localToWorld, offsetRegions, openingSafeRect, outerSize, pointInRegion, worldToLocal,
} from "./index.js";
import { NOTCH_LEAD_ANGLE } from "./hinge.js";
import { describeHit, inside, lidHits, samples, solve, turn } from "./testing/motion.js";

const box = (over: Partial<BoxParams> = {}): BoxParams => ({
  ...DEFAULT_BOX, lid: "chest", hingeStyle: "ring", width: 120, depth: 80, height: 60, lidHeight: 25, minFingers: 2, ...over,
});


const part = (s: SolvedAssembly, id: string): Part => {
  const found = s.parts.find((q) => q.panel.id === id);
  if (!found) throw new Error(`no part ${id}`);
  return found;
};

/** No part of the lid lands in the body's material, closed or turned open. */
function turnsFree(p: BoxParams, step: number) {
  expect(lidHits(p).map((h) => describeHit(p, h))).toEqual([]);
}

describe("a lid that turns on rings at the box's top-back corners", () => {
  it("is the hinged lid's default", () => {
    expect(isRingHinge(box({ hingeStyle: DEFAULT_BOX.hingeStyle }))).toBe(true);
    expect(isRingHinge(box({ hingeStyle: "door" }))).toBe(false);
  });

  it("turns about the box's outer back face, at the rim", () => {
    const p = box();
    const { depth: D, height: H } = outerSize(p);
    expect(chestPivot(p)).toEqual({ axis: "x", at: [0, D, H], sense: -1 });
    const h = chestRing(p);
    // The ring is one board of the side wall wider than its hole.
    expect(h.ring - h.hole).toBeCloseTo(p.thickness.left, 6);
  });

  it("cuts in one piece each, with nothing to warn about", () => {
    const s = solve(box());
    expect(s.warnings).toEqual([]);
    for (const q of s.parts) expect(q.regions, q.panel.name).toHaveLength(1);
    // The disc has the slot the lid's back wall corner sits in.
    expect(part(s, "hinge-left").regions[0].holes).toHaveLength(1);
    // The side wall's ring has the hole the disc turns in.
    expect(part(s, "left").regions[0].holes).toHaveLength(1);
  });

  it("joins the lid to the body nowhere", () => {
    const s = solve(box());
    const group = (id: string) => s.parts.find((q) => q.panel.id === id)!.panel.group;
    for (const j of s.joints) expect(group(j.a) === "lid", `${j.a} - ${j.b}`).toBe(group(j.b) === "lid");
  });

  it("fits the disc to the corner of the lid's back wall: the corner fills the slot", () => {
    const s = solve(box());
    const disc = part(s, "hinge-left");
    const back = part(s, "lid-back");
    const slot = disc.regions[0].holes[0];
    const us = slot.map((p) => p[0]), vs = slot.map((p) => p[1]);
    // The middle of the slot, in the world: the lid's back wall is there.
    const mid = localToWorld(disc.panel, (Math.min(...us) + Math.max(...us)) / 2, (Math.min(...vs) + Math.max(...vs)) / 2,
      disc.panel.offset + disc.panel.thickness / 2);
    expect(inside(back, mid)).toBe(true);
  });

  for (const [name, over] of [
    ["the default box", {}],
    ["thick boards", { thickness: { ...DEFAULT_BOX.thickness, left: 6, right: 6, back: 6, "lid-back": 6, "lid-left": 6, "lid-right": 6 } }],
    ["a big hinge in a tall lid", { hingeRadius: 12, lidHeight: 40 }],
  ] as [string, Partial<BoxParams>][]) {
    it(`${name}: no part of the lid runs into the body as it opens`, () => {
      const p = box(over);
      expect(chestFits(p)).toBe(true);
      turnsFree(p, 1.1);
    }, 120_000);
  }

  it("keeps a divider along its hinge wall out of the rings' holes, on whichever side", () => {
    for (const hingeSide of ["back", "front", "left", "right"] as const)
      for (const twoLeaves of [false, true]) {
        const p = box({ hingeSide, twoLeaves });
        const axis = hingeSide === "back" || hingeSide === "front" ? "y" : "x";
        const d = { id: "d", axis, position: 0, thickness: 4 } as const;
        const B = axis === "y" ? outerSize(p).depth : outerSize(p).width;
        const clear = chestRing(p).hole + chestRing(p).play;
        const far = (at: number) => [dividerCenter(p, { ...d, position: at }) - 2, dividerCenter(p, { ...d, position: at }) + 2];
        const [lo] = far(-1e4), [, hi] = far(1e4);
        const name = `${hingeSide}${twoLeaves ? ", two leaves" : ""}`;
        // The side the hinge is on, or both with two leaves, stays a hole's reach away.
        const low = hingeSide === "front" || hingeSide === "left";
        if (low || twoLeaves) expect(lo, name).toBeGreaterThanOrEqual(clear - 1e-9);
        if (!low || twoLeaves) expect(hi, name).toBeLessThanOrEqual(B - clear + 1e-9);
        // The other side still reaches its wall.
        if (!twoLeaves) expect(low ? hi : lo, name).toBeCloseTo(low ? B - p.thickness.back : p.thickness.front, 6);
      }
  });

  it("keeps openings below the hole", () => {
    const p = box();
    const h = chestRing(p);
    const r = openingSafeRect(p, "left")!;
    expect(r.y1).toBeLessThanOrEqual(outerSize(p).height - h.hole - h.play);
  });

  it("says so when the lid is too low to clear the ring", () => {
    const p = box({ lidHeight: 10 });
    expect(chestFits(p)).toBe(false);
    expect(solve(p).warnings.map((w) => w.code)).toContain("hingeNoRoom");
  });
});

// Hinged on the right, the door's frame is the box's own: b is x, a is y.
const door = (over: Partial<BoxParams> = {}): BoxParams => box({ hingeStyle: "door", hingeSide: "right", ...over });

describe("a door: one board in the top opening, turning on pins near the right wall", () => {
  it("lies flush in the opening, the box no taller than its walls", () => {
    const p = door();
    expect(isDoorLid(p)).toBe(true);
    const s = solve(p);
    const lid = s.parts.filter((q) => q.panel.group === "lid");
    expect(lid.map((q) => q.panel.id)).toEqual(["lid-top"]);
    const H = outerSize(p).height;
    expect(lid[0].panel.offset + lid[0].panel.thickness).toBeCloseTo(H, 6);
    const zs = s.parts.flatMap((q) => q.regions.flatMap((r) => r.outer.map((pt) => localToWorld(q.panel, pt[0], pt[1], q.panel.offset)[2])));
    // Only the ears over the holes stand above the rim.
    expect(Math.max(...zs)).toBeCloseTo(chestDoor(p).pivotZ + chestDoor(p).ear, 3);
  });

  it("turns about a line from front to back, half a board below the rim", () => {
    const p = door();
    const h = chestDoor(p);
    const { width: W, height: H } = outerSize(p);
    expect(chestPivot(p).axis).toBe("y");
    expect(h.pivotZ).toBeCloseTo(H - p.thickness["lid-top"] / 2, 6);
    expect(h.pivotB).toBeGreaterThan(W / 2);
    // A square pin, one board each way, turns in the hole with play to spare.
    expect(h.hole).toBeGreaterThan((p.thickness["lid-top"] * Math.SQRT2) / 2);
  });

  it("cuts in one piece each, with nothing to warn about, and joins the lid to nothing", () => {
    const s = solve(door());
    expect(s.warnings).toEqual([]);
    for (const q of s.parts) expect(q.regions, q.panel.name).toHaveLength(1);
    expect(part(s, "front").regions[0].holes).toHaveLength(1);
    expect(part(s, "back").regions[0].holes).toHaveLength(1);
    for (const j of s.joints) expect([j.a, j.b]).not.toContain("lid-top");
  });

  it("leads its tongue into the notch: straight where it rests, leaning out above, rounded into the rim", () => {
    const p = door();
    const s = solve(p);
    const h = chestDoor(p);
    const [l] = chestLatches(p);
    const left = part(s, "left");
    const x = p.thickness.left / 2;
    const H = outerSize(p).height, z0 = H - h.board;
    const edge = l.centre + l.width / 2 + h.play;
    // The lower half is as wide as the tongue and its play, no wider.
    for (const f of [0.1, 0.4]) {
      expect(inside(left, [x, edge + 0.1, z0 + f * h.board]), `${f}`).toBe(true);
      expect(inside(left, [x, edge - 0.1, z0 + f * h.board]), `${f}`).toBe(false);
    }
    // Above, it leans out by NOTCH_LEAD_ANGLE up to five sixths of the way.
    const lean = (h.board / 3) * Math.tan((NOTCH_LEAD_ANGLE * Math.PI) / 180);
    expect(inside(left, [x, edge + lean - 0.05, z0 + (5 / 6) * h.board - 0.01])).toBe(false);
    expect(inside(left, [x, edge + lean + 0.05, z0 + (5 / 6) * h.board - 0.01])).toBe(true);
    // Halfway round the round, a sixth of a board across: a quarter circle tangent to the rim.
    const r = h.board / 6, mid = [edge + lean + r * (1 - Math.SQRT1_2), H - r + r * Math.SQRT1_2] as const;
    expect(inside(left, [x, mid[0] - 0.05, mid[1]])).toBe(false);
    expect(inside(left, [x, mid[0] + 0.05, mid[1]])).toBe(true);
  });

  it("puts its pins through the walls' holes and its tongue through the left wall's notch", () => {
    const p = door();
    const s = solve(p);
    const lid = part(s, "lid-top");
    const h = chestDoor(p);
    const [l] = chestLatches(p);
    const { depth: D } = outerSize(p);
    const z = h.pivotZ;
    // The pins reach the walls' outer faces, in the holes.
    expect(inside(lid, [h.pivotB, 0.3, z])).toBe(true);
    expect(inside(lid, [h.pivotB, D - 0.3, z])).toBe(true);
    expect(inside(part(s, "front"), [h.pivotB, 0.3, z])).toBe(false);
    // The tongue passes through the left wall and out past its face.
    expect(inside(lid, [p.thickness.left / 2, l.centre, z])).toBe(true);
    expect(inside(lid, [-l.out / 2, l.centre, z])).toBe(true);
    expect(inside(part(s, "left"), [p.thickness.left / 2, l.centre, z])).toBe(false);
    // Below the notch the left wall stands, and holds the tongue up.
    expect(inside(part(s, "left"), [p.thickness.left / 2, l.centre, h.height - h.board - 0.5])).toBe(true);
  });

  for (const [name, over] of [
    ["the default box", {}],
    ["thick boards", { thickness: { ...DEFAULT_BOX.thickness, front: 6, back: 6, left: 6, right: 6, "lid-top": 6 } }],
    ["a thin lid on thick walls", { thickness: { ...DEFAULT_BOX.thickness, front: 6, back: 6, left: 6, right: 6, "lid-top": 3 } }],
    ["a divider under it", { dividers: [{ id: "d1", axis: "y", position: 40, thickness: 4 }, { id: "d2", axis: "x", position: 50, thickness: 4 }] }],
  ] as [string, Partial<BoxParams>][]) {
    it(`${name}: no part of the door runs into the body as it opens`, () => {
      const p = door(over);
      expect(chestFits(p)).toBe(true);
      turnsFree(p, 1.1);
    }, 120_000);
  }

  it("keeps dividers below where its hinge side swings, and openings off the holes and the notch", () => {
    const p = door();
    const h = chestDoor(p);
    expect(dividerTopZ(p)).toBeLessThan(h.pivotZ - Math.hypot(h.b1 - h.pivotB, h.board / 2));
    const H = outerSize(p).height;
    for (const id of ["front", "back", "left"] as const) {
      expect(openingSafeRect(p, id)!.y1, id).toBeLessThanOrEqual(H - (h.board / 2 + h.hole));
    }
  });

  it("says so when the box is too shallow for its hinge side to swing", () => {
    const p = door({ height: 12, thickness: { ...DEFAULT_BOX.thickness, bottom: 4, "lid-top": 6 } });
    expect(chestFits(p)).toBe(false);
    expect(solve(p).warnings.map((w) => w.code)).toContain("hingeNoRoom");
  });
});

describe("a lid on rings is a box of its own", () => {
  it("fingers its top to every wall and its corners to each other, at the default finger settings", () => {
    for (const hingeSide of ["back", "left"] as const) {
      const p: BoxParams = { ...DEFAULT_BOX, lid: "chest", hingeStyle: "ring", hingeSide };
      const s = solve(p);
      expect(s.warnings, hingeSide).toEqual([]);
      const lidJoints = s.joints.filter((j) => j.a.startsWith("lid-") && j.b.startsWith("lid-")).map((j) => [j.a, j.b].sort().join(" "));
      for (const w of ["lid-front", "lid-back", "lid-left", "lid-right"]) expect(lidJoints, w).toContain(["lid-top", w].sort().join(" "));
      // A finger joint leaves a top board far from a plain rectangle.
      expect(part(s, "lid-top").regions[0].outer.length).toBeGreaterThan(20);
    }
  });
});

describe("latches", () => {
  it("on a door: as wide and standing out as far as asked, within reason", () => {
    const p = door({ latchWidth: 30, latchLength: 8 });
    const h = chestDoor(p);
    const [l] = chestLatches(p);
    expect(l.width).toBeCloseTo(30, 6);
    expect(l.out).toBeCloseTo(8, 6);
    const s = solve(p);
    expect(inside(part(s, "lid-top"), [-7.5, l.centre, h.pivotZ])).toBe(true);
    expect(inside(part(s, "lid-top"), [-7.5, l.centre + 16, h.pivotZ])).toBe(false);
    // The notch is as wide as the tongue plus the play each side.
    expect(inside(part(s, "left"), [1, l.centre + 15 + h.play / 2, h.height - 1])).toBe(false);
    expect(inside(part(s, "left"), [1, l.centre + 15 + h.play + 0.5, h.height - 1])).toBe(true);
    // Too wide leaves two boards of wall at each end of the notch; too short still holds.
    const inner = outerSize(p).depth - p.thickness.front - p.thickness.back;
    expect(chestLatches(door({ latchWidth: 1000 }))[0].width).toBeCloseTo(inner - 2 * p.thickness["lid-top"], 6);
    expect(chestLatches(door({ latchLength: -3 }))[0].out).toBe(0);
    expect(solve(door({ latchWidth: 1000, latchLength: 15 })).warnings).toEqual([]);
  });

  it("a door always has one to rest on; a lid on rings only when asked", () => {
    expect(chestLatches(door({ latchOnFree: false, latchOnEnds: false })).map((l) => l.edge)).toEqual(["free"]);
    expect(chestLatches(door({ latchOnFree: false, latchOnEnds: true })).map((l) => l.edge)).toEqual(["end0", "end1"]);
    expect(chestLatches(box())).toEqual([]);
    expect(chestLatches(box({ ringLatch: true })).map((l) => l.edge)).toEqual(["free"]);
    expect(chestLatches(box({ ringLatch: true, latchOnEnds: true })).map((l) => l.edge)).toEqual(["free", "end0", "end1"]);
  });

  it("sit on the side edges in the half away from the hinge", () => {
    for (const p of [door({ latchOnFree: false, latchOnEnds: true }), box({ ringLatch: true, latchOnFree: false, latchOnEnds: true })]) {
      const ends = chestLatches(p);
      const across = outerSize(p).width; // hinged at the right (door) or the back (rings)
      const B = p.hingeSide === "right" ? across : outerSize(p).depth;
      for (const l of ends) expect(l.centre + l.width / 2).toBeLessThanOrEqual(B / 2 + 1e-6);
    }
  });

  it("on rings: the top runs out over its wall, the wall is cut away under it, and the joint skips it", () => {
    const p = box({ ringLatch: true, latchWidth: 40, latchLength: 10 });
    const s = solve(p);
    expect(s.warnings).toEqual([]);
    for (const q of s.parts) expect(q.regions, q.panel.name).toHaveLength(1);
    const [l] = chestLatches(p);
    expect(l.edge).toBe("free");
    const [, zTop] = [0, outerSize(p).height + p.lidHeight];
    const zMid = zTop - p.thickness["lid-top"] / 2;
    const top = part(s, "lid-top"), front = part(s, "lid-front");
    // Past the front face, the tab; in the wall's thickness, the top alone, all along the latch.
    expect(inside(top, [l.centre, -5, zMid])).toBe(true);
    for (const x of [l.centre - 19, l.centre - 7, l.centre, l.centre + 11, l.centre + 19]) {
      expect(inside(top, [x, p.thickness["lid-front"] / 2, zMid]), `top at ${x}`).toBe(true);
      expect(inside(front, [x, p.thickness["lid-front"] / 2, zMid]), `wall at ${x}`).toBe(false);
    }
    // Below the top board the wall stands whole.
    expect(inside(front, [l.centre, p.thickness["lid-front"] / 2, zTop - p.thickness["lid-top"] - 1])).toBe(true);
    // Beside the latch the joint is fingered as before: the wall reaches into the top somewhere.
    const fingered = Array.from({ length: 40 }, (_, i) => 10 + i * 2)
      .some((x) => inside(front, [x, p.thickness["lid-front"] / 2, zMid]));
    expect(fingered).toBe(true);
  });

  for (const [name, p] of [
    ["rings, latches everywhere", box({ ringLatch: true, latchOnEnds: true })],
    ["rings on the left, latches everywhere", box({ ringLatch: true, latchOnEnds: true, hingeSide: "left" })],
    ["a door at the back, latches on the sides", box({ hingeStyle: "door", latchOnFree: false, latchOnEnds: true })],
    ["a door on the front, latches everywhere", box({ hingeStyle: "door", hingeSide: "front", latchOnEnds: true, latchLength: 12 })],
    ["a door with flush latches", box({ hingeStyle: "door", latchOnEnds: true, latchLength: 0 })],
    ["rings with flush latches", box({ ringLatch: true, latchLength: 0 })],
  ] as [string, BoxParams][]) {
    it(`${name}: no warnings, one piece each, nothing jointed to the lid, and turns free`, () => {
      expect(chestFits(p)).toBe(true);
      const s = solve(p);
      expect(s.warnings).toEqual([]);
      const group = (id: string) => s.parts.find((q) => q.panel.id === id)!.panel.group;
      for (const j of s.joints) expect(group(j.a) === "lid", `${j.a} - ${j.b}`).toBe(group(j.b) === "lid");
      for (const q of s.parts) expect(q.regions, q.panel.name).toHaveLength(1);
      turnsFree(p, 1.5);
    }, 120_000);
  }
});

describe("a hinged lid, either kind, on any side", () => {
  const sides = ["back", "front", "left", "right"] as const;

  it("turns on the side it is asked to, whichever hinge it has", () => {
    const { width: W, depth: D } = outerSize(box());
    // Where each side's outer face is, across the box.
    const face = { back: [1, D], front: [1, 0], right: [0, W], left: [0, 0] } as const;
    for (const hingeSide of sides) {
      const ring = chestPivot(box({ hingeSide }));
      const dr = chestPivot(box({ hingeSide, hingeStyle: "door" }));
      expect(dr.axis, hingeSide).toBe(ring.axis);
      expect(dr.sense, hingeSide).toBe(ring.sense);
      const [k, at] = face[hingeSide];
      expect(ring.at[k], hingeSide).toBeCloseTo(at, 6);
      // The door's pivot lies just inside that face, a few boards in.
      expect(Math.abs(dr.at[k] - at), hingeSide).toBeLessThan(12);
    }
  });

  it("opens with its free side going up", () => {
    for (const hingeSide of sides)
      for (const hingeStyle of ["ring", "door"] as const) {
        const p = box({ hingeSide, hingeStyle });
        const { width: W, depth: D, height: H } = outerSize(p);
        const pivot = chestPivot(p);
        const middle = turn([W / 2, D / 2, H], pivot, 30);
        expect(middle[2], `${hingeStyle} on ${hingeSide}`).toBeGreaterThan(H + 10);
      }
  });

  for (const hingeSide of sides)
    for (const hingeStyle of ["ring", "door"] as const)
      it(`${hingeStyle} on the ${hingeSide}: one piece each, no warnings, and turns free`, () => {
        const p = box({ hingeSide, hingeStyle });
        expect(chestFits(p)).toBe(true);
        const s = solve(p);
        expect(s.warnings).toEqual([]);
        for (const q of s.parts) expect(q.regions, q.panel.name).toHaveLength(1);
        turnsFree(p, 1.5);
      }, 120_000);

  it("puts the rings' discs in the end walls' planes, cut from their boards", () => {
    const s = solve(box({ hingeSide: "left" }));
    const ids = s.parts.filter((q) => q.panel.id.startsWith("hinge-")).map((q) => q.panel.id).sort();
    expect(ids).toEqual(["hinge-back", "hinge-front"]);
  });

  it("belongs to the square box", () => {
    expect(BOX_STYLES.find((s) => s.id === "chest")?.shapes).toEqual(["rectangle"]);
    for (const shape of ["polygon", "stadium"] as const)
      for (const hingeStyle of ["ring", "door"] as const) {
        const p = box({ shape, sides: 6, width: 140, hingeStyle });
        expect(isChestLid(p)).toBe(false);
        expect(solve(p).warnings.map((w) => w.code)).not.toContain("hingeNoRoom");
      }
  });
});

describe("a lid in two leaves, like a barn door", () => {
  const barn = (over: Partial<BoxParams> = {}): BoxParams => box({ twoLeaves: true, ...over });
  const leaves = (s: SolvedAssembly) => [0, 1].map((l) => s.parts.filter((q) => q.panel.group === "lid" && leafOf(q.panel.id) === l));
  const cases: [string, Partial<BoxParams>][] = [
    ["doors hinged left and right", { hingeStyle: "door", hingeSide: "left", width: 150, depth: 120, height: 94, thickness: { ...DEFAULT_BOX.thickness, "lid-top": 3, front: 3, back: 3, left: 3, right: 3 } }],
    ["doors hinged back and front", { hingeStyle: "door", hingeSide: "back" }],
    ["lids on rings hinged back and front, latched", { hingeStyle: "ring", hingeSide: "back", ringLatch: true }],
    ["lids on rings hinged right and left", { hingeStyle: "ring", hingeSide: "right", width: 160 }],
  ];

  it.each(cases)("%s: cut in one piece each, with nothing to warn about", (_, over) => {
    const p = barn({ minFingers: 1, ...over });
    expect(chestFits(p)).toBe(true);
    const s = solve(p);
    expect(s.warnings).toEqual([]);
    for (const q of s.parts) expect(q.regions, q.panel.id).toHaveLength(1);
    // Nothing of either leaf is jointed to the body or to the other leaf.
    for (const j of s.joints) expect(leafOf(j.a) === leafOf(j.b) || !j.a.startsWith("lid") && !j.b.startsWith("lid"), `${j.a} ${j.b}`).toBe(true);
    const [one, two] = leaves(s);
    expect(one.length).toBe(two.length);
    expect(two.every((q) => /^(lid2|hinge2)-/.test(q.panel.id))).toBe(true);
  });

  it.each(cases)("%s: turn on opposite sides, the first where it is asked", (_, over) => {
    const p = barn(over);
    const [a, b] = [chestPivot(p, 0), chestPivot(p, 1)];
    expect(a.axis).toBe(b.axis);
    expect(a.sense).toBe(-b.sense);
    expect(a.at).toEqual(chestPivot({ ...p, twoLeaves: false }).at);
    // Mirror images of each other about the middle.
    const k = a.axis === "x" ? 1 : 0;
    const mid = (a.axis === "x" ? outerSize(p).depth : outerSize(p).width) / 2;
    expect(a.at[k] + b.at[k]).toBeCloseTo(2 * mid, 6);
  });

  it.each(cases)("%s: each leaf turns free of the box and of the other leaf, closed or turning with it", (_, over) => {
    const p = barn(over);
    const s = solve(p);
    const [one, two] = leaves(s);
    const body = s.parts.filter((q) => q.panel.group !== "lid");
    const pivots = [chestPivot(p, 0), chestPivot(p, 1)];
    const sets = [one, two];
    for (const l of [0, 1]) {
      const other = sets[1 - l];
      const points = sets[l].flatMap((q) => samples(q, 2).map((w) => ({ q, w })));
      for (const deg of [0, 5, 15, 30, 60, 90, 105]) {
        for (const { q, w } of points) {
          const at = turn(w, pivots[l], deg);
          for (const b of body) expect(inside(b, at), `${q.panel.id} in ${b.panel.id} at ${deg}`).toBe(false);
          for (const o of other) {
            expect(inside(o, at), `${q.panel.id} in closed ${o.panel.id} at ${deg}`).toBe(false);
            // Both turning by the same: bring the point back into the other leaf's closed place.
            expect(inside(o, turn(at, pivots[1 - l], -deg)), `${q.panel.id} in turning ${o.panel.id} at ${deg}`).toBe(false);
          }
        }
      }
    }
  }, 120_000);

  it("as doors: pins through holes at both ends of each end wall, the tongues side by side in one notch in its middle", () => {
    const p = barn(cases[0][1]);
    const s = solve(p);
    const f = hingeFrame(p);
    const H = outerSize(p).height;
    const board = p.thickness["lid-top"];
    for (const end of f.ends) expect(part(s, end).regions[0].holes, end).toHaveLength(2);
    const latches = [0, 1].map((l) => chestLatches(p, l as 0 | 1));
    for (const ls of latches) expect(ls.map((l) => l.edge).sort()).toEqual(["end0", "end1"]);
    // Each leaf's tongue starts at its own edge by the middle.
    for (const l of [0, 1] as const) expect(latches[l][0].centre - latches[l][0].width / 2).toBeCloseTo(chestDoor(p, l).b0, 6);
    // The end wall is open right in the middle, at the board's height, and whole under it.
    const mid = f.B / 2;
    for (const [i, end] of f.ends.entries()) {
      const a = i === 0 ? p.thickness[end] / 2 : f.L - p.thickness[end] / 2;
      expect(inside(part(s, end), f.point(a, mid, H - board / 2))).toBe(false);
      expect(inside(part(s, end), f.point(a, mid, H - board - 1))).toBe(true);
    }
    // And the leaves' tongues stand in it, past the wall's face.
    for (const l of [0, 1] as const) {
      const lid = part(s, l ? "lid2-top" : "lid-top");
      const g = hingeFrame(p, l);
      const ls = chestLatches(p, l)[0];
      expect(inside(lid, g.point(-ls.out / 2, ls.centre, H - board / 2))).toBe(true);
    }
  });

  it("as lids on rings: a ring at each of the end walls' top corners, both hinge walls stepped back", () => {
    const p = barn(cases[2][1]);
    const s = solve(p);
    const f = hingeFrame(p);
    for (const end of f.ends) expect(part(s, end).regions[0].holes, end).toHaveLength(2);
    const H = outerSize(p).height;
    const r = chestRing(p);
    for (const l of [0, 1] as const) {
      const g = hingeFrame(p, l);
      // Just below the rim, inside the hinge wall's corner, the wall has made room for the hole.
      expect(inside(part(s, g.hinge), g.point(p.thickness[f.ends[0]] / 2, g.B - p.thickness[g.hinge] / 2, H - r.hole / 2))).toBe(false);
    }
    // The leaves' middle walls stand back to back, apart by the play.
    const [w0, w1] = [part(s, `lid-${f.free}`).panel, part(s, `lid2-${f.hinge}`).panel];
    const gap = w0.offset > w1.offset ? w0.offset - (w1.offset + w1.thickness) : w1.offset - (w0.offset + w0.thickness);
    expect(gap).toBeCloseTo(2 * p.hingePlay, 6);
  });

  it("latches a door always on the end edges, a lid on rings only when asked", () => {
    expect(chestLatches(barn({ hingeStyle: "door", latchOnFree: true, latchOnEnds: false }), 1).map((l) => l.edge).sort()).toEqual(["end0", "end1"]);
    expect(chestLatches(barn({ hingeStyle: "ring" }), 0)).toEqual([]);
    expect(chestLatches(barn({ hingeStyle: "ring", ringLatch: true, latchOnFree: true }), 0).map((l) => l.edge).sort()).toEqual(["end0", "end1"]);
  });

  it("says so when a box is too narrow for two lids on rings", () => {
    expect(chestFits(barn({ hingeStyle: "ring", depth: 80 }))).toBe(true);
    const narrow = barn({ hingeStyle: "ring", depth: 40 });
    expect(chestFits(narrow)).toBe(false);
    expect(solve(narrow).warnings.map((w) => w.code)).toContain("hingeNoRoom");
  });

  it("cuts the second leaf from the first's boards, and lists it with the lid", () => {
    expect(thicknessKey("lid2-top")).toBe("lid-top");
    expect(thicknessKey("lid2-left")).toBe("lid-left");
    expect(thicknessKey("hinge2-right")).toBe("right");
    expect(boxPanelGroups(barn({ hingeStyle: "door" })).lid).toEqual(["lid-top", "lid2-top"]);
    expect(boxPanelGroups(barn()).lid).toContain("lid2-front");
  });

  it("keeps dividers and openings out of the way of both leaves' hinges", () => {
    const p = barn({ hingeStyle: "door", dividers: [{ id: "d", axis: "x", position: 50, thickness: 4 }] });
    expect(solve(p).warnings).toEqual([]);
    const h = chestDoor(p, 1);
    expect(dividerTopZ(p)).toBeLessThan(h.pivotZ - h.board);
  });
});
