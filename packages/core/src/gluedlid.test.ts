import { describe, expect, it } from "vitest";
import {
  type BoxParams, type Part, type SolvedAssembly, type Vec2, DEFAULT_BOX, boxPanelGroups, buildBox, dividerTopZ, gluedRim,
  gluedRimShapes, isGluedLid, isInsideLid, lidZ, localToWorld, offsetRegions, outerSize, pointInRegion, rimLayers,
  subtractLoops, thicknessKey, worldToLocal, convexHull,
} from "./index.js";

const box = (over: Partial<BoxParams> = {}): BoxParams => ({
  ...DEFAULT_BOX, lid: "liftoff", lidRim: "glued", width: 160, depth: 110, height: 70, minFingers: 1, ...over,
});

const solve = (p: BoxParams): SolvedAssembly =>
  buildBox(p, { fingerWidth: p.fingerWidth, minFingers: p.minFingers, fingerOverhang: p.fingerOverhang, kerf: 0 });

const part = (s: SolvedAssembly, id: string): Part => {
  const found = s.parts.find((q) => q.panel.id === id);
  if (!found) throw new Error(`no part ${id}`);
  return found;
};

function inside(q: Part, w: [number, number, number], hair = 0.05): boolean {
  const [u, v, n] = worldToLocal(q.panel, w);
  if (n < q.panel.offset + hair || n > q.panel.offset + q.panel.thickness - hair) return false;
  return q.regions.some((r) => pointInRegion([u, v], r));
}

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

/** No part of the lid lands in the box's material, put on or lifted off straight up. */
function liftsFree(p: BoxParams, step = 3) {
  const s = solve(p);
  const lid = s.parts.filter((q) => q.panel.group === "lid");
  const rest = s.parts.filter((q) => q.panel.group !== "lid");
  const points = lid.flatMap((q) => samples(q, step).map((w) => ({ q, w })));
  for (const up of [0, 2, 8, 30])
    for (const { q, w } of points) {
      const at: [number, number, number] = [w[0], w[1], w[2] + up];
      for (const b of rest) expect(inside(b, at), `${q.panel.id} in ${b.panel.id} lifted ${up}`).toBe(false);
    }
}

/** Area of what of `a` lies outside `b`, seen from above. */
const outside = (a: Vec2[], b: Vec2[]) => subtractLoops([a], [b]).reduce((s, r) => s + Math.abs(r.outer.length ? area(r.outer) : 0), 0);
const area = (l: Vec2[]) => Math.abs(l.reduce((s, [x, y], i) => { const [x1, y1] = l[(i + 1) % l.length]; return s + x * y1 - x1 * y; }, 0) / 2);
const grow = (l: Vec2[], d: number) => offsetRegions([{ outer: l, holes: [] }], d)[0].outer;

const shapes: [string, Partial<BoxParams>][] = [
  ["a rectangle", {}],
  ["a pentagon", { shape: "polygon", sides: 5, width: 140 }],
  ["a hexagon", { shape: "polygon", sides: 6, width: 140 }],
  ["a stadium", { shape: "stadium", width: 200, depth: 110 }],
];
const cases = shapes.flatMap(([name, over]) => (["over", "inside"] as const).map((fit) => [`${name}, ${fit}`, { ...over, lidFit: fit }] as [string, Partial<BoxParams>]));

describe("a lift-off lid with a glued rim", () => {
  it.each(cases)("%s: cuts in one piece each, with nothing to warn about", (_, over) => {
    const p = box({ rimPins: true, rimLayers: 2, ...over });
    expect(isGluedLid(p)).toBe(true);
    const s = solve(p);
    expect(s.warnings).toEqual([]);
    const lid = s.parts.filter((q) => q.panel.group === "lid").map((q) => q.panel.id).sort();
    expect(lid).toEqual(["lid-pin-1", "lid-pin-2", "lid-pin-3", "lid-pin-4", "lid-rim-1", "lid-rim-2", "lid-top"]);
    for (const q of s.parts.filter((x) => x.panel.group === "lid")) expect(q.regions, q.panel.id).toHaveLength(1);
    // Glued, not jointed: nothing of the lid is jointed to anything.
    for (const j of s.joints) expect(j.a.startsWith("lid") || j.b.startsWith("lid"), `${j.a} ${j.b}`).toBe(false);
  });

  it.each(cases)("%s: keeps the play to the box all round, seen from above", (_, over) => {
    const p = box(over);
    const s = solve(p);
    // What got built: the ring's outline and its own hole (the biggest; the rest are pin holes).
    const ring = part(s, "lid-rim-1").regions[0];
    const ringOuter = ring.outer;
    const ringInner = [...ring.holes].sort((a, b) => area(b) - area(a))[0];
    const top = part(s, "lid-top").regions[0].outer;
    const { outer, inner } = boxOutlines(p);
    const hair = 0.01;
    if (p.lidFit === "over") {
      // The box, grown by a hair less than the play, stays inside the ring's hole; grown by more, it does not.
      expect(outside(grow(outer, p.lidClearance - hair), ringInner)).toBeLessThan(1e-6);
      expect(outside(ringInner, grow(outer, p.lidClearance + hair))).toBeLessThan(1e-6);
    } else {
      // The ring stays inside the box's inner outline, a hair less than the play in, and reaches out to the play.
      expect(outside(ringOuter, grow(inner, -(p.lidClearance - hair)))).toBeLessThan(1e-6);
      expect(outside(grow(inner, -(p.lidClearance + hair)), ringOuter)).toBeLessThan(1e-6);
      // And the top covers the whole box, not more.
      expect(area(top)).toBeCloseTo(area(outer), 0);
    }
  });

  it.each(cases.filter(([n]) => !n.includes("stadium")))("%s: goes on and comes off without touching the box", (_, over) => {
    liftsFree(box({ rimPins: true, rimLayers: 2, ...over }));
  }, 120_000);

  it("stacks its rings under the top, one board each, and the pins through all of them", () => {
    const p = box({ rimLayers: 3, rimPins: true });
    const s = solve(p);
    const b = p.thickness["lid-top"];
    const H = outerSize(p).height;
    expect(part(s, "lid-top").panel.offset).toBeCloseTo(H, 6);
    for (const k of [1, 2, 3]) expect(part(s, `lid-rim-${k}`).panel.offset).toBeCloseTo(H - k * b, 6);
    expect(lidZ(p)).toEqual([H - 3 * b, H + b]);
    for (const id of ["lid-top", "lid-rim-1", "lid-rim-2", "lid-rim-3"]) {
      // The ring's own hole, if any, and four pin holes.
      expect(part(s, id).regions[0].holes.length, id).toBe(id === "lid-top" ? 4 : 5);
    }
    for (let i = 1; i <= 4; i++) {
      const pin = part(s, `lid-pin-${i}`).panel;
      expect(pin.vRange).toEqual([H - 3 * b, H + b]);
      expect(pin.thickness).toBe(b);
      expect(pin.uRange[1] - pin.uRange[0]).toBeCloseTo(b, 6);
    }
    // A pin sits in the middle of the ring's band: there is ring all round its hole.
    const ring = part(s, "lid-rim-1");
    const pin = part(s, "lid-pin-1").panel;
    const [x, y] = [pin.offset + b / 2, (pin.uRange[0] + pin.uRange[1]) / 2];
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) expect(inside(ring, [x + dx * (b / 2 + 1), y + dy * (b / 2 + 1), ring.panel.offset + b / 2])).toBe(true);
    expect(inside(ring, [x, y, ring.panel.offset + b / 2])).toBe(false);
  });

  it("is a plate under the top when asked to be solid, inside only", () => {
    const solid = solve(box({ lidFit: "inside", rimSolid: true }));
    expect(part(solid, "lid-rim-1").regions[0].holes).toEqual([]);
    expect(part(solve(box({ lidFit: "over", rimSolid: true })), "lid-rim-1").regions[0].holes).toHaveLength(1);
  });

  it("leaves the pins out where the band is too narrow for them", () => {
    const p = box({ rimPins: true, rimWidth: 5 });
    expect(gluedRimShapes(gluedRim(p)).pins).toEqual([]);
    expect(solve(p).warnings).toEqual([]);
  });

  it("never stacks down to the bottom, and keeps the dividers under a rim inside", () => {
    expect(rimLayers(box({ lidFit: "inside", rimLayers: 100 }))).toBe(Math.floor((70 - DEFAULT_BOX.thickness.bottom - 2) / DEFAULT_BOX.thickness["lid-top"]));
    const p = box({ lidFit: "inside", rimLayers: 2, dividers: [{ id: "d1", axis: "x", position: 60, thickness: 4 }] });
    expect(dividerTopZ(p)).toBeCloseTo(lidZ(p)[0] - p.lidClearance, 6);
    expect(solve(p).warnings).toEqual([]);
    liftsFree(p);
  }, 60_000);

  it("cuts everything from the lid's board, lists it with the lid, and stays out of the way unless asked", () => {
    expect(thicknessKey("lid-rim-2")).toBe("lid-rim");
    expect(thicknessKey("lid-pin-1")).toBe("lid-top");
    expect(boxPanelGroups(box({ rimPins: true })).lid).toEqual(["lid-top", "lid-rim-1", "lid-pin-1", "lid-pin-2", "lid-pin-3", "lid-pin-4"]);
    expect(isGluedLid({ ...DEFAULT_BOX, lid: "liftoff" })).toBe(false);
    // A stadium's lid always comes glued.
    expect(isInsideLid(box({ shape: "stadium", lidFit: "inside" }))).toBe(true);
    expect(isGluedLid(box({ shape: "stadium", lidRim: "jointed" }))).toBe(true);
  });
});

/**
 * The box's outline as cut, worked out here on its own: a rectangle, the
 * polygon's wall ring as the solver cuts it, or the stadium's straight sides
 * and half circles.
 */
function boxOutlines(p: BoxParams): { outer: Vec2[]; inner: Vec2[] } {
  const { width: W, depth: D } = outerSize(p);
  const t = p.thickness;
  if (p.shape === "stadium") {
    const R = D / 2, q = Math.PI / 2;
    const arc = (cx: number, r: number, from: number, to: number) => Array.from({ length: 90 }, (_, i) => {
      const a = from + ((to - from) * i) / 89;
      return [cx + r * Math.cos(a), R + r * Math.sin(a)] as Vec2;
    });
    const ring = (r: number) => [...arc(W - R, r, -q, q), ...arc(R, r, q, 3 * q)];
    return { outer: ring(R), inner: ring(R - t.wall) };
  }
  if (p.shape === "polygon") {
    // A ring over the walls clears them as cut, corner tips and all: the hull
    // of the walls' footprints. Inside, the top is the bottom's shape.
    const s = solve(p);
    const pts = s.parts.filter((q) => /^wall-\d+$/.test(q.panel.id)).flatMap((q) =>
      q.panel.uRange.flatMap((u) => [q.panel.offset, q.panel.offset + q.panel.thickness].map((n) => {
        const w = localToWorld(q.panel, u, 0, n);
        return [w[0], w[1]] as Vec2;
      })));
    const hull = convexHull(pts);
    return { outer: p.lidFit === "inside" ? part(s, "bottom").panel.outline! : hull, inner: gluedRim(p).inner };
  }
  return {
    outer: [[0, 0], [W, 0], [W, D], [0, D]],
    inner: [[t.left, t.front], [W - t.right, t.front], [W - t.right, D - t.back], [t.left, D - t.back]],
  };
}
