// The richer patterns: star lattices, cubes, sunbursts, wood grain, arcs,
// lattices and flames.
// Each draws its holes around the origin, over the square [-r, r]², like the
// simple ones in generators.ts.

import { type Region, type Vec2, differenceRegions, orientLoop, strokeLines } from "../geometry.js";
import { type PatternDef, choice, count, deg, holesOf, mm, pct, roundStep, softened, span, square } from "./kit.js";
import { noise2 } from "./random.js";

const add = (a: Vec2, b: Vec2): Vec2 => [a[0] + b[0], a[1] + b[1]];
const mul = (a: Vec2, k: number): Vec2 => [a[0] * k, a[1] * k];
const polar = (c: Vec2, radius: number, a: number): Vec2 => [c[0] + radius * Math.cos(a), c[1] + radius * Math.sin(a)];
const regular = (c: Vec2, radius: number, n: number, start: number): Vec2[] =>
  Array.from({ length: n }, (_, k) => polar(c, radius, start + (k * 2 * Math.PI) / n));

// ---------------------------------------------------------------- stars

/** The tilings a star pattern is built on. */
const TILINGS = ["square", "hexagon", "triangle", "octagon"] as const;

/** Tiles of a tiling covering the square [-r, r]², counter-clockwise; `size` is the repeat. */
function tiling(kind: (typeof TILINGS)[number], r: number, size: number): Vec2[][] {
  const out: Vec2[][] = [];
  const reach = (step: number) => span(Math.floor(-r / step) - 2, Math.ceil(r / step) + 2);
  if (kind === "square") {
    for (const j of reach(size)) for (const i of reach(size)) out.push(regular([i * size, j * size], size / Math.SQRT2, 4, Math.PI / 4));
  } else if (kind === "hexagon") {
    const R = size / Math.sqrt(3);
    for (const j of reach(1.5 * R)) for (const i of reach(size)) {
      out.push(regular([i * size + (j % 2 ? size / 2 : 0), j * 1.5 * R], R, 6, Math.PI / 6));
    }
  } else if (kind === "triangle") {
    const h = (size * Math.sqrt(3)) / 2;
    for (const j of reach(h)) for (const i of reach(size / 2)) {
      const [x, y0, y1] = [(i * size) / 2, j * h, (j + 1) * h];
      out.push((((i + j) % 2) + 2) % 2 === 0
        ? [[x - size / 2, y0], [x + size / 2, y0], [x, y1]]
        : [[x - size / 2, y1], [x, y0], [x + size / 2, y1]]);
    }
  } else {
    // Octagons on a square grid, `size` apart, and a square standing on its
    // corner in each gap between four of them.
    const a = size / (1 + Math.SQRT2);
    const R8 = a / (2 * Math.sin(Math.PI / 8));
    for (const j of reach(size)) for (const i of reach(size)) {
      out.push(regular([i * size, j * size], R8, 8, Math.PI / 8));
      out.push(regular([(i + 0.5) * size, (j + 0.5) * size], a / Math.SQRT2, 4, 0));
    }
  }
  return out.map((t) => orientLoop(t, true));
}

/** Where two rays p + t·d and q + s·e cross, both going forwards; null if they never do. */
function meet(p: Vec2, d: Vec2, q: Vec2, e: Vec2): Vec2 | null {
  const den = d[0] * e[1] - d[1] * e[0];
  if (Math.abs(den) < 1e-9) return null;
  const w: Vec2 = [q[0] - p[0], q[1] - p[1]];
  const t = (w[0] * e[1] - w[1] * e[0]) / den;
  const s = (w[0] * d[1] - w[1] * d[0]) / den;
  return t > 1e-9 && s > 1e-9 ? add(p, mul(d, t)) : null;
}

/** Whether two rays run along one line towards each other. */
function facing(p: Vec2, d: Vec2, q: Vec2, e: Vec2): boolean {
  const w: Vec2 = [q[0] - p[0], q[1] - p[1]];
  const along = w[0] * d[0] + w[1] * d[1];
  return Math.abs(d[0] * e[1] - d[1] * e[0]) < 1e-9 && Math.abs(w[0] * d[1] - w[1] * d[0]) < 1e-6 && along > 0
    && d[0] * e[0] + d[1] * e[1] < 0;
}

/**
 * Star lattices, as in Islamic geometric art, by Hankin's method: from the
 * middle of every edge of a tiling two lines run into each tile at the
 * contact angle, until they meet the lines from the next edge. Shared edges
 * carry the lines on across, and stars and rosettes form where they meet. An
 * offset starts the two lines apart along the edge, so they cross and the
 * pattern looks woven. The lines are the bars; what lies between them is cut.
 */
export const stars: PatternDef = {
  id: "stars",
  settings: [
    choice("tiling", [...TILINGS], 3), mm("size", 40, 10, 200, 1), deg("angle", 60, 15, 85),
    pct("offset", 0, 0, 60), mm("bar", 2.5, 0.8, 15), mm("round", 0.5, 0, 10), choice("outline", ["off", "on"]),
  ],
  cost: ({ r, settings: s }) => ((2 * r) / s.size + 5) ** 2 * (s.tiling === 3 ? 2 : 1) * 16 * 40,
  draw({ r, settings: s }) {
    const theta = (s.angle * Math.PI) / 180;
    const [c, sn] = [Math.cos(theta), Math.sin(theta)];
    const lines: Vec2[][] = [];
    for (const tile of tiling(TILINGS[s.tiling], r + s.size, s.size)) {
      const n = tile.length;
      // Each edge's two rays: one leaning towards the edge's end, one towards its start.
      const rays = tile.map((a, k) => {
        const b = tile[(k + 1) % n];
        const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
        const u: Vec2 = [(b[0] - a[0]) / L, (b[1] - a[1]) / L];
        const inward: Vec2 = [-u[1], u[0]];
        const m: Vec2 = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
        const shift = ((s.offset / 100) * L) / 2;
        return {
          toEnd: { from: add(m, mul(u, -shift)), dir: add(mul(u, c), mul(inward, sn)) },
          toStart: { from: add(m, mul(u, shift)), dir: add(mul(u, -c), mul(inward, sn)) },
          L,
        };
      });
      for (let k = 0; k < n; k++) {
        const one = rays[k].toEnd, two = rays[(k + 1) % n].toStart;
        // Rays along one line, facing each other: they meet in one straight bar.
        if (facing(one.from, one.dir, two.from, two.dir)) {
          lines.push([one.from, two.from]);
          continue;
        }
        const x = meet(one.from, one.dir, two.from, two.dir);
        // Rays that only meet far outside the tile make no star: leave them out.
        if (!x || Math.hypot(x[0] - one.from[0], x[1] - one.from[1]) > 4 * rays[k].L) continue;
        lines.push([one.from, x, two.from]);
      }
      if (s.outline) lines.push([...tile, tile[0]]);
    }
    const bars = strokeLines(lines, s.bar, roundStep(s.bar / 2));
    return softened(differenceRegions([{ outer: square(r), holes: [] }], bars), s.round);
  },
};

// ---------------------------------------------------------------- cubes

/**
 * Isometric cubes: hexagons each split into three rhombi, the faces of a cube
 * seen from a corner. Cutting all three gives a lattice of rhombi; cutting two
 * or one leaves the others standing, and the cubes show.
 */
export const cubes: PatternDef = {
  id: "cubes",
  settings: [mm("size", 30, 8, 150, 1), mm("bar", 3, 1, 20), mm("round", 1, 0, 15), choice("faces", ["three", "two", "one"])],
  cost: ({ r, settings: s }) => ((2 * r) / s.size + 3) ** 2 * 1.2 * 3 * (4 + (s.round > 0 ? 40 : 0)),
  draw({ r, settings: s }) {
    const R = s.size / Math.sqrt(3);
    const tiles: Vec2[][] = [];
    // Top, left and right face: which of them are cut.
    const keep = [[0, 1, 2], [1, 2], [1]][s.faces];
    for (const j of span(Math.floor(-r / (1.5 * R)) - 1, Math.ceil(r / (1.5 * R)) + 1))
      for (const i of span(Math.floor(-r / s.size) - 1, Math.ceil(r / s.size) + 1)) {
        const c: Vec2 = [i * s.size + (j % 2 ? s.size / 2 : 0), j * 1.5 * R];
        const v = regular(c, R, 6, Math.PI / 6);
        const faces = [[c, v[0], v[1], v[2]], [c, v[2], v[3], v[4]], [c, v[4], v[5], v[0]]];
        for (const f of keep) tiles.push(faces[f]);
      }
    return holesOf(tiles, s.bar, Math.min(s.round, s.size / 6));
  },
};

// ---------------------------------------------------------------- bursts

/** An annular sector, from angle a0 to a1 between radii r0 and r1, as a loop. */
function sector(c: Vec2, r0: number, r1: number, a0: number, a1: number): Vec2[] {
  const n = Math.max(2, Math.ceil(((a1 - a0) * r1) / 3));
  const outer = Array.from({ length: n + 1 }, (_, k) => polar(c, r1, a0 + ((a1 - a0) * k) / n));
  const inner = Array.from({ length: n + 1 }, (_, k) => polar(c, r0, a1 - ((a1 - a0) * k) / n));
  return [...outer, ...inner];
}

/**
 * Discs packed over the square, biggest first: each new one as big as asked
 * or as fits between those already there, a bar away from them, and kept if
 * it is not too small. So smaller discs fill the gaps between the big ones.
 */
function packDiscs(r: number, size: number, vary: number, bar: number, random: () => number): { c: Vec2; R: number }[] {
  const discs: { c: Vec2; R: number }[] = [];
  const least = Math.max(4, size * 0.25);
  // Until thousands of tries in a row find no room left.
  for (let misses = 0; misses < 3000;) {
    const c: Vec2 = [(random() * 2 - 1) * r, (random() * 2 - 1) * r];
    let room = size * (1 - vary * random());
    for (const d of discs) room = Math.min(room, Math.hypot(d.c[0] - c[0], d.c[1] - c[1]) - d.R - bar);
    if (room < least) { misses++; continue; }
    misses = 0;
    discs.push({ c, R: room });
  }
  return discs;
}

/**
 * Sunbursts: discs packed over the wall, big ones and smaller ones in the gaps
 * between, each a hole in the middle and rings around it cut into segments
 * about as long as asked on every ring.
 */
export const bursts: PatternDef = {
  id: "bursts",
  settings: [
    mm("size", 35, 10, 150, 1), pct("vary", 40, 0, 80), count("rings", 3, 1, 8), mm("segment", 10, 3, 60),
    pct("core", 25, 0, 70), mm("bar", 2.5, 1, 15), mm("round", 1, 0, 10),
  ],
  cost: ({ r, settings: s }) => ((2 * r) / (0.6 * s.size) + 2) ** 2 * s.rings * ((2 * Math.PI * s.size) / s.segment + 3) * 12,
  draw({ r, settings: s, random }) {
    const tiles: Vec2[][] = [];
    for (const { c, R } of packDiscs(r + s.size, s.size, s.vary / 100, s.bar, random)) {
      const core = (s.core / 100) * R;
      if (core > s.bar) tiles.push(regular(c, core + s.bar / 2, Math.max(16, Math.ceil(core * 2)), 0));
      // A smaller disc has fewer rings, so they stay about as wide as on a big one.
      const rings = Math.max(1, Math.round((s.rings * R) / s.size));
      const width = (R - core) / rings;
      for (let k = 0; k < rings; k++) {
        const [r0, r1] = [core + k * width, core + (k + 1) * width];
        const n = Math.max(3, Math.round((Math.PI * (r0 + r1)) / s.segment));
        const turn = random() * 2 * Math.PI;
        for (let i = 0; i < n; i++) tiles.push(sector(c, r0, r1, turn + (i * 2 * Math.PI) / n, turn + ((i + 1) * 2 * Math.PI) / n));
      }
    }
    return holesOf(tiles, s.bar, s.round);
  },
};

// ---------------------------------------------------------------- grain

/**
 * Wood grain: long slots running side by side and bending this way and that
 * together, so they never cross, broken into dashes of changing length.
 */
export const grain: PatternDef = {
  id: "grain",
  settings: [
    mm("spacing", 8, 3, 40), mm("bar", 2.5, 0.8, 15), mm("dash", 50, 5, 300, 1), mm("gap", 8, 2, 60),
    pct("vary", 50, 0, 90), mm("wave", 15, 0, 80), mm("scale", 80, 20, 400, 5),
  ],
  cost: ({ r, settings: s }) => ((2 * r + 2 * s.wave) / s.spacing + 3) * ((2 * r) / 1.5 + 20) * 3,
  draw({ r, settings: s, random }) {
    // Neighbours sway almost alike, but not quite, and a slot that slopes
    // comes nearer its neighbour, measured square across, than the spacing.
    // So the slots are made narrower by the worst of both, and the bar between
    // them never gets thinner than asked; too much sway for that is cut back.
    const steep = 3.75; // the noise's steepest slope, per unit of its scale
    const fit = (wave: number) => {
      const apart = s.spacing - (wave * steep * s.spacing) / (4 * s.scale);
      const slope = (wave * steep) / s.scale;
      return apart / Math.hypot(1, slope) - s.bar;
    };
    let wave = s.wave;
    while (wave > 0.1 && fit(wave) < 0.4 * (s.spacing - s.bar)) wave *= 0.85;
    if (fit(wave) < 0.4 * (s.spacing - s.bar)) wave = 0;
    const width = fit(wave);
    if (width < 0.3) return [];
    const field = noise2(Math.floor(random() * 2 ** 31));
    // The bends are smooth over many millimetres: a point every few is plenty.
    const step = Math.min(3, s.scale / 25, s.dash / 6);
    const reach = r + s.dash;
    const lines: Vec2[][] = [];
    const length = (base: number) => Math.max(step, base * (1 + (s.vary / 100) * (random() * 2 - 1)));
    for (const j of span(Math.floor(-(r + wave) / s.spacing) - 1, Math.ceil((r + wave) / s.spacing) + 1)) {
      const y0 = j * s.spacing;
      const at = (x: number): Vec2 => [x, y0 + wave * field(x / s.scale, y0 / (4 * s.scale))];
      // From a random start, dash and gap by turns along the line.
      let x = -reach - random() * (s.dash + s.gap);
      while (x < reach) {
        const d = length(s.dash);
        const pts: Vec2[] = [];
        for (let t = 0; t <= d; t += step) pts.push(at(x + t));
        pts.push(at(x + d));
        lines.push(pts);
        x += d + length(s.gap) + width;
      }
    }
    return strokeLines(lines, width, roundStep(width / 2));
  },
};

// ---------------------------------------------------------------- arcs

/**
 * Rings round a centre, each cut into arcs of changing length with a bar
 * between them, like ripples. The centre can sit anywhere on the wall, or off it.
 */
export const arcs: PatternDef = {
  id: "arcs",
  settings: [
    mm("spacing", 10, 4, 40), mm("bar", 3, 1, 15), mm("arc", 40, 5, 300, 1), pct("vary", 50, 0, 90),
    pct("x", 0, -150, 150), pct("y", 0, -150, 150), mm("round", 1, 0, 10),
  ],
  cost: ({ r, settings: s }) => {
    const R = Math.hypot(r * (1 + Math.abs(s.x) / 100), r * (1 + Math.abs(s.y) / 100));
    return (R / s.spacing) * ((2 * Math.PI * R) / 2) * 2 + (R / s.spacing) * ((2 * Math.PI * R) / s.arc) * 8;
  },
  draw({ r, settings: s, random }) {
    const c: Vec2 = [(s.x / 100) * r * 0.7, (s.y / 100) * r * 0.7];
    const R = Math.hypot(Math.abs(c[0]) + r, Math.abs(c[1]) + r);
    const half = (s.spacing - s.bar) / 2;
    if (half < 0.25) return [];
    const out: Region[] = [];
    for (let k = 1; k * s.spacing - half < R; k++) {
      const rk = k * s.spacing;
      const [r0, r1] = [rk - half, rk + half];
      const gap = s.bar / rk;
      // Round the ring in arcs and gaps; the last arc stops a gap short of the first.
      const start = random() * 2 * Math.PI;
      let a = 0;
      while (a < 2 * Math.PI - gap) {
        const len = Math.max(2 * s.bar, s.arc * (1 + (s.vary / 100) * (random() * 2 - 1))) / rk;
        const b = Math.min(a + len, 2 * Math.PI - gap);
        if ((b - a) * rk >= s.bar) out.push({ outer: orientLoop(sector(c, r0, r1, start + a, start + b), true), holes: [] });
        a = b + gap;
      }
    }
    return softened(out, Math.min(s.round, half * 0.9));
  },
};

// ---------------------------------------------------------------- lattice

/**
 * A lattice weave on a square grid, repeating every four cells: bars three
 * cells long, lying in every other row and standing in every other column,
 * each row of them two cells on from the one before, and a square in every
 * cell between. Every hole is a bar's width from the next, so a long one is
 * three squares and the two bars between them.
 */
export const lattice: PatternDef = {
  id: "lattice",
  settings: [mm("size", 20, 6, 80), mm("bar", 6, 1, 20), mm("round", 0, 0, 15), choice("squares", ["cut", "leave"])],
  cost: ({ r, settings: s }) => ((2 * r) / s.size + 8) ** 2 * 0.6 * (4 + (s.round > 0 ? 40 : 0)),
  draw({ r, settings: s }) {
    const p = s.size;
    const m4 = (n: number) => ((n % 4) + 4) % 4;
    const cells = (i: number, j: number, w: number, h: number): Vec2[] =>
      [[i * p, j * p], [(i + w) * p, j * p], [(i + w) * p, (j + h) * p], [i * p, (j + h) * p]];
    const tiles: Vec2[][] = [];
    const n = Math.ceil(r / p) + 4;
    for (const j of span(-n, n))
      for (const i of span(-n, n)) {
        const [a, b] = [m4(i), m4(j)];
        if ((b === 0 && a === 1) || (b === 2 && a === 3)) tiles.push(cells(i, j, 3, 1));
        else if ((a === 2 && b === 1) || (a === 0 && b === 3)) tiles.push(cells(i, j, 1, 3));
        else if (i % 2 !== 0 && j % 2 !== 0 && s.squares === 0) tiles.push(cells(i, j, 1, 1));
      }
    // Centred on a square, as the pattern is drawn round the middle of the wall.
    const shift = p * 1.5;
    const moved = tiles.map((t) => t.map(([x, y]): Vec2 => [x - shift, y - shift]));
    return holesOf(moved, s.bar, Math.min(s.round, (p - s.bar) / 2));
  },
};

/**
 * A lattice of bars long and middling, lying and standing by turns like a
 * weave, with squares in the gaps: every cell of a square grid belongs to one
 * hole, so a bar's width of wood runs between every two.
 *
 * Mixed lays the bars at random, each spot taking a long bar if one is drawn
 * and fits, else a middling one, else a square. Regular repeats: bars of the
 * long length on the lines of the grid, crossing each other in a checker of
 * blocks, with squares in the cells between.
 */
export const mixedLattice: PatternDef = {
  id: "mixed",
  rotation: 45,
  settings: [
    mm("size", 14, 5, 60), mm("bar", 4, 1, 20), mm("round", 0, 0, 15),
    count("long", 4, 2, 10), count("medium", 2, 1, 6), pct("longShare", 45, 0, 100), pct("mediumShare", 35, 0, 100),
    choice("squares", ["cut", "leave"]), choice("order", ["mixed", "regular"]),
  ],
  cost: ({ r, settings: s }) => ((2 * r) / s.size + 12) ** 2 * (4 + (s.round > 0 ? 40 : 0)),
  draw({ r, settings: s, random }) {
    const p = s.size;
    const n = Math.ceil(r / p) + 2;
    const box = (i: number, j: number, w: number, h: number): Vec2[] =>
      [[i * p, j * p], [(i + w) * p, j * p], [(i + w) * p, (j + h) * p], [i * p, (j + h) * p]];
    const tiles: Vec2[][] = [];
    const square = (i: number, j: number) => { if (s.squares === 0) tiles.push(box(i, j, 1, 1)); };
    if (s.order === 1) {
      // Cells on even rows and columns are the lines; where two lines cross,
      // the crossing goes to a lying or a standing bar by a checker of blocks
      // k crossings long, so a bar spans k crossings: 2k + 1 cells.
      const k = Math.max(1, Math.round((s.long - 1) / 2));
      const lying = (u: number, v: number) => Math.floor((u + v) / k) % 2 === 0;
      const m = n + 2 * k + 2;
      const used = new Set<string>();
      for (let v = -m; v <= m; v++)
        for (let u = -m; u <= m; u++) {
          const [a, b] = [2 * u, 2 * v];
          // A bar starts at a crossing whose neighbour before it is not its kind.
          if (lying(u, v) && !lying(u - 1, v)) {
            let e = u; while (lying(e + 1, v) && e - u < 50) e++;
            tiles.push(box(a - 1, b, 2 * (e - u) + 3, 1));
            for (let c = a - 1; c <= 2 * e + 1; c++) used.add(`${c},${b}`);
          }
          if (!lying(u, v) && lying(u, v - 1)) {
            let e = v; while (!lying(u, e + 1) && e - v < 50) e++;
            tiles.push(box(a, b - 1, 1, 2 * (e - v) + 3));
            for (let c = b - 1; c <= 2 * e + 1; c++) used.add(`${a},${c}`);
          }
        }
      for (let j = -2 * n; j <= 2 * n; j++)
        for (let i = -2 * n; i <= 2 * n; i++) if (!used.has(`${i},${j}`)) square(i, j);
      // Round the middle of a square, as the regular pattern is drawn round the wall's middle.
      return holesOf(tiles.map((t) => t.map(([x, y]): Vec2 => [x - p / 2, y - p / 2])), s.bar, Math.min(s.round, (p - s.bar) / 2));
    }
    const lengths = [s.long, s.medium];
    const free = new Set<string>();
    for (let j = -n; j < n; j++) for (let i = -n; i < n; i++) free.add(`${i},${j}`);
    const fits = (i: number, j: number, along: boolean, l: number) => {
      for (let t = 0; t < l; t++) if (!free.has(along ? `${i + t},${j}` : `${i},${j + t}`)) return false;
      return true;
    };
    for (let j = -n; j < n; j++)
      for (let i = -n; i < n; i++) {
        if (!free.has(`${i},${j}`)) continue;
        // Lying or standing as a checker of the cells, so the bars weave.
        const along = (i + j) % 2 === 0;
        const dice = random() * 100;
        const want = dice < s.longShare ? 0 : dice < s.longShare + s.mediumShare ? 1 : 2;
        let l = 1;
        for (const k of [0, 1]) if (k >= want && lengths[k] > 1 && fits(i, j, along, lengths[k])) { l = lengths[k]; break; }
        for (let t = 0; t < l; t++) free.delete(along ? `${i + t},${j}` : `${i},${j + t}`);
        if (l === 1) square(i, j);
        else tiles.push(along ? box(i, j, l, 1) : box(i, j, 1, l));
      }
    return holesOf(tiles, s.bar, Math.min(s.round, (p - s.bar) / 2));
  },
};

// ---------------------------------------------------------------- flames

/**
 * Flames: tongues standing in columns, broad near one end and pointed at both,
 * swaying together as they rise, of changing length and width, each column
 * set off from the next. Like the grain, neighbours sway almost alike, so the
 * wood between two columns never gets thinner than the bar.
 */
export const flames: PatternDef = {
  id: "flames",
  settings: [
    mm("spacing", 17, 6, 80), mm("bar", 3.5, 1, 20), mm("length", 70, 15, 400, 1), mm("gap", 5, 2, 100),
    pct("vary", 40, 0, 90), pct("belly", 35, 15, 50), mm("wave", 9, 0, 80), mm("scale", 55, 20, 500, 5),
    choice("direction", ["up", "both", "down"], 1), mm("round", 0.5, 0, 5),
  ],
  cost: ({ r, settings: s }) => ((2 * r + 2 * s.wave) / s.spacing + 3) * ((2 * r) / Math.min(2, s.length / 20) + 40) * 6,
  draw({ r, settings: s, random }) {
    const steep = 3.75;
    const fit = (wave: number) => {
      const apart = s.spacing - (wave * steep * s.spacing) / (4 * s.scale);
      return apart / Math.hypot(1, (wave * steep) / s.scale) - s.bar;
    };
    let wave = s.wave;
    while (wave > 0.1 && fit(wave) < 0.4 * (s.spacing - s.bar)) wave *= 0.85;
    if (fit(wave) < 0.4 * (s.spacing - s.bar)) wave = 0;
    const widest = fit(wave);
    if (widest < 0.5) return [];
    const field = noise2(Math.floor(random() * 2 ** 31));
    const step = Math.min(2, s.length / 24);
    const reach = r + s.length;
    const vary = (base: number) => Math.max(4 * step, base * (1 + (s.vary / 100) * (random() * 2 - 1)));
    // The bulge rises fast to its widest at the belly, then thins to the tip.
    const bend = Math.log(0.5) / Math.log(s.belly / 100);
    const tiles: Vec2[][] = [];
    for (const i of span(Math.floor(-(r + wave) / s.spacing) - 1, Math.ceil((r + wave) / s.spacing) + 1)) {
      const x0 = i * s.spacing;
      const mid = (y: number) => x0 + wave * field(x0 / (4 * s.scale), y / s.scale);
      let y = -reach - random() * (s.length + s.gap);
      while (y < reach) {
        const l = vary(s.length);
        const half = (widest / 2) * (1 - (s.vary / 100) * 0.35 * random());
        const down = s.direction === 2 || (s.direction === 1 && random() < 0.5);
        const left: Vec2[] = [], right: Vec2[] = [];
        const n = Math.max(8, Math.ceil(l / step));
        for (let k = 0; k <= n; k++) {
          const t = k / n;
          const shape = Math.sin(Math.PI * (down ? 1 - (1 - t) ** bend : t ** bend));
          const yy = y + t * l;
          const w = half * Math.max(0, shape) ** 0.6;
          left.push([mid(yy) - w, yy]);
          right.push([mid(yy) + w, yy]);
        }
        tiles.push([...right, ...left.slice(1, -1).reverse()]);
        y += l + vary(s.gap) + s.bar;
      }
    }
    const holes = tiles.map((t) => ({ outer: orientLoop(t, true), holes: [] }));
    return softened(holes, s.round);
  },
};
