// The assembly solver.
//
// A design is a set of panels. Each one is a prism: a convex outline in the
// (x, y) plane, extruded along z, turned by its own angle (Panel.yaw). Walls
// are thin tall prisms, bottoms and tops wide short ones, so a wall at an
// angle needs nothing extra. Wherever two prisms overlap there is a joint.
// Its type (finger joint by default, or what the design specifies) splits the
// overlap into cells owned by one panel. Where three panels meet (a corner)
// the highest-priority panel owns the corner. A panel's flat outline is its
// own shape, plus the cells it owns that reach past its edge (fingers made
// long on purpose), minus every cell owned by another panel and its own
// cut-outs. Because every overlapping cell has exactly one owner, parts fit
// without gaps or collisions for any thickness. Panels that only touch (no
// overlap) are not joined, e.g. a lid resting on a box.

import {
  type Axis, type Cuboid, type Prism, type Region, type Vec2, type Vec3,
  EPS, assembleRegion, cross3, dot3, intersectLoops, intersectPrisms, loopBounds, normalize3, splitConvex,
  convexHull, orientLoop, prismCentre, prismCuboid, prismSpan, prismVolume, rectLoop, regionArea, rotateZ,
  scale3, slicePrism, subtractLoops,
} from "./geometry.js";
import {
  JOINT_STRATEGIES, type JointSettings, type JointSpec, type JointType, fingerCount,
} from "./joints.js";
import { bentPoint, type Bend, type FlexPlan } from "./flex.js";

export interface Panel {
  id: string;
  name: string;
  /** Axis the panel's thickness runs along, before any yaw. */
  normal: Axis;
  /** Lowest coordinate of the panel along its normal. */
  offset: number;
  thickness: number;
  /** Extent along the panel's first in-plane axis (see panelAxes). */
  uRange: [number, number];
  /** Extent along the panel's second in-plane axis. */
  vRange: [number, number];
  /**
   * Turn about the z axis in radians, applied after the panel is placed.
   * A wall keeps standing upright and keeps its (u, v) coordinates, so only
   * the way to world space changes.
   */
  yaw?: number;
  /**
   * The panel's shape in its own (u, v) plane instead of the
   * uRange x vRange rectangle - a polygon bottom, for instance.
   * uRange and vRange still describe its bounding box.
   */
  outline?: Vec2[];
  /** Higher priority wins corners and, by default, the end fingers of a joint. */
  priority: number;
  /** Free-form grouping, e.g. "body", "lid", "divider". */
  group?: string;
  /** Extra holes or cut-outs in (u, v) coordinates, any shape. */
  cutouts?: Vec2[][];
  /**
   * Which side faces outwards: +1 the side at offset + thickness, -1 the side
   * at offset. Set for panels with a visible outside (walls, bottom, lid);
   * enables engraving and outside-up layout.
   */
  outside?: 1 | -1;
  /**
   * Stretches of this panel that get bent instead of standing straight, and
   * what they form. The panel is stored and cut flat; the bend says how to roll
   * it up. Only ever set on strips that carry bend cuts.
   */
  bend?: Bend[];
  /**
   * The bend cuts: open lines across the panel, in its (u, v) plane. Not holes
   * and no outline of their own - they are what lets the panel bend, and they
   * go on a layer of their own so the power for them can be set separately.
   * (Not to be mixed up with the beam's own kerf.)
   */
  bendCuts?: Vec2[][];
  /** How the bend cuts were worked out, and how tight a bend they hold. */
  flexPlan?: FlexPlan;
  /**
   * Flat stretches of a bent panel that stand as walls of their own: what an
   * opening or an engraving is placed on. Each is a panel of its own, standing
   * where that stretch of this one stands, with no material of its own.
   */
  faces?: PanelFace[];
}

/**
 * A flat stretch of a bent panel, seen as a panel of its own. Its (u, v) maps
 * onto the bent panel's as u' = shift + u, or u' = shift - u when `mirror`;
 * v stays.
 */
export interface PanelFace {
  panel: Panel;
  mirror: boolean;
  shift: number;
}

export interface Design {
  panels: Panel[];
  /** Joint overrides; every other overlap is a finger joint. */
  joints?: JointSpec[];
}

export interface Cell {
  /** The piece of material one panel owns, in world space. */
  prism: Prism;
  owner: string;
  /** True when the finger is longer than the panel it goes through, to be sanded off. */
  long?: boolean;
  /** True for a corner, which one panel owns whole and never makes longer. */
  corner?: boolean;
}

export interface Joint {
  a: string;
  b: string;
  type: JointType;
  /** Unit direction along the joint line; the fingers alternate along it. */
  dir: Vec3;
  overlap: Prism;
}

/** Problems found while solving. Structured so UIs can word them in any language. */
export type AssemblyWarning =
  | { code: "overlap"; panels: [string, string] }
  | { code: "empty"; panels: [string] }
  | { code: "pieces"; panels: [string]; count: number }
  | { code: "shortFingers"; panels: [string] }
  /** A finger joint too short for its finger width: the panels don't interlock. */
  | { code: "noFingers"; panels: [string, string] }
  /** Two long fingers grow into each other outside the box; they would collide. */
  | { code: "fingerClash"; panels: [string, string] }
  /** A bend too tight, or too low, for the bend cuts to leave anything holding it together. */
  | { code: "bendTooSmall"; panels: [string] }
  /** Bend cuts that hold only a wider bend than the one asked for: it may snap. */
  | { code: "bendTight"; panels: [string]; holds: number; radius: number }
  | { code: "grooveNoRoom"; panels: [string] }
  | { code: "stackNoRoom"; panels: [string] }
  /** A frame groove's back bar would bridge the whole opening: no room for the travel asked for. */
  | { code: "railsNoRoom"; panels: [string] }
  /** The walls are not tall enough below the rim for the hinge's hole. */
  | { code: "hingeNoRoom"; panels: [string] }
  /** A pattern so fine on this panel that it is not drawn: more holes than can be cut or shown. */
  | { code: "patternDense"; panels: [string] };

export interface Part {
  panel: Panel;
  /** Outline in the panel's (u, v) plane. Normally exactly one region. */
  regions: Region[];
  /** Lines a pattern engraves on its outside, in (u, v). */
  engraved?: Vec2[][];
  warnings: AssemblyWarning[];
}

export interface SolvedAssembly {
  parts: Part[];
  joints: Joint[];
  cells: Cell[];
  warnings: AssemblyWarning[];
}

/** In-plane axes (u, v) for a panel with the given normal. */
export function panelAxes(normal: Axis): [Axis, Axis] {
  return normal === 0 ? [1, 2] : normal === 1 ? [0, 2] : [0, 1];
}

/** World directions of a panel's own u, v and normal axes. */
export function panelFrame(normal: Axis, yaw = 0): { eu: Vec3; ev: Vec3; en: Vec3 } {
  const [u, v] = panelAxes(normal);
  const unit = (a: Axis): Vec3 => [a === 0 ? 1 : 0, a === 1 ? 1 : 0, a === 2 ? 1 : 0];
  return { eu: rotateZ(unit(u), yaw), ev: rotateZ(unit(v), yaw), en: rotateZ(unit(normal), yaw) };
}

/**
 * World position of a point in a panel's own (u, v, along normal) coordinates.
 * A panel with bends is rolled up first: what was cut as a flat strip stands as
 * the box it is bent into, at every point - which is also how the 3D view draws
 * it. Straight panels are unaffected.
 */
export function localToWorld(p: Panel, u: number, v: number, n: number): Vec3 {
  const [ua, va] = panelAxes(p.normal);
  let along = u, across = n;
  if (p.bend?.length) {
    const q = bentPoint({ u0: p.uRange[0], bends: p.bend, offset: p.offset, thickness: p.thickness, outside: p.outside ?? 1 }, u, n);
    along = q.along;
    across = q.across;
  }
  const w: Vec3 = [0, 0, 0];
  w[ua] = along;
  w[va] = v;
  w[p.normal] = across;
  return rotateZ(w, p.yaw ?? 0);
}

/** The inverse of localToWorld: world coordinates back into the panel's own. */
export function worldToLocal(p: Panel, w: Vec3): [number, number, number] {
  const { eu, ev, en } = panelFrame(p.normal, p.yaw);
  return [dot3(w, eu), dot3(w, ev), dot3(w, en)];
}

/**
 * Where a panel's cut-outs take material away. A wall's void spans its cut-out
 * along the wall, pushed through the whole thickness, and reaches as high as
 * the cut-out does; a flat panel's void is the cut-out's shape right through.
 * Round holes become their bounding box, which is enough for judging whether
 * a joint still has material to bite into.
 */
export function voidsOf(p: Panel): Prism[] {
  if (!p.cutouts?.length) return [];
  const slab = slabOf(p);
  return p.cutouts.filter((l) => l.length >= 3).map((loop) => {
    if (p.normal === 2) {
      const poly = loop.map((pt) => {
        const w = localToWorld(p, pt[0], pt[1], 0);
        return [w[0], w[1]] as Vec2;
      });
      return { poly: orientLoop(convexHull(poly), true), z: slab.z };
    }
    const us = loop.map((pt) => pt[0]);
    const vs = loop.map((pt) => pt[1]);
    const [u0, u1] = [Math.min(...us), Math.max(...us)];
    const [v0, v1] = [Math.min(...vs), Math.max(...vs)];
    const poly = [
      [u0, p.offset], [u1, p.offset], [u1, p.offset + p.thickness], [u0, p.offset + p.thickness],
    ].map(([a, b]) => {
      const w = localToWorld(p, a, 0, b);
      return [w[0], w[1]] as Vec2;
    });
    return { poly: orientLoop(poly, true), z: [Math.max(v0, slab.z[0]), Math.min(v1, slab.z[1])] };
  });
}

/** The panel's own shape in its (u, v) plane. */
export function baseOutline(p: Panel): Vec2[] {
  return p.outline ?? rectLoop({ x0: p.uRange[0], y0: p.vRange[0], x1: p.uRange[1], y1: p.vRange[1] });
}

/** The panel as a solid: its own shape, standing where the panel stands. */
export function slabOf(p: Panel): Prism {
  const flat = p.normal === 2; // its own plane is horizontal: bottom, top, lid top
  const corners: Vec2[] = flat
    ? baseOutline(p)
    : [
        [p.uRange[0], p.offset],
        [p.uRange[1], p.offset],
        [p.uRange[1], p.offset + p.thickness],
        [p.uRange[0], p.offset + p.thickness],
      ];
  const poly = corners.map(([a, b]) => {
    const w = flat ? localToWorld(p, a, b, 0) : localToWorld(p, a, 0, b);
    return [w[0], w[1]] as Vec2;
  });
  return {
    poly: orientLoop(poly, true),
    z: flat ? [p.offset, p.offset + p.thickness] : [p.vRange[0], p.vRange[1]],
  };
}

/**
 * The shape a cell leaves in a panel's own plane. The beam cuts straight
 * through the panel, so a flat panel keeps the cell's outline and a wall sees
 * how far the cell reaches along itself and how high it goes.
 */
export function cellOutline(cell: Prism, p: Panel): Vec2[] {
  if (p.normal === 2) {
    const { eu, ev } = panelFrame(p.normal, p.yaw);
    return cell.poly.map(([x, y]) => [x * eu[0] + y * eu[1], x * ev[0] + y * ev[1]] as Vec2);
  }
  const { eu } = panelFrame(p.normal, p.yaw);
  let u0 = Infinity, u1 = -Infinity;
  for (const [x, y] of cell.poly) {
    const u = x * eu[0] + y * eu[1];
    u0 = Math.min(u0, u);
    u1 = Math.max(u1, u);
  }
  return rectLoop({ x0: u0, y0: cell.z[0], x1: u1, y1: cell.z[1] });
}

/** Bounding box of all panels. */
export function designBounds(panels: Panel[]): Cuboid {
  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const s of panels.map(slabOf).map(prismCuboid))
    for (let i = 0; i < 3; i++) {
      min[i] = Math.min(min[i], s.min[i]);
      max[i] = Math.max(max[i], s.max[i]);
    }
  return { min, max };
}

/** Bounding box of what is really cut, including fingers made long on purpose. */
export function partsBounds(parts: Part[]): Cuboid {
  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const part of parts) {
    const p = part.panel;
    for (const r of part.regions)
      for (const loop of [r.outer, ...r.holes])
        for (const [u, v] of loop) {
          // Both faces of the board, in world coordinates on every axis.
          for (const n of [p.offset, p.offset + p.thickness]) {
            const w = localToWorld(p, u, v, n);
            for (let i = 0; i < 3; i++) {
              min[i] = Math.min(min[i], w[i]);
              max[i] = Math.max(max[i], w[i]);
            }
          }
        }
  }
  return { min, max };
}

/**
 * A stretch of joint shorter than this is rounding noise where a corner meets
 * the end of a board, not a joint: no finger could ever fit in a hundredth of a
 * millimetre, and treating it as a joint would only warn about it.
 */
const MIN_JOINT = 0.01;

function subtractIntervals(base: [number, number], cuts: [number, number][]): [number, number][] {
  let pieces: [number, number][] = [base];
  for (const [c0, c1] of cuts) {
    const next: [number, number][] = [];
    for (const [a, b] of pieces) {
      if (c1 <= a + EPS || c0 >= b - EPS) { next.push([a, b]); continue; }
      if (c0 - a > EPS) next.push([a, c0]);
      if (b - c1 > EPS) next.push([c1, b]);
    }
    pieces = next;
  }
  return pieces.filter(([a, b]) => b - a > MIN_JOINT);
}

function findSpec(specs: JointSpec[], a: string, b: string): JointSpec | undefined {
  return specs.find((s) => (s.a === a && s.b === b) || (s.a === b && s.b === a));
}

/** Cheap test before the real one: do the bounding boxes of two prisms meet? */
function boxesTouch(a: Cuboid, b: Cuboid): boolean {
  for (let i = 0; i < 3; i++) if (b.min[i] >= a.max[i] - EPS || a.min[i] >= b.max[i] - EPS) return false;
  return true;
}

export function solveAssembly(design: Design, settings: JointSettings): SolvedAssembly {
  const { panels } = design;
  const specs = design.joints ?? [];
  const slabs = panels.map(slabOf);
  const boxes = slabs.map(prismCuboid);
  const voids = panels.map(voidsOf);
  const normals = panels.map((p) => panelFrame(p.normal, p.yaw).en);
  const cells: Cell[] = [];
  const joints: Joint[] = [];
  const warnings: AssemblyWarning[] = [];
  const higher = (a: Panel, b: Panel) => (a.priority >= b.priority ? a : b);
  /** Panels whose faces are parallel never form a joint. */
  const parallel = (i: number, j: number) => Math.abs(dot3(normals[i], normals[j])) > 1 - 1e-6;
  /** Unit vector pointing out of `through`, on the side away from `from`. */
  const outward = (from: number, through: number): Vec3 => {
    const en = normals[through];
    const a = dot3(prismCentre(slabs[from]), en);
    const b = dot3(prismCentre(slabs[through]), en);
    return scale3(en, a === b ? -1 : Math.sign(b - a));
  };

  /**
   * The heights along an overlap where one of the two panels has no material
   * at all - a wall whose tip was cut away for a lid to slide past, or the
   * corner a hinge is cut in. A joint only bites into material that is really
   * there, so those heights come out of the joint's stretches; a hollow is not
   * allowed to end a joint that runs on past it. A cut-out that merely touches
   * the overlap, or leaves plenty of the cross-section standing, is ignored -
   * the joint is not about that corner, and an opening stays clear of the
   * joints anyway.
   */
  const hollows = (i: number, j: number, overlap: Prism): [number, number][] => {
    const bands: [number, number][] = [];
    const here = regionArea({ outer: overlap.poly, holes: [] });

    for (const idx of [i, j])
      for (const hole of voids[idx]) {
        const z0 = Math.max(overlap.z[0], hole.z[0]), z1 = Math.min(overlap.z[1], hole.z[1]);
        if (z1 - z0 <= EPS) continue; // the hollow is not at this height
        const left = subtractLoops([overlap.poly], [hole.poly])
          .reduce((sum, r) => sum + regionArea(r), 0);
        if (left >= here / 1000) continue; // plenty still stands beside the hole
        bands.push([z0, z1]);
      }
    return bands;
  };

  /** Whether the joint line between two panels runs up and down rather than across. */
  const upright = (i: number, j: number) => {
    const d = cross3(normals[i], normals[j]);
    return Math.abs(d[2]) >= Math.hypot(d[0], d[1]);
  };

  /**
   * Where two panels' material meets, and would still meet if a hollow did not
   * take the whole cross-section out. A wall cut short for a lid to pass, or a
   * corner given up to one, has no corner to joint up there, so the joint ends.
   * But a joint running up a wall only loses the heights a hole takes: a handle
   * cut where a divider stands behind it leaves the joint above and below it,
   * and a divider whose top ends inside the hole is still jointed below.
   */
  const between = (i: number, j: number) => {
    const both = intersectPrisms(slabs[i], slabs[j]);
    if (!both) return null;
    const bands = hollows(i, j, both);
    if (!bands.length) return both;
    return upright(i, j) && subtractIntervals(both.z, bands).length > 0 ? both : null;
  };

  /**
   * Stacks: three or more upright panels crossing at one spot, each pair of
   * them halved - dividers across a hexagon or an octagon, through its middle.
   * Halving each pair on its own cannot work there: every pair would claim the
   * same column. So the crossing is cut in as many bands as panels, and taking
   * them in design order, the k-th keeps the k-th band from the bottom where
   * all of them stand; where only some do, each keeps from its own band up to
   * the next one's. Each is slotted from below for those before it and from
   * above for those after, so they go in one by one, lowered from above.
   */
  const halvedUpright = (i: number, j: number) =>
    findSpec(specs, panels[i].id, panels[j].id)?.type === "halving" && upright(i, j) && between(i, j) != null;
  const stackOf = panels.map((_, i) => i);
  const root = (i: number): number => (stackOf[i] === i ? i : (stackOf[i] = root(stackOf[i])));
  for (let i = 0; i < panels.length; i++)
    for (let j = i + 1; j < panels.length; j++) {
      if (!halvedUpright(i, j)) continue;
      for (let k = j + 1; k < panels.length; k++) {
        if (!halvedUpright(i, k) || !halvedUpright(j, k)) continue;
        const ij = intersectPrisms(slabs[i], slabs[j]);
        if (!ij || !intersectPrisms(ij, slabs[k])) continue;
        stackOf[root(j)] = root(i);
        stackOf[root(k)] = root(i);
      }
    }
  const stacks = new Map<number, number[]>();
  for (let i = 0; i < panels.length; i++) stacks.set(root(i), [...(stacks.get(root(i)) ?? []), i]);
  /** The stack two panels both belong to, in design order; null when they are not stacked. */
  const stackFor = (i: number, j: number): number[] | null => {
    const members = stacks.get(root(i))!;
    return root(i) === root(j) && members.length >= 3 ? members : null;
  };

  /**
   * The cells of pair (i, j) in a stack: their overlap split by every other
   * member's slab into pieces, each with the panels standing there. A piece
   * where more than two stand is taken by the pair of the lowest two, so it is
   * shared out once.
   */
  const stackCells = (i: number, j: number, members: number[], overlap: Prism, domains: [number, number][]): Cell[] => {
    let pieces: { poly: Vec2[]; here: number[] }[] = [{ poly: overlap.poly, here: [i, j] }];
    for (const k of members) {
      if (k === i || k === j) continue;
      pieces = pieces.flatMap(({ poly, here }) => {
        const { inside, outside } = splitConvex(poly, slabs[k].poly);
        return [...(inside ? [{ poly: inside, here: [...here, k] }] : []), ...outside.map((q) => ({ poly: q, here }))];
      });
    }
    const lo = Math.min(...domains.map((d) => d[0]));
    const hi = Math.max(...domains.map((d) => d[1]));
    const band = (k: number) => lo + ((hi - lo) * members.indexOf(k)) / members.length;
    const out: Cell[] = [];
    for (const { poly, here } of pieces) {
      const order = [...here].sort((a, b) => members.indexOf(a) - members.indexOf(b));
      if (order[0] !== Math.min(i, j) || order[1] !== Math.max(i, j)) continue;
      order.forEach((k, t) => {
        const from = t === 0 ? lo : band(k);
        const to = t === order.length - 1 ? hi : band(order[t + 1]);
        for (const [d0, d1] of domains) {
          const z0 = Math.max(from, d0), z1 = Math.min(to, d1);
          // Marked as a corner: its size is the crossing's, not a finger's.
          if (z1 - z0 > EPS) out.push({ prism: { poly, z: [z0, z1] }, owner: panels[k].id, corner: true });
        }
      });
    }
    return out;
  };

  // Corners: where three panels with three different faces meet. The most
  // important panel owns the whole corner. It also owns the rest of the joint
  // cross-sections the corner sits in, so the joints either have to skip a
  // round interval or leave part of the corner uncovered.
  const corners: { prism: Prism; members: Set<number>; owner: string }[] = [];
  for (let i = 0; i < panels.length; i++)
    for (let j = i + 1; j < panels.length; j++) {
      const ij = between(i, j);
      if (!ij) continue;
      for (let k = j + 1; k < panels.length; k++) {
        if (parallel(i, j) || parallel(i, k) || parallel(j, k)) continue;
        // Three upright panels stacked in one crossing meet along a column,
        // not at a corner: the stack shares it out.
        if (stackFor(i, j) && stackFor(i, k)) continue;
        const prism = intersectPrisms(ij, slabs[k]);
        if (!prism) continue;
        // A corner taken out for a hinge or a lid's tip is not a corner: the
        // panels that own it would hand each other material that is not there.
        if (hollows(i, j, prism).some(([z0, z1]) => z1 - z0 > prism.z[1] - prism.z[0] - EPS)) continue;
        corners.push({
          prism,
          members: new Set([i, j, k]),
          owner: higher(higher(panels[i], panels[j]), panels[k]).id,
        });
      }
    }

  // Joints: overlaps between two panels.
  for (let i = 0; i < panels.length; i++)
    for (let j = i + 1; j < panels.length; j++) {
      const a = panels[i], b = panels[j];
      const spec = findSpec(specs, a.id, b.id);
      const type = spec?.type ?? "finger";
      const overlap = between(i, j);
      if (!overlap) continue;
      if (parallel(i, j)) {
        warnings.push({ code: "overlap", panels: [a.id, b.id] });
        continue;
      }
      const dir = normalize3(cross3(normals[i], normals[j]));
      if (!dir) continue;
      const here = corners.filter((c) => c.members.has(i) && c.members.has(j));
      // A joint running past a hole gives up the heights the hole takes
      // (above, `between` lets only such holes through).
      const gaps = hollows(i, j, overlap).map(([z0, z1]) => [z0, z1] as [number, number]);
      // The stretches of a joint line that may be jointed: those a corner block
      // sits in, and the heights a hole takes out. A
      // joint line running sideways has no heights along it, so there a hollow
      // is left to the panels' own cut-outs.
      const up = Math.abs(dir[2]) >= Math.hypot(dir[0], dir[1]);
      const cornerSpans = here.map((c) => prismSpan(c.prism, dir));
      const skips = (spec?.skip ?? []).map(({ from, to }) => {
        const [s0, s1] = [dot3(from, dir), dot3(to, dir)];
        return [Math.min(s0, s1), Math.max(s0, s1)] as [number, number];
      });
      const domains = subtractIntervals(prismSpan(overlap, dir), [...cornerSpans, ...(up ? gaps : []), ...skips]);
      joints.push({ a: a.id, b: b.id, type, dir, overlap });
      for (const c of here) {
        const [c0, c1] = prismSpan(c.prism, dir);
        const prism = slicePrism(overlap, dir, c0, c1);
        if (prism) cells.push({ prism, owner: c.owner, corner: true });
      }
      const stack = type === "halving" && up ? stackFor(i, j) : null;
      // A panel standing across a joint - a divider through a short wall - cuts
      // it into stretches. When every one of them is too short for a finger of
      // their own width, they get narrower ones, as stretches between holes do,
      // rather than leave the joint with none.
      const fw = spec?.fingerWidth ?? settings.fingerWidth;
      const crossed = type === "finger" && here.length > 2 && domains.length > 1
        && domains.every(([s0, s1]) => fingerCount(s1 - s0, fw, settings.minFingers) === 1);
      const jointSettings = (up && gaps.length) || skips.length || crossed
        ? { ...settings, minFingers: Math.max(1, settings.minFingers ?? 0) } : settings;
      // A plate crossing the joint away from both its ends - a bottom raised
      // into the walls - leaves a short stretch beyond it, the walls' skirt
      // under the bottom. That stretch gets narrower fingers of its own rather
      // than none, and the rest of the joint keeps its width.
      const [o0, o1] = prismSpan(overlap, dir);
      const interior = type === "finger" && domains.length > 1
        && cornerSpans.some(([c0, c1]) => c0 > o0 + EPS && c1 < o1 - EPS);
      const plainAlone = ([s0, s1]: [number, number]) => fingerCount(s1 - s0, fw, settings.minFingers) === 1;
      const skirtSettings = { ...settings, minFingers: Math.max(1, settings.minFingers ?? 0) };
      if (stack && domains.length > 0) {
        cells.push(...stackCells(i, j, stack, overlap, domains));
      } else if (domains.length > 0) {
        // Of a crossed joint, only the stretches long enough for three fingers
        // half a board wide are narrowed; a sliver between two crossing panels
        // stays plain.
        const sliver = ([s0, s1]: [number, number]) => s1 - s0 < 1.5 * Math.max(a.thickness, b.thickness);
        const tiny = (d: [number, number]) => crossed && sliver(d);
        const skirt = (d: [number, number]) => interior && !crossed && plainAlone(d) && !sliver(d);
        const groups: [[number, number][], JointSettings][] = [
          [domains.filter((d) => !tiny(d) && !skirt(d)), jointSettings],
          [domains.filter(skirt), skirtSettings],
          [domains.filter(tiny), settings],
        ];
        for (const [part, use] of groups) if (part.length) cells.push(...JOINT_STRATEGIES[type]({
          a, b, overlap, dir, domains: part, spec,
          // A hole splits the joint into stretches that may be short; each one
          // still gets a finger of each panel, so a divider behind a handle is
          // held above the handle as well as below it.
          // A skipped stretch splits a joint the same way.
          settings: use,
          // A finger made long has nowhere to go but empty space: it stops at
          // the corner blocks of this joint, at any panel standing nearby, and
          // at what either panel gives up of its own accord - a hole, or the
          // corner a lift-off lid needs. Growing into that would only saw the
          // finger off on the way out, and leave the lid no room to slide on.
          keepOut: [
            ...here.map((c) => c.prism),
            ...voids[i],
            ...voids[j],
            ...slabs.filter((_, k) => k !== i && k !== j && boxesTouch(prismCuboid(slabs[k]), prismCuboid(overlap))),
          ],
          outward: { a: outward(j, i), b: outward(i, j) },
        }));
      }
      if (type === "finger") {
        // A hole splits a joint into short stretches that may well take one
        // finger each; that is the hole's doing, not a joint too short to hold.
        const whole = gaps.length || skips.length ? subtractIntervals(prismSpan(overlap, dir), cornerSpans) : domains;
        // A panel standing across the joint (a rail through two walls' corner)
        // cuts it into stretches; a short one between two such panels is
        // simply plain. The joint holds as long as some stretch is fingered.
        const plain = ([s0, s1]: [number, number]) => fingerCount(s1 - s0, fw, crossed || interior ? skirtSettings.minFingers : settings.minFingers) === 1;
        if (whole.length > 1 && (here.length > 2 || interior) ? whole.every(plain) : whole.some(plain)) {
          warnings.push({ code: "noFingers", panels: [a.id, b.id] });
        }
      }
    }

  const parts: Part[] = panels.map((p, idx) => {
    const fingers: Vec2[][] = [];
    const cuts: Vec2[][] = [];
    for (const c of cells) {
      if (!boxesTouch(prismCuboid(c.prism), boxes[idx])) continue;
      if (!intersectPrisms(c.prism, slabs[idx])) continue;
      (c.owner === p.id ? fingers : cuts).push(cellOutline(c.prism, p));
    }
    const regions = assembleRegion(baseOutline(p), fingers, [...cuts, ...(p.cutouts ?? [])]);
    const pw: AssemblyWarning[] = [];
    if (regions.length === 0) pw.push({ code: "empty", panels: [p.id] });
    if (regions.length > 1) pw.push({ code: "pieces", panels: [p.id], count: regions.length });
    for (const c of cells) {
      // A corner is one panel's whole corner, not a finger, so its size says
      // nothing about the finger width.
      if (c.owner !== p.id || c.corner) continue;
      const b = loopBounds(cellOutline(c.prism, p));
      const len = Math.min(b.x1 - b.x0, b.y1 - b.y0);
      // A finger exactly half a board wide is fine; one a rounding error under it too.
      if (len < p.thickness * 0.5 - 1e-6) {
        pw.push({ code: "shortFingers", panels: [p.id] });
        break;
      }
    }
    return { panel: p, regions, warnings: pw };
  });

  return { parts, joints, cells, warnings: [...warnings, ...clashes(cells), ...parts.flatMap((p) => p.warnings)] };
}

/**
 * Cells that reach beyond their own joint - long fingers, corners - must not
 * grow into another panel's material. Only those can collide, so that is all
 * that gets compared.
 */
function clashes(cells: Cell[]): AssemblyWarning[] {
  const out: AssemblyWarning[] = [];
  const wide = cells.filter((c) => c.long || c.corner);
  if (wide.length === 0) return out;
  const boxes = wide.map((c) => prismCuboid(c.prism));
  const rest = cells.filter((c) => !c.long && !c.corner);
  const others = [...wide, ...rest];
  for (let i = 0; i < wide.length; i++)
    for (const other of others) {
      const a = wide[i];
      if (a === other || a.owner === other.owner) continue;
      if (!boxesTouch(boxes[i], prismCuboid(other.prism))) continue;
      const both = intersectPrisms(a.prism, other.prism);
      if (both && prismVolume(both) > 1e-3) warningsOnce(out, "fingerClash", a.owner, other.owner);
    }
  return out;
}

function warningsOnce(out: AssemblyWarning[], code: "fingerClash", a: string, b: string): void {
  if (!out.some((w) => w.code === code && w.panels.includes(a) && w.panels.includes(b))) {
    out.push({ code, panels: [a, b] });
  }
}
