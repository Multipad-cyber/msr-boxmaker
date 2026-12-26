// Test cuts: small sheets to cut on one's own machine and wood, and what the
// readings from them say. A card with a key for the kerf; bend-cut strips, a
// disc with a scale and corner forms for how a wood bends. The strips and forms
// are those of tools/flex-test, where the app's own numbers for poplar plywood
// come from, with the line spacings chosen for the board.

import { flexHoldsTo, flexLines, cutLinePositions, spacingFloor, type FlexPattern } from "./flex.js";
import type { Vec2 } from "./geometry.js";
import { DEFAULT_LAYER_COLORS, type LayerColors, linePath } from "./svg.js";

/** One piece of a test sheet: its lines in sheet coordinates, y down, mm. */
export interface TestPiece {
  name: string;
  /** Cut through. */
  cut: Vec2[][];
  /** Cut through, on the bend cuts' layer. */
  bend: Vec2[][];
  /** Lines engraved: names and scales. */
  score: Vec2[][];
}
export interface TestSheet { width: number; height: number; pieces: TestPiece[] }

const GAP = 4;

// --- a single-stroke font on a 4 × 6 grid, y down: scored, not filled.
const GLYPHS: Record<string, Vec2[][]> = {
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
  S: [[[4, 0], [0, 0], [0, 3], [4, 3], [4, 6], [0, 6]]],
  T: [[[0, 0], [4, 0]], [[2, 0], [2, 6]]],
};
const advance = (c: string) => (c === "." ? 2 : c === " " ? 3 : 5.5);
const textWidth = (s: string, h: number) => ([...s].reduce((w, c) => w + advance(c), 0) - 1.5) * (h / 6);

/** Lines spelling `s`, `h` mm high, its top left at (x, y). */
function text(s: string, x: number, y: number, h: number): Vec2[][] {
  const k = h / 6, out: Vec2[][] = [];
  for (const c of s) {
    for (const line of GLYPHS[c] ?? []) out.push(line.map(([a, b]): Vec2 => [x + a * k, y + b * k]));
    x += advance(c) * k;
  }
  return out;
}
const centred = (s: string, x: number, y: number, h: number) => text(s, x - textWidth(s, h) / 2, y, h);
const mm = (n: number) => String(Math.round(n * 100) / 100);

function arc(cx: number, cy: number, r: number, a0: number, a1: number): Vec2[] {
  const n = Math.max(4, Math.ceil((Math.abs(a1 - a0) * 180) / Math.PI / 3));
  return Array.from({ length: n + 1 }, (_, i): Vec2 => {
    const a = a0 + ((a1 - a0) * i) / n;
    return [cx + r * Math.cos(a), cy + r * Math.sin(a)];
  });
}

// ---------------------------------------------------------------- kerf

/** The kerfs the card tries, mm. */
export const KERF_STEPS = [0, 0.05, 0.1, 0.15, 0.2, 0.25, 0.3, 0.35, 0.4] as const;
/** The key's body as drawn, mm: what it measures short of this is the kerf. */
export const KEY_WIDTH = 40;
const FINGER = 10;

/**
 * A card with a notch for every kerf and a key to try in them, stood upright
 * like the wall next door. In a box both the finger and its notch are drawn for
 * the kerf, one wider and one narrower by it; here the finger stays as it is
 * and each notch takes both, so notch k grips just as a box drawn for k does.
 */
export function kerfTest(thickness: number): TestSheet {
  const t = Math.max(thickness, 0.5), rib = 9, label = 3;
  const w = KERF_STEPS.length * (FINGER + rib) + rib, h = t + 16;
  const top: Vec2[] = [[0, 0]], score: Vec2[][] = [];
  KERF_STEPS.forEach((k, i) => {
    const c = rib + i * (FINGER + rib) + FINGER / 2, half = FINGER / 2 - k;
    top.push([c - half, 0], [c - half, t], [c + half, t], [c + half, 0]);
    score.push(...centred(mm(k), c, t + 5, label));
  });
  const card: TestPiece = { name: "Kerf card", cut: [[...top, [w, 0], [w, h], [0, h], [0, 0]]], bend: [], score };
  // The key, a finger at either end: a second one for when the first is worn.
  const y0 = h + GAP, f = t + 2, body = 22;
  const a = (KEY_WIDTH - FINGER) / 2, b = a + FINGER;
  const y1 = y0 + f, y2 = y1 + body, y3 = y2 + f;
  const key: TestPiece = {
    name: "Key",
    cut: [[[0, y1], [a, y1], [a, y0], [b, y0], [b, y1], [KEY_WIDTH, y1], [KEY_WIDTH, y2], [b, y2], [b, y3], [a, y3], [a, y2], [0, y2], [0, y1]]],
    bend: [], score: centred(`T${mm(t)}`, KEY_WIDTH / 2, y1 + body / 2 - 2, 4),
  };
  return { width: w, height: y3, pieces: [card, key] };
}

// ---------------------------------------------------------------- bending

const HANDLE = 20, PATTERN = 80, HEIGHT = 50;
/** The disc's radius, mm. */
export const DISC_RADIUS = 25;
/** Corner radii of the forms, mm, smallest first. */
export const FORM_RADII = [5, 8, 12, 16, 20, 25, 30, 35] as const;
const TOOTH = 8, BAR = 10;

const stripPattern = (distance: number): FlexPattern => ({ distance, connection: 3, width: 20 });

/**
 * The line spacings of the strips for a board, mm: in poplar the first would
 * bend to about R10, or as tight as the board's closest lines go, and the
 * others to about 1.6 and 2.5 times that, all within what the forms measure.
 */
export function stripSpacings(thickness: number): number[] {
  const t = Math.max(thickness, 0.5);
  let first = spacingFloor(t);
  while (first < 1.5 * t && holdsInside(first + 0.1, t) <= 10) first += 0.1;
  return [1, 1.3, 1.65].map((f) => Math.round(first * f * 10) / 10);
}

/** The tightest inside radius a strip of this spacing holds in poplar. */
const holdsInside = (spacing: number, t: number) => flexHoldsTo(stripPattern(spacing), HEIGHT, t, { k: 0, stiffness: 1 }) - t;

/** Three strips in different spacings and the disc to wrap them round, all from the board to test. */
export function bendTest(thickness: number, kerf: number): TestSheet {
  const t = Math.max(thickness, 0.5), pieces: TestPiece[] = [], length = 2 * HANDLE + PATTERN;
  let y = 0;
  for (const s of stripSpacings(t)) {
    const y0 = y, y1 = y + HEIGHT, c = HANDLE / 2, n = (TOOTH - kerf) / 2;
    pieces.push({
      name: `Strip S${mm(s)}`,
      // A notch under its name for the disc's tooth.
      cut: [[[0, y0], [length, y0], [length, y1], [c + n, y1], [c + n, y1 - t - 0.3], [c - n, y1 - t - 0.3], [c - n, y1], [0, y1], [0, y0]]],
      bend: flexLines(HANDLE, HANDLE + PATTERN, y0, y1, stripPattern(s), 0.1),
      score: [...text(`T${mm(t)}`, 2.5, y0 + 6, 3.5), ...text(`S${mm(s)}`, 2.5, y0 + 15, 3.5)],
    });
    y = y1 + GAP;
  }
  pieces.push(disc(length + GAP + Math.max(HANDLE + 2, DISC_RADIUS), t + DISC_RADIUS, t, kerf));
  return { width: length + GAP + HANDLE + 2 + 2 * DISC_RADIUS, height: y - GAP, pieces };
}

/**
 * A disc with a straight run as long as a strip's handle, a tooth on it for the
 * strip's notch, and a scale in mm round the rim from where the strip's cuts begin.
 */
function disc(ox: number, oy: number, t: number, kerf: number): TestPiece {
  const R = DISC_RADIUS, at = (a: number, r = R): Vec2 => [ox + r * Math.cos(a), oy + r * Math.sin(a)];
  const xa = ox - HANDLE - 2, top = oy - R, c = ox - HANDLE / 2, n = (TOOTH + kerf) / 2;
  const toBar = Math.asin((R - BAR) / R), toEnd = Math.acos((HANDLE + 2) / R);
  const a0 = -Math.PI / 2, a1 = Math.PI + Math.min(toBar, toEnd);
  const outline: Vec2[] = [[xa, top], [c - n, top], [c - n, top - t], [c + n, top - t], [c + n, top], ...arc(ox, oy, R, a0, a1)];
  if (toBar < toEnd) outline.push([xa, top + BAR]);
  outline.push([xa, top]);
  const score: Vec2[][] = [];
  const last = Math.min(PATTERN + 10, Math.floor((a1 - a0) * R) - 4);
  for (let s = 0; s <= last; s++) {
    const a = a0 + s / R, len = s % 10 === 0 ? 5 : s % 5 === 0 ? 3.5 : 2;
    score.push([at(a), at(a, R - len)]);
    if (s % 10 === 0) {
      const [cx, cy] = at(a, R - len - 3.5);
      score.push(...centred(String(s), cx, cy - 1.1, 2.2));
    }
  }
  return { name: `Disc R${R}`, cut: [outline], bend: [], score };
}

/** Two plates with a different radius on every corner, and a hole to bolt several of each together. */
export function bendForms(): TestSheet {
  const pieces: TestPiece[] = [], q = Math.PI / 2, bolt = 3;
  let x = 0;
  for (const [size, radii] of [[50, FORM_RADII.slice(0, 4)], [80, FORM_RADII.slice(4)]] as const) {
    const [a, b, c, d] = radii, x1 = x + size, h = size < 60 ? 3 : 5;
    const outline: Vec2[] = [
      ...arc(x + a, a, a, 2 * q, 3 * q), ...arc(x1 - b, b, b, -q, 0),
      ...arc(x1 - c, size - c, c, 0, q), ...arc(x + d, size - d, d, q, 2 * q),
    ];
    outline.push(outline[0]);
    const score: Vec2[][] = [];
    const name = (r: number, right: boolean, low: boolean) => {
      const s = `R${r}`, inset = Math.max(r * 0.3, 2) + 2;
      score.push(...text(s, right ? x1 - inset - textWidth(s, h) : x + inset, low ? size - inset - h : inset, h));
    };
    name(a, false, false); name(b, true, false); name(c, true, true); name(d, false, true);
    pieces.push({ name: `Form R${a} to R${d}`, cut: [arc(x + size / 2, size / 2, bolt, 0, 4 * q), outline], bend: [], score });
    x = x1 + GAP;
  }
  return { width: x - GAP, height: 80, pieces };
}

/** What was read off one strip. */
export interface StripReading {
  spacing: number;
  /** The smallest form it went round, mm. */
  held?: number;
  /** Where its last cut line came to lie on the disc's scale, mm. */
  scale?: number;
}

/** What the scale shows at a strip's last cut line if the inside face did not close up at all, mm. */
export function flatReading(spacing: number): number {
  return cutLinePositions(0, PATTERN, spacing).at(-1) ?? PATTERN;
}

/**
 * The wood that gives these readings, or null for what they do not tell.
 *
 * Stiffness: the limit lies between the smallest form that went and the next
 * one down, so it is taken half way (as a ratio), against what poplar holds.
 * A strip that went round the smallest form only says "at least this tight",
 * so it counts only if no other strip says more.
 *
 * K-factor: between the first and the last line the inside face closed up by
 * k · t · angle; a reading no wood could give (k outside 0 to 1) is left out.
 */
export function fitWood(thickness: number, readings: StripReading[]): { stiffness: number | null; k: number | null } {
  const t = Math.max(thickness, 0.5);
  const radii: readonly number[] = FORM_RADII;
  const all = readings.filter((r) => r.held !== undefined && radii.includes(r.held));
  const telling = all.filter((r) => r.held !== radii[0]);
  const logs = (telling.length ? telling : all).map((r) => {
    const i = radii.indexOf(r.held!);
    const limit = i > 0 ? Math.sqrt(radii[i] * radii[i - 1]) : radii[0];
    return Math.log(limit / holdsInside(r.spacing, t));
  });
  const ks = readings.flatMap((r) => {
    if (r.scale === undefined) return [];
    const flat = flatReading(r.spacing), angle = (r.scale - (PATTERN - flat)) / DISC_RADIUS;
    const k = angle > 0 ? (flat - r.scale) / (angle * t) : NaN;
    return k >= 0 && k <= 1 ? [k] : [];
  });
  const mean = (l: number[]) => l.reduce((a, b) => a + b, 0) / l.length;
  return {
    stiffness: logs.length ? Math.min(10, Math.max(0.1, Math.round(Math.exp(mean(logs)) * 20) / 20)) : null,
    k: ks.length ? Math.round(mean(ks) * 100) / 100 : null,
  };
}

/** The sheet as an SVG file, one group a piece, on the layers a box's file uses. */
export function testSheetSvg(sheet: TestSheet, colors: Partial<LayerColors> = {}): string {
  const c = { ...DEFAULT_LAYER_COLORS, ...colors }, m = 5, w = mm(sheet.width + 2 * m), h = mm(sheet.height + 2 * m);
  const lines = (l: Vec2[][], stroke: string) => l.map((p) => `    <path d="${linePath(p)}" fill="none" stroke="${stroke}" stroke-width="0.1"/>`);
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" width="${w}mm" height="${h}mm" viewBox="${-m} ${-m} ${w} ${h}">`,
    // Within a piece the outline comes last, so it does not drop out before the rest is done.
    ...sheet.pieces.flatMap((p) => [`  <g inkscape:label="${p.name}">`, ...lines(p.score, c.score), ...lines(p.bend, c.bendCuts), ...lines(p.cut, c.cut), "  </g>"]),
    "</svg>",
  ].join("\n");
}
