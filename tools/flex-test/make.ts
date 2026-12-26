// Bend-cut test strips, one sheet per material thickness, and the forms to
// bend them round. Run: node tools/flex-test/make.ts
//
// Every strip uses the app's own flexLines, its pattern given in mm: only the
// line spacing changes from strip to strip.

import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { flexLines } from "../../packages/core/src/flex.ts";

type Pt = [number, number];
const OUT = dirname(fileURLToPath(import.meta.url));

const CUT = "#000000"; // LightBurn 00
const SCORE = "#00e000"; // LightBurn 03: labels, scored
const BEND = "#00a0ff"; // LightBurn 14: bend cuts, cut through

const HANDLE = 20, PATTERN = 80, LENGTH = HANDLE * 2 + PATTERN, HEIGHT = 50;
const CONNECTION = 3, OVERHANG = 0.1;
const GAP = 4, MARGIN = 5;

interface Strip { t: number; spacing: number; piece: number }
const matrix: Record<number, Strip[]> = {};
const set = (t: number, spacings: number[], extra: Strip[] = []) =>
  (matrix[t] = [...spacings.map((spacing) => ({ t, spacing, piece: 20 })), ...extra]);
set(3, [1, 1.5, 2, 3]);
set(4, [1, 1.5, 2, 3, 4], [{ t: 4, spacing: 2, piece: 10 }, { t: 4, spacing: 2, piece: 40 }]);
set(6, [1.5, 2, 3, 4, 6]);
set(8, [2, 3]); // only a small piece of 8 mm: two strips, no kerf square

// --- a single-stroke font, 4 × 6 grid, y down: labels get scored, not filled.
const GLYPHS: Record<string, Pt[][]> = {
  "0": [[[0, 0], [4, 0], [4, 6], [0, 6], [0, 0]]],
  "1": [[[1, 1], [2, 0], [2, 6]]],
  "2": [[[0, 0], [4, 0], [4, 3], [0, 3], [0, 6], [4, 6]]],
  "3": [[[0, 0], [4, 0], [4, 6], [0, 6]], [[0, 3], [4, 3]]],
  "4": [[[0, 0], [0, 3], [4, 3]], [[4, 0], [4, 6]]],
  "5": [[[4, 0], [0, 0], [0, 3], [4, 3], [4, 6], [0, 6]]],
  "6": [[[4, 0], [0, 0], [0, 6], [4, 6], [4, 3], [0, 3]]],
  "7": [[[0, 0], [4, 0], [4, 6]]],
  "8": [[[0, 0], [4, 0], [4, 6], [0, 6], [0, 0]], [[0, 3], [4, 3]]],
  "9": [[[4, 3], [0, 3], [0, 0], [4, 0], [4, 6], [0, 6]]],
  ".": [[[0.5, 5.4], [1.1, 5.4], [1.1, 6], [0.5, 6], [0.5, 5.4]]],
  R: [[[0, 6], [0, 0], [4, 0], [4, 3], [0, 3]], [[1.5, 3], [4, 6]]],
  L: [[[0, 0], [0, 6], [4, 6]]],
  S: [[[4, 0], [0, 0], [0, 3], [4, 3], [4, 6], [0, 6]]],
  T: [[[0, 0], [4, 0]], [[2, 0], [2, 6]]],
  K: [[[0, 0], [0, 6]], [[4, 0], [0, 3.5]], [[1.4, 2.6], [4, 6]]],
};
const advance = (c: string) => (c === "." ? 2 : c === " " ? 3 : 5.5);
const textWidth = (s: string, h: number) => ([...s].reduce((w, c) => w + advance(c), 0) - 1.5) * (h / 6);

/** Score lines spelling `s`, `h` mm high, its top left at (x, y). */
function text(s: string, x: number, y: number, h: number): string[] {
  const k = h / 6, out: string[] = [];
  for (const c of s) {
    for (const line of GLYPHS[c] ?? []) out.push(path(poly(line.map(([a, b]) => [x + a * k, y + b * k])), SCORE));
    x += advance(c) * k;
  }
  return out;
}

const f = (n: number) => String(Math.round(n * 1000) / 1000);
const poly = (pts: Pt[]) => "M" + pts.map(([x, y]) => `${f(x)} ${f(y)}`).join(" L");
const path = (d: string, stroke: string) => `    <path d="${d}" fill="none" stroke="${stroke}" stroke-width="0.1"/>`;
const label = (s: Strip) => `S${s.spacing}`;

function svg(w: number, h: number, layers: [string, string[]][]): string {
  return [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<svg xmlns="http://www.w3.org/2000/svg" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" width="${f(w)}mm" height="${f(h)}mm" viewBox="0 0 ${f(w)} ${f(h)}">`,
    ...layers.filter(([, p]) => p.length).flatMap(([name, p]) => [`  <g inkscape:groupmode="layer" inkscape:label="${name}">`, ...p, `  </g>`]),
    `</svg>`, "",
  ].join("\n");
}

// --- the strips
function sheet(t: number, strips = matrix[t], suffix = ""): { file: string; w: number; h: number; lines: number[] } {
  const cut: string[] = [], bend: string[] = [], score: string[] = [], counts: number[] = [];
  const square = !SMALL.includes(t), items = strips.length + (square ? 1 : 0), cols = Math.min(2, items), rows = Math.ceil(items / cols);
  strips.forEach((s, i) => {
    const x = MARGIN + (i % cols) * (LENGTH + GAP), y = MARGIN + Math.floor(i / cols) * (HEIGHT + GAP);
    // On the rig sheets, an open notch under the label for the disc's tooth.
    const n0 = x + HANDLE / 2 - (TOOTH - KERF) / 2, n1 = x + HANDLE / 2 + (TOOTH - KERF) / 2, nd = y + HEIGHT - (DISC_T + 0.3);
    const notch: Pt[] = NOTCHED.includes(t) ? [[n1, y + HEIGHT], [n1, nd], [n0, nd], [n0, y + HEIGHT]] : [];
    cut.push(path(poly([[x, y], [x + LENGTH, y], [x + LENGTH, y + HEIGHT], ...notch, [x, y + HEIGHT], [x, y]]), CUT));
    const lines = flexLines(HANDLE, HANDLE + PATTERN, 0, HEIGHT,
      { distance: s.spacing, connection: CONNECTION, width: s.piece }, OVERHANG);
    counts.push(new Set(lines.map((l) => l[0][0])).size);
    for (const l of lines) bend.push(path(poly(l.map(([u, v]) => [x + u, y + v])), BEND));
    const th = 3.5, lx = x + 2.5;
    score.push(...text(`T${t}`, lx, y + 6, th), ...text(label(s), lx, y + 6 + 9, th), ...text(`L${s.piece}`, lx, y + 6 + 18, th));
  });
  // A 20 mm square to measure the real kerf with calipers.
  if (square) {
    const i = strips.length;
    const x = MARGIN + (i % cols) * (LENGTH + GAP), y = MARGIN + Math.floor(i / cols) * (HEIGHT + GAP);
    cut.push(path(poly([[x, y], [x + 20, y], [x + 20, y + 20], [x, y + 20], [x, y]]), CUT));
    score.push(...text("K20", x + 10 - textWidth("K20", 4) / 2, y + 8, 4));
  }
  const w = MARGIN * 2 + cols * LENGTH + (cols - 1) * GAP, h = MARGIN * 2 + rows * HEIGHT + (rows - 1) * GAP;
  const file = `strips-${t}mm${suffix}.svg`;
  writeFileSync(join(OUT, file), svg(w, h, [["Labels (score)", score], ["Bend cuts", bend], ["Cut", cut]]));
  return { file, w, h, lines: counts };
}

// --- the stretch rig: a disc with a straight run as long as the strip's
// handle, a tooth on it that snaps into the strip's notch, and a scale round
// the rim from where the arc - and the strip's cuts - begin.
const RIG = [6]; // sheets the discs are cut from
const DISC_T = 6; // the discs' thickness: how deep a strip's notch is
const NOTCHED = [3, 6, 8]; // strips with a notch for the discs' tooth
const SMALL = [8]; // sheets with no room for the kerf square
const TOOTH = 8; // tooth width along the straight run, mm
const KERF = 0.1; // the tooth is cut this much wider, the notch this much narrower: a snap fit
const DISCS = [20, 25, 30, 40, 50];

const BAR = 10; // depth of the straight run, mm: thin, so the arc goes on round under it

function disc(R: number, t: number, ox: number, oy: number, cut: string[], score: string[]): void {
  // Centre at (ox, oy); the straight run along the top, y = oy - R, from
  // x = ox - HANDLE - 2 to the tangent point T = (ox, oy - R); the arc runs
  // clockwise from T, s mm along it at angle -90° + s / R.
  const at = (a: number, r = R): Pt => [ox + r * Math.cos(a), oy + r * Math.sin(a)];
  const run = HANDLE + 2, xa = ox - run, top = oy - R;
  const t0 = ox - HANDLE / 2 - (TOOTH + KERF) / 2, t1 = ox - HANDLE / 2 + (TOOTH + KERF) / 2;
  const outline: Pt[] = [[xa, top], [t0, top], [t0, top - t], [t1, top - t], [t1, top], [ox, top]];
  // Round until the circle meets the run's underside or its far end, whichever first.
  const toBar = Math.asin((R - BAR) / R), toEnd = R > run ? Math.acos(run / R) : Infinity;
  const a0 = -Math.PI / 2, a1 = Math.PI + Math.min(toBar, toEnd);
  for (let a = a0; a < a1; a += Math.PI / 360) outline.push(at(a));
  outline.push(at(a1));
  if (toBar < toEnd) outline.push([xa, top + BAR]);
  outline.push([xa, top]);
  cut.push(path(poly(outline), CUT));
  // The scale: a tick every mm of arc, longer every 5 and 10, numbered every
  // 10; 80, where an unstretched pattern ends, longest.
  const sMax = Math.min(140, Math.floor((a1 - a0) * R) - 4);
  for (let s = 0; s <= sMax; s++) {
    const a = a0 + s / R, len = s === 80 ? 9 : s % 10 === 0 ? 5 : s % 5 === 0 ? 3.5 : 2;
    score.push(path(poly([at(a), at(a, R - len)]), SCORE));
    if (s % 10 === 0) {
      const lbl = String(s), h = s === 80 ? 3.5 : 2.5, [cx, cy] = at(a, R - len - 1.5 - h * 0.9);
      score.push(...text(lbl, cx - textWidth(lbl, h) / 2, cy - h / 2, h));
    }
  }
  // Its name on the straight run, clear of the scale.
  const name = `R${R} T${t}`, nh = 3.5;
  score.push(...text(name, xa + (run - 2 - textWidth(name, nh)) / 2, top + (BAR - nh) / 2, nh));
}

function discs(t: number): { file: string; w: number; h: number } {
  const cut: string[] = [], score: string[] = [];
  const MAXW = 290;
  let x = MARGIN, y = MARGIN, rowH = 0, w = 0;
  for (const R of DISCS) {
    const left = Math.max(HANDLE + 2, R), width = left + R, height = 2 * R + t;
    if (x + width > MAXW && x > MARGIN) { x = MARGIN; y += rowH + GAP; rowH = 0; }
    disc(R, t, x + left, y + t + R, cut, score);
    x += width + GAP; rowH = Math.max(rowH, height); w = Math.max(w, x - GAP + MARGIN);
  }
  const h = y + rowH + MARGIN, file = `discs-${t}mm.svg`;
  writeFileSync(join(OUT, file), svg(w, h, [["Labels (score)", score], ["Cut", cut]]));
  return { file, w, h };
}

// --- the forms: plates with a different radius on every corner, a hole in
// the middle to bolt a stack of them together.
const PLATES: { size: number; radii: [number, number, number, number] }[] = [
  { size: 50, radii: [5, 8, 12, 16] },
  { size: 80, radii: [20, 25, 30, 35] },
  { size: 140, radii: [40, 50, 60, 70] },
];
const BOLT = 3; // hole radius: an M6 bolt or 6 mm dowel

function forms(): { file: string; w: number; h: number } {
  const cut: string[] = [], score: string[] = [];
  let x = MARGIN;
  for (const { size: S, radii: [a, b, c, d] } of PLATES) {
    const y = MARGIN, arc = (r: number, ex: number, ey: number) => `A${r} ${r} 0 0 1 ${f(ex)} ${f(ey)}`;
    cut.push(path([
      `M${f(x + a)} ${f(y)}`, `H${f(x + S - b)}`, arc(b, x + S, y + b), `V${f(y + S - c)}`, arc(c, x + S - c, y + S),
      `H${f(x + d)}`, arc(d, x, y + S - d), `V${f(y + a)}`, arc(a, x + a, y), "Z",
    ].join(" "), CUT));
    const cx = x + S / 2, cy = y + S / 2;
    cut.push(path(`M${f(cx + BOLT)} ${f(cy)} A${BOLT} ${BOLT} 0 1 1 ${f(cx - BOLT)} ${f(cy)} A${BOLT} ${BOLT} 0 1 1 ${f(cx + BOLT)} ${f(cy)} Z`, CUT));
    // Each radius written just inside its own corner.
    const th = S < 60 ? 3 : 5;
    const at = (r: number, sx: number, sy: number) => {
      const s = `R${r}`, w = textWidth(s, th), inset = Math.max(r * 0.3, 2) + 2;
      const lx = sx < 0 ? x + inset : x + S - inset - w, ly = sy < 0 ? y + inset : y + S - inset - th;
      score.push(...text(s, lx, ly, th));
    };
    at(a, -1, -1); at(b, 1, -1); at(c, 1, 1); at(d, -1, 1);
    x += S + GAP;
  }
  const w = x - GAP + MARGIN, h = MARGIN * 2 + Math.max(...PLATES.map((p) => p.size));
  writeFileSync(join(OUT, "forms.svg"), svg(w, h, [["Labels (score)", score], ["Cut", cut]]));
  return { file: "forms.svg", w, h };
}

// A second small piece of 8 mm: does a longer cut buy a tighter radius there too?
const runs: [number, Strip[] | undefined, string][] = [[3, undefined, ""], [4, undefined, ""], [6, undefined, ""], [8, undefined, ""],
  [8, [{ t: 8, spacing: 2, piece: 40 }], "-L40"]];
for (const [t, strips, suffix] of runs) {
  const s = sheet(t, strips ?? matrix[t], suffix);
  console.log(`${s.file}: ${f(s.w)} × ${f(s.h)} mm, cut lines per strip ${s.lines.join(", ")}`);
}
for (const t of RIG) {
  const d = discs(t);
  console.log(`${d.file}: ${f(d.w)} × ${f(d.h)} mm`);
}
const fm = forms();
console.log(`${fm.file}: ${f(fm.w)} × ${f(fm.h)} mm`);
