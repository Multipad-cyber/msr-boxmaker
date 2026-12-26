import { describe, expect, it } from "vitest";
import {
  type BoxParams, type Part, type SolvedAssembly, DEFAULT_BOX, buildBox, dividerTopZ, isInsideLid, lidZ,
  localToWorld, offsetRegions, outerSize, pointInRegion, worldToLocal,
} from "./index.js";

const box = (over: Partial<BoxParams> = {}): BoxParams => ({
  ...DEFAULT_BOX, lid: "liftoff", lidFit: "inside", width: 160, depth: 110, height: 70, minFingers: 1, ...over,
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

/** No part of the lid lands in the box's material, put on or lifted off straight up. */
function liftsFree(p: BoxParams, step = 2) {
  const s = solve(p);
  const lid = s.parts.filter((q) => q.panel.group === "lid");
  const rest = s.parts.filter((q) => q.panel.group !== "lid");
  const points = lid.flatMap((q) => samples(q, step).map((w) => ({ q, w })));
  for (const up of [0, 2, 8, 30]) {
    for (const { q, w } of points) {
      const at: [number, number, number] = [w[0], w[1], w[2] + up];
      for (const b of rest) expect(inside(b, at), `${q.panel.id} in ${b.panel.id} lifted ${up}`).toBe(false);
    }
  }
}

describe("a lid that slips inside the walls", () => {
  it("is a top the size of the bottom, resting on the rim, its walls inside the box's with the play", () => {
    const p = box();
    const s = solve(p);
    const t = p.thickness;
    const { width: W, depth: D, height: H } = outerSize(p);
    const top = part(s, "lid-top").panel;
    expect(top.offset).toBeCloseTo(H, 6);
    expect(top.uRange).toEqual([0, W]);
    expect(top.vRange).toEqual([0, D]);
    expect(part(s, "lid-front").panel.offset).toBeCloseTo(t.front + p.lidClearance, 6);
    expect(part(s, "lid-left").panel.offset).toBeCloseTo(t.left + p.lidClearance, 6);
    const right = part(s, "lid-right").panel;
    expect(W - t.right - (right.offset + right.thickness)).toBeCloseTo(p.lidClearance, 6);
    // Its walls are a lip, 5 mm below the rim unless asked otherwise.
    expect(lidZ(p)[0]).toBeCloseTo(H - 5, 6);
    expect(lidZ(box({ lipHeight: 12 }))[0]).toBeCloseTo(H - 12, 6);
  });

  it("fingers its walls through slots in the top, with nothing to warn about", () => {
    const s = solve(box());
    expect(s.warnings).toEqual([]);
    for (const q of s.parts) expect(q.regions, q.panel.id).toHaveLength(1);
    const pairs = s.joints.map((j) => [j.a, j.b].sort().join(" "));
    for (const w of ["lid-front", "lid-back", "lid-left", "lid-right"]) expect(pairs).toContain(["lid-top", w].sort().join(" "));
    // The walls stand away from the top's edges: their fingers go through holes, the top's edge stays whole.
    expect(part(s, "lid-top").regions[0].holes.length).toBeGreaterThanOrEqual(4);
    expect(part(s, "lid-top").regions[0].outer).toHaveLength(4);
    // Nothing of the lid is jointed to the box.
    for (const j of s.joints) expect(j.a.startsWith("lid") === j.b.startsWith("lid"), `${j.a} ${j.b}`).toBe(true);
  });

  it.each([["a rectangle", {}], ["a hexagon", { shape: "polygon", sides: 6 }]] as [string, Partial<BoxParams>][])(
    "butts its lip's corners, with nothing to warn about at the default settings, on %s", (_, over) => {
      const p: BoxParams = { ...DEFAULT_BOX, lid: "liftoff", lidFit: "inside", ...over };
      const s = solve(p);
      expect(s.warnings).toEqual([]);
      for (const q of s.parts) expect(q.regions, q.panel.id).toHaveLength(1);
      // A lip wall's end is straight: no fingers at the corners.
      const wall = s.parts.find((q) => q.panel.group === "lid" && q.panel.id !== "lid-top")!;
      const [u0] = wall.panel.uRange;
      const ends = wall.regions[0].outer.filter(([u]) => Math.abs(u - Math.min(...wall.regions[0].outer.map((q) => q[0]))) < 1e-6);
      expect(ends.length, `${wall.panel.id} from ${u0}`).toBe(2);
    });

  it("goes on and comes off without touching the box", () => {
    liftsFree(box());
    liftsFree(box({ thickness: { ...DEFAULT_BOX.thickness, "lid-top": 3, "lid-left": 6, front: 6 } }));
  }, 60_000);

  it("keeps the dividers under its walls", () => {
    const p = box({ dividers: [{ id: "d1", axis: "x", position: 60, thickness: 4 }, { id: "d2", axis: "y", position: 40, thickness: 4 }] });
    expect(dividerTopZ(p)).toBeCloseTo(lidZ(p)[0] - p.lidClearance, 6);
    expect(solve(p).warnings).toEqual([]);
    liftsFree(p);
  }, 60_000);

  it("never hangs down to the bottom", () => {
    const p = box({ lipHeight: 500 });
    expect(lidZ(p)[0]).toBeGreaterThan(p.thickness.bottom);
    expect(solve(p).warnings).toEqual([]);
  });

  it.each([5, 6, 8])("works for a box of %i sides, the walls' corners trimmed where they would reach into the box's", (n) => {
    const p = box({ shape: "polygon", sides: n, width: 140 });
    const s = solve(p);
    expect(s.warnings).toEqual([]);
    for (const q of s.parts) expect(q.regions, q.panel.id).toHaveLength(1);
    // The top is the bottom's shape.
    const area = (id: string) => part(s, id).regions[0].outer.length;
    expect(area("lid-top")).toBeGreaterThan(0);
    liftsFree(p, 3);
  }, 120_000);

  it("is the lid that slips over unless asked", () => {
    expect(isInsideLid({ ...DEFAULT_BOX, lid: "liftoff" })).toBe(false);
    expect(isInsideLid(box())).toBe(true);
  });
});
