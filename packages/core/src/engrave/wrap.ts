// Mapping artwork onto the outside of the box, across edges.
//
// Each panel's outside is a flat face with face coordinates (a, b) that read
// naturally from outside. Faces that share an edge are hinged: to continue
// artwork across the edge, the neighbour is unfolded into the plane of the
// face the artwork is anchored on, like flattening a box into its net. Each
// face then gets its piece of the artwork by a rotation plus translation,
// so artwork keeps its size and shape across edges.

import type { Panel, Part } from "../assembly.js";
import type { Engraving, PartMarks } from "../engraving.js";
import { panelAxes } from "../assembly.js";
import { faceRect, outerPlane, regionsToFace, withFaces, worldToFace } from "../faces.js";
import { type Rect, type Vec2, type Vec3, clipLines, intersectLoops, loopBounds, pointInLoop, subtractFromRegions } from "../geometry.js";
import { type Affine, IDENTITY, angleOf, apply, compose, invert, rotate, scale, translate } from "./affine.js";
import { decodePath } from "./codec.js";

export interface OuterFace {
  panel: Panel;
  part: Part;
  rect: Rect;
}

/**
 * The flat outsides artwork can go on. A bent part has none of its own - what
 * is drawn flat on it would come out crooked - but its flat stretches are
 * faces of their own (see `withFaces`).
 */
export function outerFaces(parts: Part[]): OuterFace[] {
  return withFaces(parts)
    .filter((p) => p.panel.outside && !p.panel.bend?.length && p.regions.length > 0)
    .map((part) => ({ panel: part.panel, part, rect: faceRect(part.panel) }));
}

/** The face as a flat box in 3D. */
function faceBox(f: OuterFace): { min: Vec3; max: Vec3 } {
  const p = f.panel;
  const [u, v] = panelAxes(p.normal);
  const min: Vec3 = [0, 0, 0], max: Vec3 = [0, 0, 0];
  min[p.normal] = max[p.normal] = outerPlane(p);
  min[u] = p.uRange[0]; max[u] = p.uRange[1];
  min[v] = p.vRange[0]; max[v] = p.vRange[1];
  return { min, max };
}

const TOL = 1e-6;

/** The edge two faces share, as its two end points, or null. */
export function sharedEdge(f: OuterFace, g: OuterFace): [Vec3, Vec3] | null {
  if (f.panel.normal === g.panel.normal) return null;
  // Faces turned by an angle meet along a line that is not a side of either
  // face, so there is nothing to unfold across yet: artwork stays on its own
  // face. Placement on such a face still works (see faceToWorld).
  if (f.panel.yaw || g.panel.yaw) return null;
  const a = faceBox(f), b = faceBox(g);
  const lo: Vec3 = [0, 0, 0], hi: Vec3 = [0, 0, 0];
  let long = -1;
  for (let i = 0; i < 3; i++) {
    lo[i] = Math.max(a.min[i], b.min[i]);
    hi[i] = Math.min(a.max[i], b.max[i]);
    if (hi[i] - lo[i] < -TOL) return null;
    if (hi[i] - lo[i] > TOL) {
      if (long !== -1) return null;
      long = i;
    }
  }
  if (long === -1) return null;
  const end: Vec3 = [...lo];
  end[long] = hi[long];
  return [lo, end];
}

/** Maps g's face coordinates into f's, with g unfolded across their shared edge. */
function hinge(f: OuterFace, g: OuterFace, [p, q]: [Vec3, Vec3]): Affine {
  const pf = worldToFace(f.panel, p), qf = worldToFace(f.panel, q);
  const pg = worldToFace(g.panel, p), qg = worldToFace(g.panel, q);
  const deg = ((Math.atan2(qf[1] - pf[1], qf[0] - pf[0]) - Math.atan2(qg[1] - pg[1], qg[0] - pg[0])) * 180) / Math.PI;
  return compose(translate(pf[0], pf[1]), compose(rotate(deg), translate(-pg[0], -pg[1])));
}

/** One way artwork reaches a face. */
export interface Unfolded {
  face: number;
  /** Face coordinates to the anchor face's coordinates. */
  toAnchor: Affine;
}

/**
 * All routes from the anchor face to the others (only the anchor unless
 * `wrap`), breadth-first over shared edges. A face reached over several
 * edges at the same distance (e.g. the back, when artwork wraps around all
 * four walls) gets one route per edge; where they overlap, the first wins.
 */
export function unfold(faces: OuterFace[], anchor: number, wrap: boolean): Unfolded[] {
  const routes: Unfolded[] = [{ face: anchor, toAnchor: IDENTITY }];
  if (!wrap) return routes;
  const reached = new Set([anchor]);
  let frontier = routes;
  while (frontier.length > 0) {
    const next: Unfolded[] = [];
    for (const from of frontier)
      for (let j = 0; j < faces.length; j++) {
        if (reached.has(j)) continue;
        const edge = sharedEdge(faces[from.face], faces[j]);
        if (edge) next.push({ face: j, toAnchor: compose(from.toAnchor, hinge(faces[from.face], faces[j], edge)) });
      }
    for (const r of next) { reached.add(r.face); routes.push(r); }
    frontier = next;
  }
  return routes;
}

/** Artwork coordinates to the anchor face's coordinates. */
export function placement(e: Engraving): Affine {
  const s = e.size[0] > 0 ? e.width / e.size[0] : 1;
  return compose(translate(e.center[0], e.center[1]), compose(rotate(e.rotation), scale(e.mirror ? -s : s, s)));
}

export interface ArtworkRoute {
  panelId: string;
  /** Artwork coordinates to this face's coordinates. */
  transform: Affine;
  /** The artwork's bounding box on this face (a rotated rectangle). */
  footprint: Vec2[];
}

/** How the artwork reaches each face. */
export function artworkRoutes(parts: Part[], e: Engraving): ArtworkRoute[] {
  const faces = outerFaces(parts);
  const anchor = faces.findIndex((f) => f.panel.id === e.panel);
  if (anchor < 0) return [];
  const t = placement(e);
  const [w, h] = [e.size[0] / 2, e.size[1] / 2];
  const box: Vec2[] = [[-w, -h], [w, -h], [w, h], [-w, h]];
  return unfold(faces, anchor, e.wrap).map((u) => {
    const transform = compose(invert(u.toAnchor), t);
    return { panelId: faces[u.face].panel.id, transform, footprint: box.map((p) => apply(transform, p)) };
  });
}

const overlaps = (a: Rect, b: Rect) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;

/** What one engraving puts on each part, in face coordinates. Only material gets engraved. */
export function engravingMarks(parts: Part[], e: Engraving): Map<string, PartMarks> {
  const fill = decodePath(e.fill);
  const lines = decodePath(e.lines, true);
  const out = new Map<string, PartMarks>();
  if (fill.length === 0 && lines.length === 0) return out;
  const faces = new Map(outerFaces(parts).map((f) => [f.panel.id, f]));
  /** Per face, where earlier routes already put this artwork. */
  const covered = new Map<string, Vec2[][]>();
  for (const route of artworkRoutes(parts, e)) {
    const face = faces.get(route.panelId)!;
    if (!overlaps(loopBounds(route.footprint), face.rect)) continue;
    const m = route.transform;
    const fillHere = fill.map((l) => l.map((p) => apply(m, p)));
    const linesHere = lines.map((l) => l.map((p) => apply(m, p)));
    // Clip to the part itself (finger gaps, slots and cut-outs stay blank)
    // and leave out what an earlier route already engraved here.
    let regions = regionsToFace(face.panel, face.part.regions);
    const done = covered.get(route.panelId);
    if (done) regions = subtractFromRegions(regions, done);
    const material = regions.flatMap((r) => [r.outer, ...r.holes]);
    const marks: PartMarks = { fill: intersectLoops(fillHere, material), lines: clipLines(linesHere, material) };
    covered.set(route.panelId, [...(done ?? []), route.footprint]);
    if (marks.fill.length === 0 && marks.lines.length === 0) continue;
    const prev = out.get(route.panelId);
    out.set(route.panelId, prev ? { fill: [...prev.fill, ...marks.fill], lines: [...prev.lines, ...marks.lines] } : marks);
  }
  return out;
}

/** Marks of all engravings, grouped by panel id (ready for layoutToSvg). */
export function allMarks(parts: Part[], engravings: Engraving[]): Record<string, PartMarks[]> {
  const out: Record<string, PartMarks[]> = {};
  for (const e of engravings) for (const [id, m] of engravingMarks(parts, e)) (out[id] ??= []).push(m);
  return out;
}

/**
 * The same placement expressed relative to another face (for dragging across
 * edges). Faces not connected to the current anchor (e.g. lid vs body) keep
 * rotation and only switch panel. `near` picks the route when the face is
 * reached from several sides.
 */
export function reanchor(parts: Part[], e: Engraving, panelId: string, near?: Vec2): Engraving {
  if (panelId === e.panel) return e;
  const faces = outerFaces(parts);
  const from = faces.findIndex((f) => f.panel.id === e.panel);
  const to = faces.findIndex((f) => f.panel.id === panelId);
  if (to < 0) return e;
  const routes = from >= 0 ? unfold(faces, from, true).filter((u) => u.face === to) : [];
  // Several routes (face reached from two sides): take the one whose artwork is under `near`.
  const [w, h] = [e.size[0] / 2, e.size[1] / 2];
  const t = placement(e);
  const under = (u: Unfolded) => near && pointInLoop(near, ([[-w, -h], [w, -h], [w, h], [-w, h]] as Vec2[]).map((p) => apply(compose(invert(u.toAnchor), t), p)));
  const route = routes.find(under) ?? routes[0];
  if (!route) return { ...e, panel: panelId };
  const m = route.toAnchor;
  return { ...e, panel: panelId, center: apply(invert(m), e.center), rotation: normalizeDeg(e.rotation - angleOf(m)) };
}

/** Moves the engraving so artwork point `art` lies at `at` on panel `panelId`. */
export function placeAt(parts: Part[], e: Engraving, panelId: string, at: Vec2, art: Vec2): Engraving {
  const r = reanchor(parts, e, panelId, at);
  const s = r.size[0] > 0 ? r.width / r.size[0] : 1;
  const offset = apply(compose(rotate(r.rotation), scale(r.mirror ? -s : s, s)), art);
  return { ...r, center: [at[0] - offset[0], at[1] - offset[1]] };
}

/** Artwork coordinates of a point on a face, or null if the artwork doesn't reach it. */
export function artworkPointAt(parts: Part[], e: Engraving, panelId: string, at: Vec2): Vec2 | null {
  const routes = artworkRoutes(parts, e).filter((r) => r.panelId === panelId);
  const route = routes.find((r) => pointInLoop(at, r.footprint)) ?? routes[0];
  return route ? apply(invert(route.transform), at) : null;
}

function normalizeDeg(d: number): number {
  const r = ((d + 180) % 360 + 360) % 360 - 180;
  return Math.round(r * 1e6) / 1e6;
}
