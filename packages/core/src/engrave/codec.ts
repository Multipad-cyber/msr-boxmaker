// Compact storage of artwork as SVG path data with only M, L and Z.

import type { Region, Vec2 } from "../geometry.js";

const fmt = (n: number) => (Math.round(n * 1000) / 1000).toString();

/** Closed loops (Z) and open polylines (no Z) to path data. */
export function encodePath(loops: Vec2[][], closed: boolean): string {
  return loops
    .filter((l) => l.length > 1)
    .map((l) => "M" + l.map(([x, y]) => `${fmt(x)} ${fmt(y)}`).join("L") + (closed ? "Z" : ""))
    .join("");
}

export const encodeRegions = (regions: Region[]) => encodePath(regions.flatMap((r) => [r.outer, ...r.holes]), true);

/** Path data with M/L/Z back to point lists. Closed subpaths repeat their start when `closeLines`. */
export function decodePath(d: string, closeLines = false): Vec2[][] {
  const out: Vec2[][] = [];
  let cur: Vec2[] | null = null;
  const re = /([MLZ])([^MLZ]*)/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(d))) {
    const cmd = m[1].toUpperCase();
    const nums = m[2].trim().split(/[\s,]+/).filter(Boolean).map(Number);
    if (cmd === "M") { cur = []; out.push(cur); }
    if (cmd === "Z") {
      if (cur && closeLines && cur.length > 1) cur.push([cur[0][0], cur[0][1]]);
      cur = null;
      continue;
    }
    for (let i = 0; i + 1 < nums.length; i += 2) {
      if (!cur) { cur = []; out.push(cur); }
      cur.push([nums[i], nums[i + 1]]);
    }
  }
  return out.filter((l) => l.length > 1);
}
