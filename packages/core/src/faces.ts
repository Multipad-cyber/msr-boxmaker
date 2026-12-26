// The outside face of a panel and its 2D "face coordinates".
//
// Face coordinates (a, b) are the panel's (u, v) coordinates, with u flipped
// where needed so that (a, b) reads naturally when you look at the panel
// from outside: a to the right, b up. Artwork placed in face coordinates is
// therefore never mirrored, and a part drawn in face coordinates lies in the
// cut file with its outside facing up.

import { type Panel, type PanelFace, type Part, localToWorld, worldToLocal } from "./assembly.js";
import { type Rect, type Region, type Vec2, type Vec3, rectLoop, subtractRegions } from "./geometry.js";

/** Whether face coordinates flip the panel's u axis. */
export function faceFlip(p: Panel): boolean {
  if (!p.outside) return false;
  // (u, v) is right-handed around +normal for normals x and z, left-handed for y.
  const handed = p.normal === 1 ? -1 : 1;
  return handed * p.outside < 0;
}

export function uvToFace(p: Panel, [u, v]: Vec2): Vec2 {
  return faceFlip(p) ? [-u, v] : [u, v];
}

/** The inverse of uvToFace (the flip is its own inverse). */
export const faceToUv = uvToFace;

export function regionsToFace(p: Panel, regions: Region[]): Region[] {
  if (!faceFlip(p)) return regions;
  // Flipping mirrors the loops; reverse them to keep material on the left.
  const flip = (l: Vec2[]) => l.map(([u, v]) => [-u, v] as Vec2).reverse();
  return regions.map((r) => ({ outer: flip(r.outer), holes: r.holes.map(flip) }));
}

/** The panel's rectangle in face coordinates. */
export function faceRect(p: Panel): Rect {
  const [u0, u1] = p.uRange;
  return faceFlip(p)
    ? { x0: -u1, y0: p.vRange[0], x1: -u0, y1: p.vRange[1] }
    : { x0: u0, y0: p.vRange[0], x1: u1, y1: p.vRange[1] };
}

/** Coordinate of the outside surface along the panel's normal. */
export function outerPlane(p: Panel): number {
  return p.outside === 1 ? p.offset + p.thickness : p.offset;
}

/** 3D point on the outside surface, optionally lifted off it (mm). */
export function faceToWorld(p: Panel, f: Vec2, lift = 0): Vec3 {
  const [u, v] = faceToUv(p, f);
  return localToWorld(p, u, v, outerPlane(p) + (p.outside ?? 1) * lift);
}

/** Face coordinates of a 3D point on (or near) the panel's outside surface. */
export function worldToFace(p: Panel, w: Vec3): Vec2 {
  const [u, v] = worldToLocal(p, w);
  return uvToFace(p, [u, v]);
}

// ------------------------------------------------ flat faces of a bent panel

/** A face's own (u, v) on the bent panel it is a stretch of. */
export function faceUvToPart(f: PanelFace, [u, v]: Vec2): Vec2 {
  return [f.mirror ? f.shift - u : f.shift + u, v];
}

/** The bent panel's (u, v) on one of its faces. */
export function partUvToFace(f: PanelFace, [u, v]: Vec2): Vec2 {
  return [f.mirror ? f.shift - u : u - f.shift, v];
}

/**
 * The parts as their outsides are seen: every part, and for a bent one each of
 * its flat faces as a part of its own, with the material that stretch of it
 * has. Those are what openings and engravings are placed on.
 */
export function withFaces(parts: Part[]): Part[] {
  return parts.flatMap((part) => [part, ...(part.panel.faces ?? []).map((f) => facePart(part, f))]);
}

/** One flat face of a bent part, as a part: its stretch of the material, in its own (u, v). */
export function facePart(part: Part, f: PanelFace): Part {
  const map = (l: Vec2[]) => {
    const out = l.map((q) => partUvToFace(f, q));
    return f.mirror ? out.reverse() : out;
  };
  const mapped = part.regions.map((r) => ({ outer: map(r.outer), holes: r.holes.map(map) }));
  const [u0, u1] = f.panel.uRange;
  const v0 = Math.min(f.panel.vRange[0], part.panel.vRange[0]) - 1;
  const v1 = Math.max(f.panel.vRange[1], part.panel.vRange[1]) + 1;
  const far = Math.abs(u0) + Math.abs(u1) + 1e4;
  const beside: Region[] = [
    { outer: rectLoop({ x0: -far, y0: v0, x1: u0, y1: v1 }), holes: [] },
    { outer: rectLoop({ x0: u1, y0: v0, x1: far, y1: v1 }), holes: [] },
  ];
  return { panel: f.panel, regions: subtractRegions(mapped, beside), warnings: [] };
}

/**
 * The panel an outside point belongs to, for placing something on it. A flat
 * panel is itself; a bent one is whichever of its flat faces the point lies
 * on, and nothing where it bends: what is drawn flat there would come out
 * crooked.
 */
export function placeablePanel(p: Panel, w: Vec3): Panel | null {
  if (!p.bend?.length) return p;
  let best: { panel: Panel; d: number } | null = null;
  for (const f of p.faces ?? []) {
    const [u, , n] = worldToLocal(f.panel, w);
    const [u0, u1] = f.panel.uRange;
    if (u < u0 - 1e-6 || u > u1 + 1e-6) continue;
    const d = Math.abs(n - outerPlane(f.panel));
    if (d < f.panel.thickness + 1 && (!best || d < best.d)) best = { panel: f.panel, d };
  }
  return best?.panel ?? null;
}
