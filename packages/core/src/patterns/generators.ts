// The patterns a wall can be filled with. Each one draws its holes around the
// origin, filling the square [-r, r]², in the pattern's own frame: the fill
// turns, centres and clips them onto the panel. A pattern says which settings
// it has, so the editor can offer them without knowing the pattern.

import {
  type Region, type Vec2, circleLoop, offsetRegions, offsetRegionsRound, orientLoop, pointInLoop, roundedRectLoop, unionLoops,
} from "../geometry.js";
import { decodePath } from "../engrave/codec.js";
import { relax, scatter, voronoiCells } from "./voronoi.js";
import {
  type PatternArtwork, type PatternDef, type PatternId, count, holesOf, mm, pct, span,
} from "./kit.js";
import { arcs, bursts, cubes, flames, grain, lattice, mixedLattice, stars } from "./ornaments.js";
import { braid } from "./braid.js";
import { triweave } from "./triweave.js";
import { waves } from "./waves.js";

export * from "./kit.js";

/** Most path data a drawing may carry, characters: a few MB, enough for any cutting pattern. */
export const MAX_ARTWORK_CHARS = 4_000_000;
/** Most points a drawing may have, so tiling it cannot stall the page. */
export const MAX_ARTWORK_POINTS = 200_000;
/** Largest a drawing may be, mm across. */
const MAX_ARTWORK_SIZE = 5000;

/** Path data as the import writes it: M, L, Z and numbers, nothing else. */
const PATH_DATA = /^[MLZmlz0-9eE.+\-\s,]*$/;

/**
 * A drawing to tile with, checked: from an upload, a shared link or a saved
 * design alike, it is only path data and a size within bounds, or nothing.
 */
export function cleanArtwork(a: unknown): PatternArtwork | null {
  if (!a || typeof a !== "object") return null;
  const o = a as Record<string, unknown>;
  const fill = typeof o.fill === "string" ? o.fill : "";
  const lines = typeof o.lines === "string" ? o.lines : "";
  if (fill.length + lines.length > MAX_ARTWORK_CHARS || !PATH_DATA.test(fill) || !PATH_DATA.test(lines)) return null;
  const size = Array.isArray(o.size) ? o.size.map(Number) : [];
  if (size.length !== 2 || !size.every((v) => Number.isFinite(v) && v > 0 && v <= MAX_ARTWORK_SIZE)) return null;
  const points = (fill.match(/[MLml]/g)?.length ?? 0) + (lines.match(/[MLml]/g)?.length ?? 0);
  if (points === 0 || points > MAX_ARTWORK_POINTS) return null;
  // The name is only ever shown as text; still, no control characters and not too long.
  const name = (typeof o.name === "string" ? o.name : "").replace(/[\u0000-\u001f\u007f]/g, "").slice(0, 120);
  return { name, fill, lines, size: [size[0], size[1]] };
}

/**
 * The holes of a drawing: its filled areas and its closed outlines. A cutting
 * file is a sheet with holes drawn in it - often a whole panel, outline and
 * all - so a shape with holes in it is a sheet, and its holes are what is cut;
 * a shape on its own is a hole itself. Whatever lies in a hole would fall out
 * with it, so it is just part of the hole.
 */
export function artworkShapes(art: PatternArtwork): Region[] {
  const finite = (ls: Vec2[][]) => ls.filter((l) => l.every(([x, y]) => Number.isFinite(x) && Number.isFinite(y)));
  const closed = finite(decodePath(art.lines)).filter((l) => {
    const [a, b] = [l[0], l[l.length - 1]];
    return l.length > 3 && Math.hypot(a[0] - b[0], a[1] - b[1]) < 0.05;
  });
  // Each on its own first, even-odd, then together: a shape both filled and
  // stroked is one shape, not two that cancel.
  const loops = (rs: Region[]) => rs.flatMap((r) => [r.outer, ...r.holes]);
  const shapes = unionLoops([...loops(unionLoops(finite(decodePath(art.fill)), true)), ...loops(unionLoops(closed, true))]);
  const sheetHoles = shapes.flatMap((r) => r.holes);
  const inHole = (r: Region) => sheetHoles.some((h) => pointInLoop(r.outer[0], h));
  return shapes.flatMap((r): Region[] =>
    r.holes.length > 0 ? r.holes.map((h) => ({ outer: orientLoop(h, true), holes: [] }))
      : inHole(r) ? [] : [r]);
}

// ---------------------------------------------------------------- cells

/**
 * Irregular cells, like cracked mud or a giraffe's coat: points scattered
 * over the square, each one's Voronoi cell a hole. Evened out, the cells come
 * close to a honeycomb; a gradient makes them grow towards one side, and a
 * stretch draws them out sideways, like leaves.
 */
const cells: PatternDef = {
  id: "cells",
  cost: ({ r, settings: s }) => ((2 * r + 4 * s.size) ** 2 / (s.size * s.size * Math.max(0.15, 1 - Math.abs(s.gradient) / 100) ** 2)) * 40,
  settings: [mm("size", 16, 5, 80), mm("bar", 3, 1, 15), mm("round", 2, 0, 15), count("even", 2, 0, 6), pct("gradient", 0, -90, 90), pct("stretch", 100, 100, 400, 10)],
  draw({ r, settings: s, random }) {
    const k = s.stretch / 100;
    // Points are spread in a frame squeezed sideways by the stretch, and drawn
    // out again with their cells.
    const base = s.size / Math.sqrt(k);
    const g = s.gradient / 100;
    const spacing = ([, y]: Vec2) => base * Math.max(0.15, 1 + g * (y / r));
    const reach = r + 2 * s.size;
    let pts = scatter(reach, spacing, random, base * Math.max(0.15, 1 - Math.abs(g)));
    pts = relax(pts, reach, s.even);
    const tiles = voronoiCells(pts, reach)
      .map((poly) => poly.map(([x, y]): Vec2 => [x * k, y]))
      .filter((poly) => poly.length >= 3 && poly.some(([x, y]) => Math.abs(x) < r + s.size && Math.abs(y) < r + s.size));
    return holesOf(tiles, s.bar, s.round);
  },
};

// ---------------------------------------------------------------- bars

/**
 * Columns of bars, one above the other, their length rising and falling in a
 * wave that runs up the column a little later in each column than the last.
 * Their ends are round, or pointed like a lozenge.
 */
const bars: PatternDef = {
  id: "bars",
  cost: ({ r, settings: s }) => ((2 * r) / s.pitch + 3) * ((2 * r) / (s.column + s.gap) + 3) * 20,
  settings: [
    mm("bar", 5, 1, 30), mm("pitch", 10, 3, 60), mm("column", 40, 10, 200, 1), mm("gap", 6, 2, 50),
    pct("vary", 60, 0, 100), count("waves", 1.5, 0, 8, 0.5), pct("shift", 25, 0, 100), pct("point", 0, 0, 100),
  ],
  draw({ r, settings: s, random }) {
    const out: Vec2[][] = [];
    const h = Math.min(s.bar, s.pitch - 1);
    const step = s.column + s.gap;
    const phase = random();
    for (const c of span(Math.floor(-r / step) - 1, Math.ceil(r / step) + 1))
      for (const j of span(Math.floor(-r / s.pitch) - 1, Math.ceil(r / s.pitch) + 1)) {
        const y = j * s.pitch, x = c * step;
        const wave = 0.5 + 0.5 * Math.sin(2 * Math.PI * (s.waves * (y + r) / (2 * r) + (c * s.shift) / 100 + phase));
        const length = s.column * (1 - (s.vary / 100) * wave);
        if (length < h) continue;
        const [x0, x1, y0, y1] = [x - length / 2, x + length / 2, y - h / 2, y + h / 2];
        const tip = (s.point / 100) * Math.min(length / 2, 2 * h);
        out.push(tip > 0.01
          ? [[x0, y], [x0 + tip, y0], [x1 - tip, y0], [x1, y], [x1 - tip, y1], [x0 + tip, y1]]
          : roundedRectLoop({ x0, y0, x1, y1 }, h / 2));
      }
    return out.map((l) => ({ outer: orientLoop(l, true), holes: [] }));
  },
};

// ---------------------------------------------------------------- tilings

/** Triangles, pointing up and down by turns, with rounded corners. */
const triangles: PatternDef = {
  id: "triangles",
  cost: ({ r, settings: s }) => ((2 * r) / s.size + 3) ** 2 * 2 * (3 + (s.round > 0 ? 40 : 0)),
  settings: [mm("size", 40, 10, 150, 1), mm("bar", 4, 1, 20), mm("round", 4, 0, 30)],
  draw({ r, settings: s }) {
    const h = (s.size * Math.sqrt(3)) / 2;
    const tiles: Vec2[][] = [];
    for (const j of span(Math.floor(-r / h) - 1, Math.ceil(r / h)))
      for (const i of span(Math.floor((-2 * r) / s.size) - 2, Math.ceil((2 * r) / s.size) + 2)) {
        const [x, y0, y1] = [(i * s.size) / 2, j * h, (j + 1) * h];
        const up = (((i + j) % 2) + 2) % 2 === 0;
        tiles.push(up
          ? [[x - s.size / 2, y0], [x + s.size / 2, y0], [x, y1]]
          : [[x - s.size / 2, y1], [x, y0], [x + s.size / 2, y1]]);
      }
    return holesOf(tiles, s.bar, Math.min(s.round, s.size / 4));
  },
};

/** Hexagons, a honeycomb: `size` across their flats. */
const honeycomb: PatternDef = {
  id: "honeycomb",
  cost: ({ r, settings: s }) => ((2 * r) / s.size + 3) ** 2 * 1.2 * (6 + (s.round > 0 ? 48 : 0)),
  settings: [mm("size", 20, 5, 100), mm("bar", 3, 1, 20), mm("round", 1, 0, 20)],
  draw({ r, settings: s }) {
    const R = s.size / Math.sqrt(3);
    const tiles: Vec2[][] = [];
    for (const j of span(Math.floor(-r / (1.5 * R)) - 1, Math.ceil(r / (1.5 * R)) + 1))
      for (const i of span(Math.floor(-r / s.size) - 1, Math.ceil(r / s.size) + 1)) {
        const cx = i * s.size + (j % 2 ? s.size / 2 : 0), cy = j * 1.5 * R;
        tiles.push(Array.from({ length: 6 }, (_, k): Vec2 => {
          const a = Math.PI / 6 + (k * Math.PI) / 3;
          return [cx + R * Math.cos(a), cy + R * Math.sin(a)];
        }));
      }
    return holesOf(tiles, s.bar, Math.min(s.round, s.size / 3));
  },
};

/**
 * Round holes packed in rows, larger in the middle and smaller out towards
 * the edges, or the other way round: a bulge, as through a lens.
 */
const dots: PatternDef = {
  id: "dots",
  cost: ({ r, settings: s }) => ((2 * r) / (s.size + s.bar) + 3) ** 2 * 1.2 * Math.max(16, s.size * 4.5),
  settings: [mm("size", 8, 2, 50), mm("bar", 3, 1, 20), pct("bulge", 40, -100, 100)],
  draw({ r, settings: s }) {
    const pitch = s.size + s.bar;
    const row = (pitch * Math.sqrt(3)) / 2;
    const out: Region[] = [];
    for (const j of span(Math.floor(-r / row) - 1, Math.ceil(r / row) + 1))
      for (const i of span(Math.floor(-r / pitch) - 1, Math.ceil(r / pitch) + 1)) {
        const cx = i * pitch + (j % 2 ? pitch / 2 : 0), cy = j * row;
        const d = Math.min(1, Math.hypot(cx, cy) / (0.75 * r));
        const size = Math.min(pitch - 1, s.size * (1 + (s.bulge / 100) * (1 - 2 * d)));
        if (size < 1) continue;
        out.push({ outer: orientLoop(circleLoop(cx, cy, size / 2, Math.max(16, Math.ceil(size * 3))), true), holes: [] });
      }
    return out;
  },
};

/** A basket weave: squares of two bars each, lying and standing by turns. */
const weave: PatternDef = {
  id: "weave",
  cost: ({ r, settings: s }) => ((2 * r) / s.size + 3) ** 2 * 2 * (4 + (s.round > 0 ? 40 : 0)),
  settings: [mm("size", 30, 8, 120, 1), mm("bar", 4, 1, 20), mm("round", 2, 0, 15)],
  draw({ r, settings: s }) {
    const tiles: Vec2[][] = [];
    const n = Math.ceil(r / s.size) + 1;
    for (const j of span(-n, n))
      for (const i of span(-n, n)) {
        const [x0, y0] = [i * s.size, j * s.size], half = s.size / 2;
        const lying = (((i + j) % 2) + 2) % 2 === 0;
        for (const k of [0, 1])
          tiles.push(lying
            ? [[x0, y0 + k * half], [x0 + s.size, y0 + k * half], [x0 + s.size, y0 + (k + 1) * half], [x0, y0 + (k + 1) * half]]
            : [[x0 + k * half, y0], [x0 + (k + 1) * half, y0], [x0 + (k + 1) * half, y0 + s.size], [x0 + k * half, y0 + s.size]]);
      }
    return holesOf(tiles, s.bar, Math.min(s.round, s.size / 6));
  },
};

// ---------------------------------------------------------------- artwork

/** An uploaded drawing, repeated in rows: every other row shifted by the stagger. */
const artwork: PatternDef = {
  id: "artwork",
  cost: ({ r, settings: s, artwork: art }) => {
    if (!art || !(art.size[0] > 0)) return 0;
    const k = s.size / art.size[0];
    const tiles = ((2 * r) / (s.size + s.gap) + 3) * ((2 * r) / (art.size[1] * k + s.gap) + 3);
    const points = (art.fill.match(/[ML]/gi)?.length ?? 0) + (art.lines.match(/[ML]/gi)?.length ?? 0);
    return tiles * points;
  },
  settings: [mm("size", 40, 5, 400, 1), mm("gap", 10, 0, 100), pct("stagger", 50, 0, 100)],
  draw({ r, settings: s, artwork: art }) {
    if (!art || !(art.size[0] > 0) || !(art.size[1] > 0)) return [];
    const k = s.size / art.size[0];
    const scaled = (l: Vec2[]) => l.map(([x, y]): Vec2 => [x * k, y * k]);
    const shapes = artworkShapes(art).map((sh) => ({ outer: scaled(sh.outer), holes: sh.holes.map(scaled) }));
    const [w, h] = [s.size + s.gap, art.size[1] * k + s.gap];
    const out: Region[] = [];
    const move = (l: Vec2[], dx: number, dy: number) => l.map(([x, y]): Vec2 => [x + dx, y + dy]);
    for (const j of span(Math.floor(-r / h) - 1, Math.ceil(r / h) + 1))
      for (const i of span(Math.floor(-r / w) - 2, Math.ceil(r / w) + 1)) {
        const [dx, dy] = [i * w + (j % 2 ? (s.stagger / 100) * w : 0), j * h];
        for (const sh of shapes) out.push({ outer: move(sh.outer, dx, dy), holes: sh.holes.map((l) => move(l, dx, dy)) });
      }
    return out;
  },
};

export const PATTERNS: PatternDef[] = [cells, bars, triangles, honeycomb, dots, weave, lattice, mixedLattice, stars, cubes, bursts, grain, flames, arcs, waves, triweave, braid, artwork];

export function patternDef(id: PatternId): PatternDef {
  return PATTERNS.find((d) => d.id === id) ?? cells;
}

/** A pattern's settings as asked for, each one filled in from its default and kept in range. */
export function patternSettings(id: PatternId, asked: Record<string, number> = {}): Record<string, number> {
  return Object.fromEntries(patternDef(id).settings.map((d) => {
    const v = asked[d.key];
    const kept = typeof v === "number" && Number.isFinite(v) ? Math.min(d.max, Math.max(d.min, v)) : d.value;
    return [d.key, d.options ? Math.round(kept) : kept];
  }));
}
