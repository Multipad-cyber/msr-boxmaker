// Filling a panel with a pattern of holes.
//
// Where the holes may go is worked out from the panel as it will be cut, not
// from rules per feature: its outline with every joint, slot, handle and hinge
// already in it, shrunk by the margin, so the pattern keeps clear of each cut
// edge there is. Then a band round every other board that touches it - a
// divider, a raised bottom, a liner - is taken away too, since between the
// fingers of a joint a board just lies against the panel, with no cut to keep
// clear of. The pattern is drawn round the middle of what is left, turned as
// asked, and cut off at its edge, or keeps only its whole holes; a hole left
// too small to cut cleanly is dropped.

import type { Panel, Part } from "../assembly.js";
import { slabOf, worldToLocal } from "../assembly.js";
import { faceFlip, faceToUv, faceUvToPart, facePart } from "../faces.js";
import {
  type Rect, type Region, type Vec2, clipLines, convexHull, intersectLoops, intersectPrisms, loopBounds, offsetRegions, orientLoop,
  offsetRegionsRound, pointInRegion, regionArea, subtractRegions,
} from "../geometry.js";
import { type PatternArtwork, type PatternId, MAX_PATTERN_POINTS, cleanArtwork, patternDef, patternSettings, roundStep } from "./generators.js";
import { hash, rng } from "./random.js";

/** A pattern of holes over some panels. */
export interface PatternFill {
  id: string;
  /** The panels it fills, by id. */
  panels: string[];
  pattern: PatternId;
  /** Each pattern's own settings, kept per pattern so trying another loses nothing. */
  settings: Partial<Record<PatternId, Record<string, number>>>;
  /** Turn of the whole pattern, degrees, counter-clockwise as seen from outside. */
  rotation: number;
  /** Material kept clear round every cut edge and every board that touches the panel, mm. */
  margin: number;
  /**
   * Radius the area's corners are rounded to, mm, so the wood left round the
   * pattern frames it with soft corners; big enough, a long area is a pill.
   */
  corner?: number;
  /** Smallest hole worth cutting, mm across: anything narrower is left out. */
  minHole: number;
  /** At the edge of the area: holes cut off there, or only the holes that fit whole. */
  edge: "clip" | "whole";
  /** Another seed, another scatter of the same pattern. */
  seed: number;
  /** The uploaded drawing the `artwork` pattern tiles. */
  artwork?: PatternArtwork;
}

/** A band this wide round a board is too thin to hold anything: so little touches nothing. */
const TOUCH = 0.05;

/** Where on a panel a pattern may cut: what is left of it inside the margin, (u, v). */
export function patternArea(part: Part, others: Part[], margin: number, corner = 0): Region[] {
  let area = offsetRegions(part.regions, -margin);
  if (area.length === 0) return area;
  // A board touching the panel: where its slab meets the panel's (grown by a
  // hair, so a board lying flat against it counts), seen square on.
  const own: Panel = { ...part.panel, offset: part.panel.offset - TOUCH, thickness: part.panel.thickness + 2 * TOUCH };
  const slab = slabOf(own);
  const bands: Region[] = [];
  for (const q of others) {
    if (q === part) continue;
    const meet = intersectPrisms(slab, slabOf(q.panel));
    if (!meet) continue;
    const corners = meet.poly.flatMap(([x, y]) => meet.z.map((z) => worldToLocal(part.panel, [x, y, z])));
    const hull = convexHull(corners.map(([u, v]): Vec2 => [u, v]));
    if (hull.length < 3) continue;
    bands.push({ outer: orientLoop(hull, true), holes: [] });
  }
  if (bands.length) area = subtractRegions(area, offsetRegions(bands, margin));
  // Shrunk by the radius and grown back round: every corner that juts into
  // the area is rounded off, and nothing of it reaches past where it was.
  if (corner > 0 && area.length) area = offsetRegionsRound(offsetRegions(area, -corner), corner, roundStep(corner));
  return area;
}

/** Drawn patterns, most recent last: turning, the margin or the box's size then need no new drawing. */
interface Drawing { holes: Region[]; lines: Vec2[][] }
const DRAWN = new Map<string, Drawing>();
const DRAWN_KEEP = 48;

/**
 * A pattern drawn for a panel, big enough for a square of half-side `r`. The
 * square is drawn in steps of 20 mm, so a box resized a little draws nothing anew.
 */
function drawn(fill: PatternFill, panelId: string, r: number): Drawing | "dense" {
  const reach = Math.ceil(r / 20) * 20;
  const settings = patternSettings(fill.pattern, fill.settings[fill.pattern]);
  const art = fill.pattern === "artwork" ? cleanArtwork(fill.artwork) ?? undefined : undefined;
  const def = patternDef(fill.pattern);
  // Too fine for the panel: nothing is drawn rather than the page stalling.
  if (def.cost({ r: reach, settings, random: Math.random, artwork: art }) > MAX_PATTERN_POINTS) return "dense";
  const key = JSON.stringify([fill.pattern, settings, fill.seed, panelId, reach, art ? hash(art.fill + "|" + art.lines) : 0, art?.size]);
  const hit = DRAWN.get(key);
  if (hit) {
    DRAWN.delete(key);
    DRAWN.set(key, hit);
    return hit;
  }
  const context = () => ({ r: reach, settings, random: rng((fill.seed >>> 0) ^ hash(panelId)), artwork: art });
  const drawing = { holes: def.draw(context()), lines: def.engrave?.(context()) ?? [] };
  DRAWN.set(key, drawing);
  if (DRAWN.size > DRAWN_KEEP) DRAWN.delete(DRAWN.keys().next().value!);
  return drawing;
}

/** A pattern on a panel: drawn, turned, centred on the area, and cut to it. */
function patternOn(fill: PatternFill, panel: Panel, area: Region[]): Drawing | "dense" {
  if (area.length === 0) return { holes: [], lines: [] };
  const pts = area.flatMap((r) => r.outer);
  const b = loopBounds(pts);
  const flip = faceFlip(panel);
  // The pattern is laid out as the panel is seen from outside: its frame's x
  // runs along the face, which is the panel's u turned round when flipped.
  const [cu, cv] = [(b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2];
  const r = Math.hypot(b.x1 - b.x0, b.y1 - b.y0) / 2 + 1;
  const drawing = drawn(fill, panel.id, r);
  if (drawing === "dense") return drawing;
  const a = (fill.rotation * Math.PI) / 180;
  const [c, s] = [Math.cos(a), Math.sin(a)];
  const place = (l: Vec2[]): Vec2[] => {
    const out = l.map(([x, y]): Vec2 => {
      const [fx, fy] = [x * c - y * s, x * s + y * c];
      return [cu + (flip ? -fx : fx), cv + fy];
    });
    return flip ? out.reverse() : out;
  };
  // Only what can reach the area at all, before any clipping.
  const near = drawing.holes
    .map((sh) => ({ outer: place(sh.outer), holes: sh.holes.map(place) }))
    .filter((sh) => {
      const o = loopBounds(sh.outer);
      return o.x1 > b.x0 && o.x0 < b.x1 && o.y1 > b.y0 && o.y0 < b.y1;
    });
  const areaLoops = area.flatMap((rg) => [rg.outer, ...rg.holes]);
  let holes: Region[];
  if (fill.edge === "whole") {
    holes = near.filter((sh) =>
      sh.outer.every((p) => area.some((rg) => pointInRegion(p, rg)))
      && !area.some((rg) => rg.holes.some((h) => h.some((p) => pointInRegion(p, sh)))));
  } else {
    holes = intersectLoops(near.flatMap((sh) => [sh.outer, ...sh.holes]), areaLoops);
  }
  holes = keepCuttable(holes, fill.minHole);
  if (drawing.lines.length === 0) return { holes, lines: [] };
  let lines = clipLines(drawing.lines.map((l) => l.map(([x, y]) => place([[x, y]])[0])), areaLoops);
  if (fill.edge === "whole") {
    // Only the lines between two holes that are there: no arm ends in plain wood.
    const cell = (x: number, y: number) => `${Math.round(x * 10)},${Math.round(y * 10)}`;
    const corners = new Set(holes.flatMap((h) => h.outer.map(([x, y]) => cell(x, y))));
    const meets = ([x, y]: Vec2) => [-0.1, 0, 0.1].some((dx) => [-0.1, 0, 0.1].some((dy) => corners.has(cell(x + dx, y + dy))));
    lines = lines.filter((l) => meets(l[0]) && meets(l[l.length - 1]));
  }
  const settings = patternSettings(fill.pattern, fill.settings[fill.pattern]);
  if (settings.frame === 0) lines.push(...areaLoops.map((l) => [...l, l[0]]));
  return { holes, lines };
}

/** A made-to-measure pattern on a panel: one in the largest rectangle of each part of the area. */
function patternFitted(fill: PatternFill, panel: Panel, area: Region[]): Drawing | "dense" {
  const def = patternDef(fill.pattern), settings = patternSettings(fill.pattern, fill.settings[fill.pattern]);
  const out: Drawing = { holes: [], lines: [] };
  const flip = faceFlip(panel);
  for (const region of area) {
    const b = largestRect(region);
    // Not a hundredth of a mm matters, and the same size again is not drawn again.
    const [w, h] = b ? [b.x1 - b.x0, b.y1 - b.y0].map((l) => Math.floor(l * 100) / 100) : [0, 0];
    if (!b || Math.min(w, h) < MIN_FITTED) continue;
    if (def.cost({ r: Math.max(w, h) / 2, settings, random: Math.random }) > MAX_PATTERN_POINTS) return "dense";
    const key = JSON.stringify([fill.pattern, settings, w, h]);
    const d = DRAWN.get(key) ?? def.fit!({ w, h, settings });
    DRAWN.delete(key);
    DRAWN.set(key, d);
    if (DRAWN.size > DRAWN_KEEP) DRAWN.delete(DRAWN.keys().next().value!);
    const [cu, cv] = [(b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2];
    const place = (l: Vec2[]): Vec2[] => l.map(([x, y]) => [cu + (flip ? -x : x), cv + y]);
    const loop = (l: Vec2[]) => (flip ? place(l).reverse() : place(l));
    out.holes.push(...keepCuttable(d.holes.map((sh) => ({ outer: loop(sh.outer), holes: sh.holes.map(loop) })), fill.minHole));
    out.lines.push(...d.lines.map(place));
  }
  return out;
}

/** Smallest side a made-to-measure pattern is worth fitting into, mm. */
const MIN_FITTED = 15;

/**
 * The largest upright rectangle in a region: over a grid through all its
 * corners, and some lines between for slanted and round edges, the largest
 * block of cells that lie inside.
 */
export function largestRect(region: Region): Rect | null {
  const loops = [region.outer, ...region.holes], b = loopBounds(region.outer), between = 40;
  const grid = (axis: 0 | 1, lo: number, hi: number) =>
    [...loops.flatMap((l) => l.map((p) => p[axis])), ...Array.from({ length: between + 1 }, (_, i) => lo + ((hi - lo) * i) / between)]
      .sort((p, q) => p - q).filter((v, i, l) => i === 0 || v - l[i - 1] > 1e-3);
  const xs = grid(0, b.x0, b.x1), ys = grid(1, b.y0, b.y1), hair = 4e-4;
  // Where a level line runs inside the region, as pairs of x.
  const inside = (y: number) => {
    const at = loops.flatMap((l) => l.flatMap(([x0, y0], i) => {
      const [x1, y1] = l[(i + 1) % l.length];
      return y0 > y !== y1 > y ? [x0 + ((y - y0) / (y1 - y0)) * (x1 - x0)] : [];
    })).sort((p, q) => p - q);
    return (x0: number, x1: number) => {
      for (let i = 0; i + 1 < at.length; i += 2) if (at[i] <= x0 && x1 <= at[i + 1]) return true;
      return false;
    };
  };
  let best: Rect | null = null, most = 0;
  /** For each column, the y its unbroken run of inside cells starts at. */
  const start: number[] = xs.map(() => NaN);
  for (let j = 0; j + 1 < ys.length; j++) {
    // With every corner on the grid, a cell crossed by an edge has a corner outside.
    const [low, high] = [inside(ys[j] + hair), inside(ys[j + 1] - hair)];
    for (let i = 0; i + 1 < xs.length; i++) {
      const [x0, x1] = [xs[i] + hair, xs[i + 1] - hair];
      if (!(low(x0, x1) && high(x0, x1))) start[i] = NaN;
      else if (Number.isNaN(start[i])) start[i] = ys[j];
    }
    for (let i = 0; i + 1 < xs.length; i++) {
      let y0 = start[i];
      for (let k = i; k + 1 < xs.length && !Number.isNaN(start[k]); k++) {
        y0 = Math.max(y0, start[k]);
        const size = (xs[k + 1] - xs[i]) * (ys[j + 1] - y0);
        if (size > most + 1e-6) { most = size; best = { x0: xs[i], x1: xs[k + 1], y0, y1: ys[j + 1] }; }
      }
    }
  }
  return best;
}

/** Holes big enough to cut: wider than `least` somewhere, so a laser makes a clean hole of them. */
function keepCuttable(holes: Region[], least: number): Region[] {
  if (!(least > 0)) return holes;
  const smallest = (Math.PI * least * least) / 4;
  return holes.filter((h) => regionArea(h) >= smallest && offsetRegions([h], -least / 2).length > 0);
}

/**
 * Cuts each fill's holes into the panels it names, of those `fillable` lets
 * through. A bent panel takes them on its flat faces, each named as a wall of
 * its own, and never where it bends. A panel the holes break into pieces says so.
 */
export function applyPatterns(fills: PatternFill[], parts: Part[], fillable: (p: Part) => boolean): void {
  for (const fill of fills) cutInto(fill.panels, parts, fillable, (part, others, owner) => patternFor(fill, part, others, owner));
}

/**
 * Cuts holes, given in the panel's face coordinates, into a finished panel:
 * whatever of them keeps `margin` from its edges, its joints and the boards
 * touching it.
 */
export function cutLoops(id: string, loops: Vec2[][], margin: number, parts: Part[], fillable: (p: Part) => boolean): void {
  cutInto([id], parts, fillable, (part, others) => {
    const area = patternArea(part, others, margin).flatMap((r) => [r.outer, ...r.holes]);
    if (area.length === 0) return null;
    const holes = keepCuttable(intersectLoops(loops.map((l) => orientLoop(l.map((q) => faceToUv(part.panel, q)), true)), area), LEAST_CUT);
    return holes.length ? { holes, lines: [] } : null;
  });
}

/** Narrowest hole left where an opening is cut off at a joint, mm. */
const LEAST_CUT = 0.5;

/** Cuts what `draw` gives into each of these panels, or into the flat faces of a bent one so named. */
function cutInto(
  ids: string[], parts: Part[], fillable: (p: Part) => boolean, draw: (part: Part, others: Part[], owner: Part) => Drawing | null,
): void {
  for (const part of parts) {
    if (fillable(part)) {
      if (!ids.includes(part.panel.id)) continue;
      const d = draw(part, parts, part);
      if (d) cutPattern(part, d);
      continue;
    }
    for (const f of part.panel.faces ?? []) {
      if (!ids.includes(f.panel.id)) continue;
      const face = facePart(part, f);
      if (!fillable(face)) continue;
      // The strip itself is not a board touching its own face.
      const d = draw(face, parts.filter((q) => q !== part), part);
      if (!d) continue;
      const back = (l: Vec2[]) => {
        const out = l.map((q) => faceUvToPart(f, q));
        return f.mirror ? out.reverse() : out;
      };
      cutPattern(part, { holes: d.holes.map((h) => ({ outer: back(h.outer), holes: h.holes.map(back) })), lines: d.lines.map(back) });
    }
  }
}

/** A fill on a panel, or null: where nothing fits, or with a warning on `owner` when it is too fine to draw. */
function patternFor(fill: PatternFill, part: Part, others: Part[], owner = part): Drawing | null {
  const fitted = patternDef(fill.pattern).fit !== undefined;
  const area = patternArea(part, others, fill.margin, fitted ? 0 : fill.corner ?? 0);
  const d = fitted ? patternFitted(fill, part.panel, area) : patternOn(fill, part.panel, area);
  if (d === "dense") {
    if (!owner.warnings.some((w) => w.code === "patternDense")) owner.warnings.push({ code: "patternDense", panels: [owner.panel.id] });
    return null;
  }
  return d.holes.length ? d : null;
}

function cutPattern(part: Part, { holes, lines }: Drawing): void {
  part.regions = subtractRegions(part.regions, holes).filter((r) => regionArea(r) > 1e-6);
  if (part.regions.length > 1 && !part.warnings.some((w) => w.code === "pieces")) {
    part.warnings.push({ code: "pieces", panels: [part.panel.id], count: part.regions.length });
  }
  if (lines.length) {
    // Only on wood: a line along a hole's edge would just burn the edge twice.
    const wood = offsetRegions(part.regions, -0.03).flatMap((r) => [r.outer, ...r.holes]);
    part.engraved = [...(part.engraved ?? []), ...clipLines(lines, wood)];
  }
}
