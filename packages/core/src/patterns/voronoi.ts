// Voronoi cells: each point gets the part of the plane nearer to it than to
// any other point. Cut half-plane by half-plane against its neighbours, nearest
// first, until no point further out could still take anything away.

import type { Vec2 } from "../geometry.js";

/** Keeps the part of a convex polygon on the near side of the line halfway from a to b. */
function clipBisector(poly: Vec2[], a: Vec2, b: Vec2): Vec2[] {
  const [nx, ny] = [b[0] - a[0], b[1] - a[1]];
  const c = (nx * (a[0] + b[0])) / 2 + (ny * (a[1] + b[1])) / 2;
  const side = (p: Vec2) => nx * p[0] + ny * p[1] - c;
  const out: Vec2[] = [];
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i], q = poly[(i + 1) % poly.length];
    const sp = side(p), sq = side(q);
    if (sp <= 0) out.push(p);
    if ((sp < 0 && sq > 0) || (sp > 0 && sq < 0)) {
      const t = sp / (sp - sq);
      out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]);
    }
  }
  return out;
}

/**
 * The cell of every point, inside the square [-r, r]². Points are looked up
 * in a grid of buckets, so each cell only meets the points near it.
 */
export function voronoiCells(points: Vec2[], r: number): Vec2[][] {
  if (points.length === 0) return [];
  const bucket = Math.max(1e-3, (2 * r) / Math.sqrt(points.length));
  const grid = new Map<string, number[]>();
  const key = (i: number, j: number) => `${i},${j}`;
  const cellOf = (p: Vec2): [number, number] => [Math.floor(p[0] / bucket), Math.floor(p[1] / bucket)];
  points.forEach((p, i) => {
    const k = key(...cellOf(p));
    (grid.get(k) ?? grid.set(k, []).get(k)!).push(i);
  });
  const span = Math.ceil((2 * r) / bucket) + 2;
  return points.map((p, i) => {
    let poly: Vec2[] = [[-r, -r], [r, -r], [r, r], [-r, r]];
    const [ci, cj] = cellOf(p);
    // Ring by ring outwards: once the ring is further than twice the cell's
    // reach, nothing beyond can cut it.
    for (let ring = 0; ring <= span && poly.length > 0; ring++) {
      let reach = 0;
      for (const q of poly) reach = Math.max(reach, Math.hypot(q[0] - p[0], q[1] - p[1]));
      if ((ring - 1) * bucket > 2 * reach) break;
      for (let di = -ring; di <= ring; di++)
        for (let dj = -ring; dj <= ring; dj++) {
          if (Math.max(Math.abs(di), Math.abs(dj)) !== ring) continue;
          for (const j of grid.get(key(ci + di, cj + dj)) ?? []) if (j !== i) poly = clipBisector(poly, p, points[j]);
        }
    }
    return poly;
  });
}

/**
 * Points spread at random but never closer than the spacing wanted where they
 * fall (Poisson-disc sampling, by dart throwing in a grid): `spacing(p)` may
 * change across the square, for cells that grow or shrink.
 */
export function scatter(r: number, spacing: (p: Vec2) => number, random: () => number, least: number): Vec2[] {
  const cell = least / Math.SQRT2;
  const n = Math.ceil((2 * r) / cell);
  const grid: number[][] = Array.from({ length: n * n }, () => []);
  const pts: Vec2[] = [];
  const at = (p: Vec2) => [Math.min(n - 1, Math.floor((p[0] + r) / cell)), Math.min(n - 1, Math.floor((p[1] + r) / cell))];
  const fits = (p: Vec2, d: number) => {
    const [i, j] = at(p);
    const k = Math.ceil((1.5 * d) / cell);
    for (let a = Math.max(0, i - k); a <= Math.min(n - 1, i + k); a++)
      for (let b = Math.max(0, j - k); b <= Math.min(n - 1, j + k); b++)
        for (const q of grid[a * n + b]) {
          const o = pts[q];
          // Two points keep the mean of the spacings each of them wants.
          if (Math.hypot(o[0] - p[0], o[1] - p[1]) < (d + spacing(o)) / 2) return false;
        }
    return true;
  };
  // As many tries as it takes to fill the square at its tightest, and then some.
  const tries = Math.ceil(((2 * r) / least) ** 2 * 30);
  for (let t = 0, misses = 0; t < tries && misses < 4000; t++) {
    const p: Vec2 = [(random() * 2 - 1) * r, (random() * 2 - 1) * r];
    if (!fits(p, spacing(p))) { misses++; continue; }
    misses = 0;
    const [i, j] = at(p);
    grid[i * n + j].push(pts.length);
    pts.push(p);
  }
  return pts;
}

/** Lloyd's relaxation: each point moves to the middle of its cell, and the cells even out. */
export function relax(points: Vec2[], r: number, rounds: number): Vec2[] {
  let pts = points;
  for (let k = 0; k < rounds; k++) {
    pts = voronoiCells(pts, r).map((poly, i) => {
      if (poly.length < 3) return pts[i];
      let a = 0, cx = 0, cy = 0;
      for (let j = 0; j < poly.length; j++) {
        const [x0, y0] = poly[j], [x1, y1] = poly[(j + 1) % poly.length];
        const c = x0 * y1 - x1 * y0;
        a += c; cx += (x0 + x1) * c; cy += (y0 + y1) * c;
      }
      return Math.abs(a) < 1e-9 ? pts[i] : [cx / (3 * a), cy / (3 * a)];
    });
  }
  return pts;
}
