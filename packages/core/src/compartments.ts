// Compartments: a rectangle box's dividers, edited a piece at a time.
//
// A rectangle's divider is stored as a run: one board standing at `position`,
// from the divider `from` to the divider `to` (by id), or to a wall where it
// has none. A run is cut where other dividers meet it into pieces: those are
// what the box view selects, moves and deletes.
//
// Every edit goes through a grid: each line the dividers stand on, cut into
// cells wherever a line across it stands, each cell filled or not. The edit
// fills or empties cells; then cells left hanging - ending in mid-air, with
// no wall and no divider to hold them - are emptied, until none hang. What is
// left comes back as runs, each the longest stretch of filled cells on its
// line, ending on a wall or on a divider. So two pieces on one line that
// touch become one board, and crossing boards are slotted into each other.

import type { Vec2 } from "./geometry.js";
import { type BoxParams, type Divider, boxDividers, clampDividerPosition, dividerLimits, innerRange, runExtent } from "./box.js";

type Axis = "x" | "y";

/** One piece of a divider: a stretch of a run between two places something meets it. */
export interface Piece {
  /** Names it while it is selected: the run's id and where along it the piece lies. */
  key: string;
  /** Id of the run (the divider, one board) it is part of. */
  run: string;
  axis: Axis;
  /** Where the run stands, as Divider.position. */
  position: number;
  thickness: number;
  /** Where it starts and ends along the run, measured as runExtent does. */
  from: number;
  to: number;
}

/** The layouts the presets offer. */
export const DIVIDER_PRESETS = [
  "none", "across2", "across3", "deep2", "grid2x2", "grid3x2", "grid3x3", "oneTwo", "trayThree", "threeOverTwo",
] as const;
export type DividerPreset = (typeof DIVIDER_PRESETS)[number];

/** Thinnest compartment a moved piece may leave beside it, mm. */
const MIN_ROOM = 2;
/** A piece moved or added this close to a line beside it joins that line, mm. */
const SNAP = 1;
/** Lines closer than this stand at the same place, mm. */
const SAME = 1e-3;
const EPS = 1e-6;

const cross = (a: Axis): Axis => (a === "x" ? "y" : "x");
const isRect = (p: BoxParams) => p.shape === "rectangle";
/** How far a divider of this axis may stand from its first wall: across the box. */
const room = (p: BoxParams, a: Axis) => { const [s, e] = innerRange(p, a); return e - s; };
/** How long a run of this axis is, wall to wall. */
const reach = (p: BoxParams, a: Axis) => room(p, cross(a));
const rectDividers = (p: BoxParams) => (isRect(p) ? boxDividers(p) : []);
const placed = (p: BoxParams, d: Divider) => clampDividerPosition(p, d, d.position);

// ---------------------------------------------------------------- pieces

/** Every piece of every divider of a rectangle box. */
export function dividerPieces(p: BoxParams): Piece[] {
  const ds = rectDividers(p);
  const out: Piece[] = [];
  for (const d of ds) {
    const [s, e] = runExtent(p, d, ds), q = placed(p, d);
    const stops = [s, e];
    for (const o of ds) {
      if (o.axis === d.axis) continue;
      const oq = placed(p, o);
      if (oq <= s + EPS || oq >= e - EPS) continue;
      const [os, oe] = runExtent(p, o, ds);
      if (q >= os - EPS && q <= oe + EPS) stops.push(oq);
    }
    stops.sort((a, b) => a - b);
    for (let i = 0; i + 1 < stops.length; i++) {
      if (stops[i + 1] - stops[i] < EPS) continue;
      out.push({ key: pieceKey(d.id, stops[i], stops[i + 1]), run: d.id, axis: d.axis, position: q, thickness: d.thickness, from: stops[i], to: stops[i + 1] });
    }
  }
  return out;
}

const pieceKey = (run: string, from: number, to: number) => `${run}#${from.toFixed(2)}~${to.toFixed(2)}`;

/** The piece a selection names, as the box stands now; null if it is gone, or the selection is not a piece. */
export function pieceOf(p: BoxParams, key: string | null): Piece | null {
  const m = key ? /^(.*)#(-?[\d.]+)~(-?[\d.]+)$/.exec(key) : null;
  if (!m) return null;
  const mid = (+m[2] + +m[3]) / 2;
  const mine = dividerPieces(p).filter((x) => x.run === m[1]);
  return mine.find((x) => x.key === key) ?? mine.find((x) => mid >= x.from - EPS && mid <= x.to + EPS) ?? null;
}

/** The piece of a run at a point along it, measured as runExtent does. */
export function pieceAt(p: BoxParams, run: string, along: number): Piece | null {
  const mine = dividerPieces(p).filter((x) => x.run === run);
  return mine.find((x) => along >= x.from - EPS && along <= x.to + EPS) ?? mine[0] ?? null;
}

/** Whether a selection names a piece rather than a whole board. */
export const isPieceKey = (key: string | null): boolean => !!key && key.includes("#");
/** The run a selection belongs to: a piece's board, or the board itself. */
export const runOfKey = (key: string): string => key.split("#")[0];

/** Free room on either side of a piece, to the next divider beside its stretch or the wall, mm. */
export function pieceGaps(p: BoxParams, piece: Piece): [number, number] {
  const [lo, hi] = besides(p, piece);
  return [piece.position - piece.thickness / 2 - lo, hi - piece.position - piece.thickness / 2];
}

/** Faces of the nearest dividers (or walls) either side of a piece's stretch. */
function besides(p: BoxParams, piece: Piece): [number, number] {
  let lo = 0, hi = room(p, piece.axis);
  const ds = rectDividers(p);
  for (const o of ds) {
    if (o.axis !== piece.axis) continue;
    const oq = placed(p, o);
    if (Math.abs(oq - piece.position) < SAME) continue;
    const [os, oe] = runExtent(p, o, ds);
    if (Math.min(oe, piece.to) - Math.max(os, piece.from) <= EPS) continue;
    if (oq < piece.position) lo = Math.max(lo, oq + o.thickness / 2);
    else hi = Math.min(hi, oq - o.thickness / 2);
  }
  return [lo, hi];
}

/** Where a piece may be moved to: clear of the dividers beside its stretch, and of the walls. */
export function pieceLimits(p: BoxParams, piece: Piece): [number, number] {
  const [wlo, whi] = dividerLimits(p, { id: "", axis: piece.axis, position: 0, thickness: piece.thickness });
  const [lo, hi] = besides(p, piece);
  const a = Math.max(wlo, lo > 0 ? lo + piece.thickness / 2 + MIN_ROOM : wlo);
  const b = Math.min(whi, hi < room(p, piece.axis) ? hi - piece.thickness / 2 - MIN_ROOM : whi);
  return [a, Math.max(a, b)];
}

// ---------------------------------------------------------------- the grid

interface Line {
  axis: Axis;
  position: number;
  /** Where lines across it stand, with the walls at both ends. */
  cuts: number[];
  /** Per stretch between two cuts: the board's thickness, or 0 where none stands. */
  cells: number[];
}

interface Grid {
  p: BoxParams;
  lines: Line[];
}

function lineAt(g: Grid, axis: Axis, position: number): Line | undefined {
  return g.lines.find((l) => l.axis === axis && Math.abs(l.position - position) < SAME);
}

function toGrid(p: BoxParams, ds: Divider[] = rectDividers(p)): Grid {
  const g: Grid = { p, lines: [] };
  for (const d of ds) {
    const q = placed(p, d);
    if (!lineAt(g, d.axis, q)) g.lines.push({ axis: d.axis, position: q, cuts: [], cells: [] });
  }
  for (const l of g.lines) {
    const L = reach(p, l.axis);
    const across = g.lines.filter((o) => o.axis !== l.axis && o.position > EPS && o.position < L - EPS).map((o) => o.position);
    l.cuts = [0, ...[...new Set(across)].sort((a, b) => a - b), L];
    l.cells = new Array(l.cuts.length - 1).fill(0);
  }
  for (const d of ds) {
    const [s, e] = runExtent(p, d, ds);
    fill(lineAt(g, d.axis, placed(p, d))!, s, e, d.thickness, true);
  }
  return g;
}

/** Fills (or empties, with 0) the cells of a line between two points along it. */
function fill(l: Line, a: number, b: number, thickness: number, thickest = false) {
  for (let i = 0; i < l.cells.length; i++) {
    const mid = (l.cuts[i] + l.cuts[i + 1]) / 2;
    if (mid > Math.min(a, b) && mid < Math.max(a, b)) l.cells[i] = thickest ? Math.max(l.cells[i], thickness) : thickness;
  }
}

/** A new line in the grid, or the one already standing there; the lines across it are cut where it stands. */
function addLine(g: Grid, axis: Axis, position: number): Line {
  const there = lineAt(g, axis, position);
  if (there) return there;
  const L = reach(g.p, axis);
  const across = g.lines.filter((o) => o.axis !== axis).map((o) => o.position).sort((a, b) => a - b);
  const l: Line = { axis, position, cuts: [0, ...across, L], cells: new Array(across.length + 1).fill(0) };
  for (const o of g.lines) {
    if (o.axis === axis) continue;
    const i = o.cuts.findIndex((c, k) => k > 0 && c > position);
    if (i < 0) continue;
    o.cuts.splice(i, 0, position);
    o.cells.splice(i - 1, 0, o.cells[i - 1]);
  }
  g.lines.push(l);
  return l;
}

/** The board standing on a line at a point along it: its thickness there, 0 if none. */
function boardAt(l: Line, along: number): number {
  const k = l.cuts.findIndex((c) => Math.abs(c - along) < SAME);
  if (k >= 0) return Math.max(k > 0 ? l.cells[k - 1] : 0, k < l.cells.length ? l.cells[k] : 0);
  const i = l.cuts.findIndex((c, j) => j > 0 && c > along) - 1;
  return i >= 0 ? l.cells[i] : 0;
}

/**
 * Empties what hangs: a stretch whose end is neither at a wall nor on a
 * board across it. Repeated, since emptying one can leave another hanging.
 */
function trim(g: Grid) {
  for (let changed = true; changed; ) {
    changed = false;
    for (const l of g.lines) {
      const L = l.cuts[l.cuts.length - 1];
      const held = (at: number) => {
        if (at < EPS || at > L - EPS) return true;
        const o = lineAt(g, cross(l.axis), at);
        return !!o && boardAt(o, l.position) > 0;
      };
      for (let i = 0; i < l.cells.length; i++) {
        if (!l.cells[i]) continue;
        const starts = i === 0 || !l.cells[i - 1], ends = i === l.cells.length - 1 || !l.cells[i + 1];
        if ((starts && !held(l.cuts[i])) || (ends && !held(l.cuts[i + 1]))) {
          l.cells[i] = 0;
          changed = true;
        }
      }
    }
  }
}

/** Keeps this id for the run on this line through this point, if one comes out of the grid there. */
interface Pin { axis: Axis; position: number; at: number; id: string }

/**
 * The grid back as dividers: each stretch of filled cells one run. A run
 * keeps the id of the divider it grew out of where it can, so a board stays
 * selected and named as it was; the polygon's dividers stay as they are.
 */
function fromGrid(g: Grid, pins: Pin[] = []): Divider[] {
  const p = g.p;
  const old = rectDividers(p);
  interface Run { axis: Axis; position: number; thickness: number; s: number; e: number; id?: string; from?: string; to?: string }
  const runs: Run[] = [];
  for (const l of g.lines)
    for (let i = 0; i < l.cells.length; ) {
      if (!l.cells[i]) { i++; continue; }
      let j = i, t = 0;
      while (j < l.cells.length && l.cells[j]) t = Math.max(t, l.cells[j++]);
      runs.push({ axis: l.axis, position: l.position, thickness: t, s: l.cuts[i], e: l.cuts[j] });
      i = j;
    }
  const used = new Set<string>();
  const onLine = (r: Run, axis: Axis, position: number) => r.axis === axis && Math.abs(r.position - position) < SAME;
  for (const pin of pins) {
    const r = runs.find((x) => !x.id && onLine(x, pin.axis, pin.position) && pin.at >= x.s - EPS && pin.at <= x.e + EPS);
    if (r && !used.has(pin.id)) { r.id = pin.id; used.add(pin.id); }
  }
  for (const r of runs) {
    if (r.id) continue;
    let best: Divider | undefined, most = 0;
    for (const d of old) {
      if (used.has(d.id) || !onLine(r, d.axis, placed(p, d))) continue;
      const [s, e] = runExtent(p, d, old);
      const overlap = Math.min(e, r.e) - Math.max(s, r.s);
      if (overlap > most + EPS) { most = overlap; best = d; }
    }
    if (best) { r.id = best.id; used.add(best.id); }
  }
  const taken = new Set([...p.dividers.map((d) => d.id), ...used]);
  let n = 1;
  for (const r of runs) {
    if (r.id) continue;
    while (taken.has(`divider-${n}`)) n++;
    r.id = `divider-${n}`;
    taken.add(r.id);
  }
  // Each end on the run across it there; a wall's end names none.
  const across = (r: Run, at: number) => {
    if (at < EPS || at > reach(p, r.axis) - EPS) return undefined;
    return runs.find((o) => onLine(o, cross(r.axis), at) && r.position >= o.s - EPS && r.position <= o.e + EPS)?.id;
  };
  for (const r of runs) { r.from = across(r, r.s); r.to = across(r, r.e); }
  const order = new Map(p.dividers.map((d, i) => [d.id, i]));
  const made: Divider[] = runs
    .sort((a, b) => (order.get(a.id!) ?? Infinity) - (order.get(b.id!) ?? Infinity))
    .map((r) => ({
      id: r.id!, axis: r.axis, position: r.position, thickness: r.thickness,
      ...(r.from ? { from: r.from } : {}), ...(r.to ? { to: r.to } : {}),
    }));
  return [...p.dividers.filter((d) => d.pair != null), ...made];
}

// ---------------------------------------------------------------- edits

/** The dividers tidied up: touching pieces on one line made one board, nothing left hanging. */
export function normalizeDividers(p: BoxParams, pins: Pin[] = []): Divider[] {
  if (!isRect(p)) return p.dividers;
  const g = toGrid(p);
  trim(g);
  return fromGrid(g, pins);
}

/** Takes a piece out; whatever ended only on it goes too. */
export function removePiece(p: BoxParams, key: string): Divider[] {
  const piece = pieceOf(p, key);
  if (!piece) return p.dividers;
  const g = toGrid(p);
  fill(lineAt(g, piece.axis, piece.position)!, piece.from, piece.to, 0);
  trim(g);
  return fromGrid(g);
}

/** Takes a whole board out, every piece of it; whatever ended only on it goes too. */
export function removeRun(p: BoxParams, id: string): Divider[] {
  const d = rectDividers(p).find((x) => x.id === id);
  if (!d) return p.dividers.filter((x) => x.id !== id);
  const [s, e] = runExtent(p, d);
  const g = toGrid(p);
  fill(lineAt(g, d.axis, placed(p, d))!, s, e, 0);
  trim(g);
  return fromGrid(g);
}

/** Where a piece or board moved to `position` lands: within its limits, onto a line beside it if that is close. */
function landing(p: BoxParams, piece: Piece, position: number): number {
  const [lo, hi] = pieceLimits(p, piece);
  let q = Math.min(Math.max(position, lo), hi);
  for (const d of rectDividers(p)) {
    const dq = placed(p, d);
    if (d.axis === piece.axis && Math.abs(dq - q) < SNAP && dq >= lo - EPS && dq <= hi + EPS) q = dq;
  }
  return q;
}

/**
 * Moves one piece to stand at `position`, the rest of its board staying put.
 * The dividers its ends stood on reach over to it where they have to; what
 * that leaves hanging at the old place goes. Returns the piece's new key.
 */
export function movePiece(p: BoxParams, key: string, position: number): { dividers: Divider[]; key: string } {
  const piece = pieceOf(p, key);
  if (!piece) return { dividers: p.dividers, key };
  const dividers = moveStretch(p, piece, position);
  const moved = pieceAt({ ...p, dividers }, piece.run, (piece.from + piece.to) / 2);
  return { dividers, key: moved?.key ?? key };
}

/** Moves a whole board, as movePiece moves a piece; what ends on it goes along. */
export function moveRun(p: BoxParams, id: string, position: number): Divider[] {
  const d = rectDividers(p).find((x) => x.id === id);
  if (!d) return p.dividers;
  const [s, e] = runExtent(p, d);
  return moveStretch(p, { key: "", run: id, axis: d.axis, position: placed(p, d), thickness: d.thickness, from: s, to: e }, position);
}

/**
 * Moves a stretch of a line across. Every divider meeting it there follows:
 * one that ended on it reaches over to the new place, or is cut back to it;
 * one crossing it still crosses it. The stretch keeps its board's id.
 */
function moveStretch(p: BoxParams, piece: Piece, position: number): Divider[] {
  const q0 = piece.position, q1 = landing(p, piece, position);
  if (Math.abs(q1 - q0) < SAME) return p.dividers;
  const g = toGrid(p);
  const meeting = g.lines.filter((o) => o.axis !== piece.axis && o.position >= piece.from - EPS && o.position <= piece.to + EPS && boardAt(o, q0) > 0);
  fill(lineAt(g, piece.axis, q0)!, piece.from, piece.to, 0);
  fill(addLine(g, piece.axis, q1), piece.from, piece.to, piece.thickness);
  for (const o of meeting) {
    if (boardAt(o, q1) > 0) continue;
    fill(o, q0, q1, boardAt(o, q0));
  }
  trim(g);
  return fromGrid(g, [{ axis: piece.axis, position: q1, at: (piece.from + piece.to) / 2, id: piece.run }]);
}

/**
 * A new piece splitting the compartment round a point, `at` measured from the
 * inner faces of the left and front walls: across it, from the divider or
 * wall on one side to the one on the other. Returns it as the piece to select.
 */
export function addPiece(p: BoxParams, axis: Axis, at: Vec2, thickness: number): { dividers: Divider[]; key: string | null } {
  if (!isRect(p)) return { dividers: p.dividers, key: null };
  const along = axis === "x" ? at[1] : at[0];
  // First where it would run from and to, then kept clear of what stands beside that.
  const extent = (q: number): [number, number] => {
    const g = toGrid(p);
    addLine(g, axis, q);
    let s = 0, e = reach(p, axis);
    for (const o of g.lines)
      if (o.axis !== axis && boardAt(o, q) > 0) {
        if (o.position <= along) s = Math.max(s, o.position);
        else e = Math.min(e, o.position);
      }
    return [s, e];
  };
  const raw = axis === "x" ? at[0] : at[1];
  const [s0, e0] = extent(raw);
  const probe: Piece = { key: "", run: "", axis, position: raw, thickness, from: s0, to: e0 };
  const q = landing(p, probe, raw);
  const [s, e] = extent(q);
  if (e - s < thickness) return { dividers: p.dividers, key: null };
  const g = toGrid(p);
  fill(addLine(g, axis, q), s, e, thickness, true);
  trim(g);
  const dividers = fromGrid(g);
  const mine = dividerPieces({ ...p, dividers }).find((x) => x.axis === axis && Math.abs(x.position - q) < SAME && along >= x.from - EPS && along <= x.to + EPS);
  return { dividers, key: mine?.key ?? null };
}

/**
 * Spaces evenly the lines beside a piece's stretch - every line of dividers
 * parallel to it that stands somewhere along that stretch - from wall to wall.
 */
export function evenOut(p: BoxParams, piece: Piece): Divider[] {
  const ds = rectDividers(p);
  const lines = new Map<number, Divider[]>();
  for (const d of ds) {
    if (d.axis !== piece.axis) continue;
    const [s, e] = runExtent(p, d, ds);
    if (Math.min(e, piece.to) - Math.max(s, piece.from) <= EPS) continue;
    const q = placed(p, d);
    const key = [...lines.keys()].find((k) => Math.abs(k - q) < SAME) ?? q;
    lines.set(key, [...(lines.get(key) ?? []), d]);
  }
  const order = [...lines.entries()].sort((a, b) => a[0] - b[0]);
  const thick = order.map(([, l]) => Math.max(...l.map((d) => d.thickness)));
  const gap = (room(p, piece.axis) - thick.reduce((a, b) => a + b, 0)) / (order.length + 1);
  const to = new Map<string, number>();
  let cursor = 0;
  order.forEach(([, l], i) => {
    cursor += gap + thick[i] / 2;
    for (const d of l) to.set(d.id, cursor);
    cursor += thick[i] / 2;
  });
  return normalizeDividers({ ...p, dividers: p.dividers.map((d) => (to.has(d.id) ? { ...d, position: to.get(d.id)! } : d)) });
}

/** A whole board across the box, wall to wall, where `position` says. */
export function addRun(p: BoxParams, axis: Axis, position: number, thickness: number): { dividers: Divider[]; id: string } {
  const g = toGrid(p);
  const q = clampDividerPosition(p, { id: "", axis, position, thickness }, position);
  fill(addLine(g, axis, q), 0, reach(p, axis), thickness, true);
  trim(g);
  const dividers = fromGrid(g);
  const id = dividers.find((d) => d.pair == null && d.axis === axis && Math.abs(d.position - q) < SAME)?.id ?? "";
  return { dividers, id };
}

// ---------------------------------------------------------------- presets

interface Stroke {
  axis: Axis;
  /** The k-th of n even splits across the box. */
  k: number;
  n: number;
  /** Index of the stroke it starts at, or ends at; none runs to the wall. */
  from?: number;
  to?: number;
}

const PRESETS: Record<DividerPreset, Stroke[]> = {
  none: [],
  across2: [{ axis: "x", k: 1, n: 2 }],
  across3: [{ axis: "x", k: 1, n: 3 }, { axis: "x", k: 2, n: 3 }],
  deep2: [{ axis: "y", k: 1, n: 2 }],
  grid2x2: [{ axis: "x", k: 1, n: 2 }, { axis: "y", k: 1, n: 2 }],
  grid3x2: [{ axis: "x", k: 1, n: 3 }, { axis: "x", k: 2, n: 3 }, { axis: "y", k: 1, n: 2 }],
  grid3x3: [{ axis: "x", k: 1, n: 3 }, { axis: "x", k: 2, n: 3 }, { axis: "y", k: 1, n: 3 }, { axis: "y", k: 2, n: 3 }],
  // A big compartment on the left, two on the right.
  oneTwo: [{ axis: "x", k: 1, n: 2 }, { axis: "y", k: 1, n: 2, from: 0 }],
  // A long tray along the front, three behind it.
  trayThree: [{ axis: "y", k: 1, n: 3 }, { axis: "x", k: 1, n: 3, from: 0 }, { axis: "x", k: 2, n: 3, from: 0 }],
  // Two at the front, three behind.
  threeOverTwo: [{ axis: "y", k: 1, n: 2 }, { axis: "x", k: 1, n: 2, to: 0 }, { axis: "x", k: 1, n: 3, from: 0 }, { axis: "x", k: 2, n: 3, from: 0 }],
};

/**
 * A preset's dividers for this box, `thickness` thick, splitting it into
 * even compartments; a polygon's dividers stay as they are.
 */
export function presetDividers(p: BoxParams, preset: DividerPreset, thickness: number): Divider[] {
  const strokes = PRESETS[preset];
  const taken = new Set(p.dividers.filter((d) => d.pair != null).map((d) => d.id));
  const ids: string[] = [];
  for (let n = 1; ids.length < strokes.length; n++) if (!taken.has(`divider-${n}`)) ids.push(`divider-${n}`);
  const made: Divider[] = strokes.map((s, i) => {
    const L = room(p, s.axis);
    const w = (L - (s.n - 1) * thickness) / s.n;
    return {
      id: ids[i], axis: s.axis, position: s.k * w + (s.k - 0.5) * thickness, thickness,
      ...(s.from != null ? { from: ids[s.from] } : {}), ...(s.to != null ? { to: ids[s.to] } : {}),
    };
  });
  const next = { ...p, dividers: [...p.dividers.filter((d) => d.pair != null), ...made] };
  return normalizeDividers(next);
}

/** The preset's lines as drawn in its picture: per line its axis, position across and stretch along, all as fractions of the inside. */
export function presetLines(p: BoxParams, preset: DividerPreset): { axis: Axis; at: number; from: number; to: number }[] {
  const q = { ...p, shape: "rectangle" as const, dividers: presetDividers({ ...p, shape: "rectangle", dividers: [] }, preset, 3) };
  return rectDividers(q).map((d) => {
    const [s, e] = runExtent(q, d);
    return { axis: d.axis, at: placed(q, d) / room(q, d.axis), from: s / reach(q, d.axis), to: e / reach(q, d.axis) };
  });
}
