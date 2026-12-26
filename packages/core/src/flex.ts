// Bending plywood: cuts across a strip so it can be curved, and the bend a flat
// strip describes once it is.
//
// Plywood will not bend across its own board, but a strip sawn into teeth will.
// The cuts are staggered - every other line is cut from the other edge, and
// every line is broken into pieces with gaps left standing between them - so
// the strip holds together as a staircase of webs while every fibre is cut
// somewhere along its way round the bend. The strip bends about a layer inside
// its own thickness that keeps its length: the outside face opens out, the
// inside face closes up, so a bend is cut as long as that layer's arc. `k`
// says where it lies, as sheet metal's K-factor does.
//
// A bent part is stored the way it is cut - flat - and `Panel.bend` says which
// stretches of it get rolled up. That keeps the cut file honest and lets the
// 3D view show the box as it will stand.

import type { Vec2 } from "./geometry.js";

/**
 * What the cuts look like. Most keep the straight lines' layout - lines a
 * spacing apart, each broken into staggered pieces with gaps left standing -
 * and change only what a piece looks like (flexShapes.ts draws them):
 *
 * - `straight`: straight pieces. The only style tested on wood.
 * - `wave`, `zigzag`, `steps`: pieces that sway from side to side, every line
 *   alike, so the strips between them keep their width.
 * - `arc`: every line bowed once up the wall.
 * - `lens`, `diamond`: pieces that open into a slot in their middle, which
 *   falls out: room for the inside face to close up into.
 * - `bone`: each piece one closed slot, a lens pinched into a neck and a
 *   round bulb at each end that stops in the wood.
 * - `hex`: pieces that fork at both ends, the forks of neighbouring lines
 *   reaching past each other - a honeycomb.
 * - `spiral`: every line runs from edge to edge and curls into double spirals
 *   on its way; the wood between a spiral's two arms is a small spring
 *   (tools/flex-fem, section 4). Far softer, and so far only simulated.
 *
 * Any style but spirals and bones (which have their own) can end its cuts in
 * round holes (BendCuts.holes).
 */
export const CUT_STYLES = ["straight", "wave", "zigzag", "steps", "arc", "lens", "diamond", "bone", "hex", "spiral"] as const;
export type CutStyle = (typeof CUT_STYLES)[number];

/**
 * What a style takes. `pieces`: it is broken into pieces as straight lines
 * are (by hand: piece length and gap). `amount`: how far it strays from a
 * straight line, as a share of the spacing on auto. `holes`: its cut ends
 * can run into holes. `rated`: how its "holds to" is known - from test
 * strips, from the simulation, or taken over from straight lines.
 */
export const STYLE_INFO: Record<CutStyle, { pieces: boolean; amount: number; holes: boolean; rated: "tested" | "simulated" | "estimate" }> = {
  straight: { pieces: true, amount: 0, holes: true, rated: "tested" },
  wave: { pieces: true, amount: 0.8, holes: true, rated: "estimate" },
  zigzag: { pieces: true, amount: 0.8, holes: true, rated: "estimate" },
  steps: { pieces: true, amount: 0.8, holes: true, rated: "estimate" },
  arc: { pieces: true, amount: 1.5, holes: true, rated: "estimate" },
  lens: { pieces: true, amount: 0.4, holes: true, rated: "estimate" },
  diamond: { pieces: true, amount: 0.5, holes: true, rated: "estimate" },
  bone: { pieces: true, amount: 0.7, holes: false, rated: "estimate" },
  hex: { pieces: false, amount: 0, holes: true, rated: "estimate" },
  spiral: { pieces: false, amount: 0, holes: false, rated: "simulated" },
};

/** The slot styles: their amount is a slot's width, never more than this share of the spacing. */
export const SLOT_STYLES: readonly CutStyle[] = ["lens", "diamond", "bone"];
export const MAX_SLOT = 0.8;

/**
 * Bones, in line spacings: the round ends 0.45 across as cut (FlexPattern.hole
 * carries them), at most 0.8. The neck between an end and the lens is 0.4 of
 * an end's width, and the lens starts 1.4 end-radii past an end's middle.
 */
export const BONE = { bulb: 0.45, maxBulb: 0.8, neck: 0.4, gap: 1.4 } as const;

/**
 * What else of a style can be set by hand. Whatever is left out keeps the
 * style's own proportions, sized from the line spacing; cutShape fills it in.
 */
export interface CutShape {
  /** Styles in pieces: `width` is kept as given, not stretched so that whole pieces fill the line. */
  exact?: boolean;
  /** Waves, zigzags, steps: how far up a line they repeat, mm. */
  repeat?: number;
  /** Lenses, diamonds: how much of a cut the slot takes, 0 to 1. */
  open?: number;
  /** Bones: the neck's width, as a share of the round end's (or of the slot's, if that is narrower). */
  neck?: number;
  /** Hex: forked pieces up a line. Spirals: how many the lines with more of them have. */
  count?: number;
  /** Hex: how tall one piece is, from fork tips to fork tips, mm. */
  long?: number;
  /** Hex: how far a fork reaches towards the next line, mm. */
  reach?: number;
  /** Spirals: how far across one is, mm. */
  across?: number;
  /** Spirals: how far apart its two arms run, mm. */
  arm?: number;
}

/** A bend-cut pattern as it is cut, every length in mm. */
export interface FlexPattern extends CutShape {
  /** From one cut line to the next. */
  distance: number;
  /** Gap left standing between two pieces of one cut line. */
  connection: number;
  /**
   * How long one piece of a cut line is, its gap included: each line is
   * broken into as many pieces as fit up the strip, at least one. For hex,
   * how far its pieces repeat up a line.
   */
  width: number;
  /** What the cuts look like; straight when left out. */
  style?: CutStyle;
  /** How far a line strays from straight, mm: a wave from crest to trough, an arc's depth, a slot's width. */
  amount?: number;
  /** Holes at the cut ends: their diameter as cut, kerf included. None when left out. For bones, their round ends. */
  hole?: number;
}

/** How a box's bend cuts are chosen. What CutShape adds is by hand only. */
export interface BendCuts extends CutShape {
  /** Worked out from the bend, the board and the wood; or set by hand. */
  mode: "auto" | "manual";
  /**
   * Auto: how far short of breaking the pattern stays. 1 bends right to the
   * limit the test strips found; 1.5 would still hold a bend a third tighter.
   * More margin, more lines: a wall that bends easier and is floppier.
   */
  margin: number;
  /** What the cuts look like. */
  style: CutStyle;
  /** Whether cuts that stop inside the board end in round holes. */
  holes: boolean;
  /** By hand: the pattern, mm. */
  distance: number;
  connection: number;
  width: number;
  /** By hand: how far a line strays from straight (see FlexPattern.amount). */
  amount: number;
  /** By hand: the holes' diameter as cut; for bones, their round ends'. */
  hole: number;
}

export const DEFAULT_BEND_CUTS: BendCuts = {
  mode: "auto", margin: 1.5, style: "straight", holes: false, distance: 2, connection: 3, width: 20, amount: 1.6, hole: 0.6,
};

/** What a wood brings to a bend. */
export interface Wood {
  /**
   * Where the layer that keeps its length lies, as a share of the board from
   * the inside face: 0 the inside face, 1 the outside (sheet metal's K-factor).
   */
  k: number;
  /**
   * How hard it is to bend, against poplar plywood: 1 bends as poplar does,
   * 2 needs twice the radius for the same cuts.
   */
  stiffness: number;
}

/** Poplar plywood, measured with the test strips in tools/flex-test, 4 to 8 mm. */
export const POPLAR_PLYWOOD: Wood = { k: 0.27, stiffness: 1 };

/**
 * How much strip a bend is cut with: the arc of the layer that keeps its
 * length, k of the board out from the inside face. The inside face closes up
 * to its shorter arc, the outside opens out to its longer one.
 */
export function bendLength(radius: number, sweep: number, thickness: number, k: number): number {
  const kk = Math.min(Math.max(k, 0), 1);
  return Math.abs(sweep) * Math.max(radius - (1 - kk) * thickness, 0.5);
}

// The tightest inside radius a pattern holds, fitted to where the test strips
// held and where they would have snapped (tools/flex-test/results.md: poplar
// plywood, 4, 6 and 8 mm, spacings 1 to 6 mm, pieces 12 to 47 mm):
//
//   R ≈ 6.1 · t^1.25 · S^1.85 / P
//
// S the line spacing, P how far the pieces of a line repeat, t the board. The
// strips between two lines twist as the strip bends; closer lines twist each
// one less, longer pieces spread the twist over more wood. Every strip tested
// lands within about 15 % of it.
const HOLD_A = 6.1;
const HOLD_T = 1.25;
const HOLD_S = 1.85;

/**
 * How many pieces each cut line is broken into, as flexLines breaks it; for
 * spirals, how many spirals the lines with more of them have.
 */
export function flexPieces(pattern: FlexPattern, height: number): number {
  if (pattern.style === "spiral") return pattern.count ?? spiralCount(height, pattern.distance);
  if (pattern.style === "hex") return pattern.count ?? hexCount(height, pattern.distance);
  const conn = Math.max(pattern.connection, 0.3), piece = Math.max(pattern.width, 1);
  return Math.max(Math.floor((height - conn) / piece + 1e-9), 1);
}

/**
 * The tightest outside radius a pattern holds on a strip this tall, mm.
 * Every style but spirals is counted as straight lines of its spacing and
 * pieces (hex: a piece every time its forks repeat), and holes as plain cut
 * ends: how much they add or take on real wood is not yet known.
 */
export function flexHoldsTo(pattern: FlexPattern, height: number, thickness: number, wood: Wood): number {
  if (pattern.style === "spiral") return spiralHoldsTo(pattern.distance, thickness, wood);
  if (pattern.style === "hex") {
    const S = Math.max(pattern.distance, 1);
    return thickness + (HOLD_A * wood.stiffness * thickness ** HOLD_T * S ** HOLD_S) / (height / flexPieces(pattern, height));
  }
  const conn = Math.max(pattern.connection, 0.3);
  const pitch = pattern.exact ? Math.max(pattern.width, 1) : Math.max(height - conn, 1) / flexPieces(pattern, height);
  return thickness + (HOLD_A * wood.stiffness * thickness ** HOLD_T * Math.max(pattern.distance, 0.3) ** HOLD_S) / pitch;
}

/** The closest lines a board takes before the strips between them char or break out, mm. */
export const spacingFloor = (thickness: number): number => Math.max(1, thickness / 4);

/**
 * Relief holes on auto: a third of the line spacing, which in the simulation
 * took nearly all the gain without thinning the strips beside them; at least
 * 0.3 mm, at most 1 mm, and always leaving wood either side.
 */
export const autoHole = (spacing: number): number =>
  Math.floor(Math.min(Math.max(spacing / 3, 0.3), 1, Math.max(spacing - 0.4, 0.2)) * 20) / 20;

// Spirals, every size in line spacings S, after the drawing they came from
// (tools/flex-fem, section 4): each spiral 1.4 across, its two arms' turns
// 0.164 apart and ending 0.16 from its middle, a spiral every 3.2 up a line.
// Where a straight cut turns into a spiral its corner is rounded, as a beam
// goes round it.
export const SPIRAL = { diameter: 1.4, pitch: 0.164, inner: 0.16, period: 3.2, corner: 0.25 } as const;

// How tight spirals hold: simulated only, on 4 mm board. The wood between
// the arms carries 28 MPa at S4 and 52 at S8 when bent to R20 inside; the
// 4 mm test strips held to about 137 MPa in theirs, so R4.1 and R7.6. The
// board's share is taken over from the straight lines' fit.
//
//   R ≈ 0.21 · t^1.25 · S^0.89   (inside)
const SPIRAL_A = 0.21;
const SPIRAL_S = 0.89;

// Hex, in line spacings: a piece every 6.25 up a line (fitted to the wall),
// its straight middle two fifths of that, forking at both ends into branches
// a fifth of it long that reach 0.6 towards the neighbouring lines;
// neighbouring lines half a step apart. A fork's tips stay 0.4 short of the
// next line.
export const HEX = { spread: 0.6, period: 6.25 } as const;

/** How many hex pieces the lines with whole ones at both ends get on a wall this tall. */
export const hexCount = (height: number, spacing: number): number =>
  Math.max(1, Math.round(height / (HEX.period * Math.max(spacing, 1))));

/** How many spirals the fuller lines of a wall this tall get (the others one fewer). */
export function spiralCount(height: number, spacing: number): number {
  return Math.max(2, Math.round(height / (SPIRAL.period * Math.max(spacing, 1))));
}

/** Whether spirals this size fit up a wall this tall, clear of its edges and of each other. */
export function spiralFits(height: number, spacing: number, shape: CutShape = {}): boolean {
  const S = Math.max(spacing, 1);
  const P = height / (shape.count ?? spiralCount(height, S)), ro = (shape.across ?? SPIRAL.diameter * S) / 2;
  return P / 2 >= ro + 0.5 && P >= 2 * ro + 0.6 && Math.hypot(S, P / 2) >= 2 * ro + 0.3;
}

/** The tightest outside radius spirals at this spacing hold, mm. */
export function spiralHoldsTo(spacing: number, thickness: number, wood: Wood): number {
  return thickness + SPIRAL_A * wood.stiffness * thickness ** HOLD_T * Math.max(spacing, 1) ** SPIRAL_S;
}

/** A pattern's shape with what was left out filled in from its style, for a wall this tall. */
export function cutShape(s: FlexPattern, height: number): CutShape {
  switch (s.style) {
    case "wave":
    case "zigzag":
    case "steps": {
      const every = (s.style === "steps" ? 8 : 6) * Math.max(s.distance, 0.3);
      return { repeat: s.repeat ?? height / Math.max(1, Math.round(height / every)) };
    }
    case "lens":
    case "diamond":
      return { open: s.open ?? 0.6 };
    case "bone":
      return { neck: s.neck ?? BONE.neck };
    case "hex": {
      const S = Math.max(s.distance, 1), count = s.count ?? hexCount(height, S);
      return { count, long: s.long ?? (0.8 * height) / count, reach: s.reach ?? HEX.spread * S };
    }
    case "spiral": {
      const S = Math.max(s.distance, 1);
      return { count: s.count ?? spiralCount(height, S), across: s.across ?? SPIRAL.diameter * S, arm: s.arm ?? SPIRAL.pitch * S };
    }
    default:
      return {};
  }
}

const within = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/**
 * A pattern set by hand, brought within what leaves the wall in one piece:
 * wood stands between any two cuts, and every line has a gap.
 */
function keepWhole(cuts: BendCuts, s: FlexPattern, height: number): FlexPattern {
  const out: FlexPattern = { ...s };
  const S = Math.max(s.distance, s.style === "hex" || s.style === "spiral" ? 1 : 0.3);
  if (STYLE_INFO[s.style ?? "straight"].pieces && cuts.exact) {
    out.exact = true;
    out.connection = within(s.connection, 0.3, height / 2.5);
    out.width = within(s.width, 1.25 * out.connection, height - out.connection);
  }
  if (out.hole !== undefined && s.style !== "bone") out.hole = Math.min(out.hole, 0.8 * S);
  switch (s.style) {
    case "wave":
    case "zigzag":
    case "steps":
      if (cuts.repeat !== undefined) out.repeat = Math.max(cuts.repeat, 2, s.amount ?? 0);
      break;
    case "lens":
    case "diamond":
      if (cuts.open !== undefined) out.open = within(cuts.open, 0.1, 0.9);
      break;
    case "bone":
      if (cuts.neck !== undefined) out.neck = within(cuts.neck, 0.1, 1);
      break;
    case "hex": {
      if (cuts.count !== undefined) out.count = within(Math.round(cuts.count), 1, Math.max(1, Math.floor(height / Math.max(2, S))));
      const P = height / flexPieces(out, height);
      out.width = P;
      const longest = Math.max(P - Math.max(0.6, 0.3 * S), P / 2);
      if (cuts.long !== undefined) out.long = within(cuts.long, Math.min(1, longest), longest);
      // A quarter of a piece: how far up a branch goes.
      const a = (out.long ?? 0.8 * P) / 4;
      if (cuts.reach !== undefined || cuts.long !== undefined || cuts.count !== undefined) {
        // Branches of neighbouring lines run side by side where their heights
        // overlap: `lean` is how far they close in on each other there. And the
        // flatter a branch lies, the thinner the wood between two of them.
        const lean = (P / 2 - 2 * a) / a;
        const free = S - Math.max(0.2 * S, 0.4);
        out.reach = within(cuts.reach ?? HEX.spread * S, 0.1, Math.min(1.5 * a, lean < 2.5 ? free / Math.max(lean, 1) : free));
      }
      if (out.hole !== undefined) out.hole = Math.min(out.hole, a, Math.max(0.1, 2 * (S - (out.reach ?? HEX.spread * S)) - 0.3));
      break;
    }
    case "spiral": {
      if (cuts.count !== undefined) out.count = within(Math.round(cuts.count), 2, Math.max(2, Math.floor(height / 2.5)));
      const P = height / flexPieces(out, height);
      out.width = P;
      if (cuts.count !== undefined || cuts.across !== undefined) {
        // Clear of the edges, of the spirals above and beside it, and of the next line.
        const most = Math.min(P - 1, Math.hypot(S, P / 2) - 0.3, 2 * S - 0.6);
        out.across = within(cuts.across ?? SPIRAL.diameter * S, 1, Math.max(1, most));
      }
      if (cuts.arm !== undefined) out.arm = within(cuts.arm, 0.3, (out.across ?? SPIRAL.diameter * S) / 4);
      break;
    }
  }
  return out;
}

/** How long the longest cuts of a style in pieces are on a wall this tall, mm. */
export function cutLength(s: FlexPattern, height: number): number {
  const conn = Math.max(s.connection, 0.3), n = flexPieces(s, height);
  const pitch = s.exact ? s.width : (height - conn) / n;
  return n > 1 ? 2 * pitch - conn : (height - conn + pitch) / 2;
}

/** The `width` that, with `exact`, makes cuts this long on a wall this tall. */
export function widthForCut(length: number, connection: number, height: number): number {
  const conn = Math.max(connection, 0.3);
  const width = length <= height - 2 * conn ? (length + conn) / 2 : 2 * length - height + conn;
  return within(width, 1.25 * conn, Math.max(1.25 * conn, height - conn));
}

/** A bend's cuts worked out: the pattern, and how tight it holds. */
export interface FlexPlan {
  pattern: FlexPattern;
  /** How many pieces each cut line is broken into. */
  pieces: number;
  /** The tightest outside radius it holds, mm. */
  holds: number;
  /** The bend's own outside radius, mm. */
  radius: number;
  /** The board and the height the cuts go up, mm: what it was planned for. */
  thickness: number;
  height: number;
  /** The first stretch of the strip that is cut with it, in the strip's own u. */
  stretch?: [number, number];
}

/** Whether a bend is tighter than its cuts hold, so it may snap. */
export const flexTooTight = (plan: FlexPlan): boolean => plan.holds > plan.radius + 0.05;

/** The bend-cut warning for a part, if its bend is tighter than its cuts hold. */
export function flexWarning(panel: { id: string; flexPlan?: FlexPlan }): { code: "bendTight"; panels: [string]; holds: number; radius: number } | null {
  const plan = panel.flexPlan;
  return plan && flexTooTight(plan) ? { code: "bendTight", panels: [panel.id], holds: plan.holds, radius: plan.radius } : null;
}

/**
 * The cuts for one bend: by hand, as given; on auto, the widest spacing that
 * holds the bend with the margin asked for. Pieces start about 20 mm long, as
 * on the test strips; where the board would want lines closer than it takes,
 * they get longer first - up to one piece the strip's whole height - and only
 * then do the lines close in to the floor, short of the margin.
 */
export function planFlex(cuts: BendCuts, wood: Wood, radius: number, thickness: number, height: number): FlexPlan {
  const t = thickness;
  const style = cuts.style ?? "straight";
  const plan = (pattern: FlexPattern): FlexPlan => ({
    pattern, radius, thickness: t, height, pieces: flexPieces(pattern, height), holds: flexHoldsTo(pattern, height, t, wood),
  });
  const byHand = (pattern: FlexPattern) => plan(cuts.mode === "manual" ? keepWhole(cuts, pattern, height) : pattern);
  if (style === "spiral") return byHand(planSpiral(cuts, wood, radius, t, height));
  const info = STYLE_INFO[style];
  // A slot takes its share of the spacing: lines far enough apart that the
  // wood beside a slot is what straight lines leave between them.
  const floor = spacingFloor(t) / (1 - (SLOT_STYLES.includes(style) ? info.amount : 0));
  const base = style === "hex" ? planHex(cuts, wood, radius, t, height) : planStraight(cuts, wood, radius, t, height, Math.ceil(floor * 20 - 1e-9) / 20);
  const S = base.distance;
  const manual = cuts.mode === "manual";
  const pattern: FlexPattern = { ...base };
  if (style !== "straight") pattern.style = style;
  if (info.amount > 0) {
    const most = SLOT_STYLES.includes(style) ? MAX_SLOT * S : Infinity;
    pattern.amount = Math.min(manual ? cuts.amount : Math.round(info.amount * S * 20) / 20, most);
  }
  if (cuts.holes && info.holes) pattern.hole = manual ? cuts.hole : autoHole(S);
  if (style === "bone") pattern.hole = Math.min(manual ? cuts.hole : Math.round(BONE.bulb * S * 20) / 20, BONE.maxBulb * S);
  return byHand(pattern);
}

/**
 * Hex: by hand, the spacing given; on auto, the widest that holds with the
 * margin asked for, counted as straight lines broken where the forks repeat,
 * but no closer than leaves a fork's tip as much wood beside the next line as
 * straight lines leave between them.
 */
function planHex(cuts: BendCuts, wood: Wood, radius: number, t: number, height: number): FlexPattern {
  const pattern = (S: number): FlexPattern => ({ distance: S, connection: 0, width: height / hexCount(height, S) });
  if (cuts.mode === "manual") return pattern(cuts.distance);
  const floor = Math.ceil((spacingFloor(t) / (1 - HEX.spread)) * 20) / 20, cap = Math.max(floor, 1.5 * t);
  const inner = Math.max(radius - t, 0.1);
  const want = (HOLD_A * Math.max(wood.stiffness, 0.05) * t ** HOLD_T * Math.max(cuts.margin, 1)) / HEX.period;
  return pattern(Math.max(floor, Math.min(cap, Math.floor((inner / want) ** (1 / (HOLD_S - 1)) * 20) / 20)));
}

/** Straight lines, and every style laid out as they are: see planFlex. */
function planStraight(cuts: BendCuts, wood: Wood, radius: number, t: number, height: number, floor = spacingFloor(t)): FlexPattern {
  if (cuts.mode === "manual") return { distance: cuts.distance, connection: cuts.connection, width: cuts.width };

  // The gap the test strips stood on. A wall too low for two of them gets no
  // cuts at all, and says so, rather than gaps too small to hold.
  const connection = 3;
  const free = Math.max(height - connection, 1);
  const cap = Math.max(floor, 1.5 * t);
  const inner = Math.max(radius - t, 0.1);
  const want = HOLD_A * Math.max(wood.stiffness, 0.05) * t ** HOLD_T * Math.max(cuts.margin, 1);
  let pattern: FlexPattern = { distance: floor, connection, width: free };
  for (let n = Math.max(1, Math.floor(free / 20)); n >= 1; n--) {
    const pitch = free / n;
    const spacing = ((inner * pitch) / want) ** (1 / HOLD_S);
    // Down to the twentieth of a mm, so it errs on the side of holding.
    pattern = { distance: Math.max(floor, Math.min(cap, Math.floor(spacing * 20) / 20)), connection, width: pitch };
    if (spacing >= floor) break;
  }
  return pattern;
}

/**
 * Spirals: by hand, the spacing given; on auto, the widest that holds the
 * bend with the margin asked for - the fewest lines and the firmest wall -
 * but leaving about as much wood between a spiral's arms as straight lines
 * leave between them, and no wider than the wall has room for.
 */
function planSpiral(cuts: BendCuts, wood: Wood, radius: number, t: number, height: number): FlexPattern {
  const pattern = (distance: number): FlexPattern => ({
    distance, connection: 0, width: height / spiralCount(height, distance), style: "spiral",
  });
  if (cuts.mode === "manual") return pattern(cuts.distance);
  // No wider than twice the board: the simulation went up to that, on 4 mm.
  const floor = Math.ceil((spacingFloor(t) / SPIRAL.pitch) * 20) / 20, cap = Math.max(floor, 2 * t);
  const inner = Math.max(radius - t, 0.1);
  const want = SPIRAL_A * Math.max(wood.stiffness, 0.05) * t ** HOLD_T * Math.max(cuts.margin, 1);
  let S = Math.max(floor, Math.min(cap, Math.floor((inner / want) ** (1 / SPIRAL_S) * 20) / 20));
  while (S > floor && !spiralFits(height, S)) S = Math.max(floor, Math.floor(S * 0.97 * 20) / 20);
  return pattern(S);
}

/** A stretch of a flat strip that gets bent, in the strip's own u coordinates. */
export interface Bend {
  /** Where the bend starts along the strip. */
  at: number;
  /** How much strip it is cut with: the arc of the layer that keeps its length (see bendLength). */
  length: number;
  /** Radius of the bend, measured on the strip's outside face. */
  radius: number;
  /**
   * How far round it goes, in radians. Positive bends the strip towards its
   * own normal, negative away from it; the strip keeps the direction it comes
   * out of a bend with.
   */
  sweep: number;
}

/** The arc a bend makes once it is bent. */
export const arcLength = (b: Bend): number => Math.abs(b.sweep) * b.radius;
/** Where a bend leaves the strip. */
export const bendEnd = (b: Bend): number => b.at + b.length;

/** Whether a bend is cut as long as it needs to be: the pattern has to make up the difference. */
export function bendShortfall(b: Bend): number {
  return arcLength(b) - b.length;
}

/**
 * The bend cuts across a stretch of a strip, in the strip's own (u, v)
 * coordinates: u along the strip, v across whatever has to bend (up a wall, for
 * a box). Lines alternate between the two edges and each line is broken into
 * pieces, so the strip stays in one piece while it bends. `overhang` runs the
 * cuts a little past both edges, so uncut wood never stops the bend; pass the
 * laser's kerf and the beam does it for you.
 */
export function flexLines(
  from: number, to: number, z0: number, z1: number, s: FlexPattern, overhang = 0, reach = 0,
): Vec2[][] {
  const dist = Math.max(s.distance, 0.3);
  const conn = Math.max(s.connection, 0.3);
  const piece = Math.max(s.width, 1);
  const h = z1 - z0 + 2 * overhang;
  if (h <= conn * 2) return [];
  const at = cutLinePositions(from, to, dist, reach);
  if (s.exact)
    return at.flatMap((u, i) => exactPieces(i % 2 === 0, piece, conn, h)
      .map(([a, b]) => [[u, z0 - overhang + a], [u, z0 - overhang + b]] as Vec2[]));
  const sections = Math.max(Math.floor((h - conn) / piece + 1e-9), 1);
  const sheight = (h - conn) / sections - conn;
  // A piece no longer than the gap beside it bends nothing: the wall is too low.
  if (sheight < conn) return [];

  // Every line that fits, a line's spacing apart and centred: half a spacing
  // and half what is left over in from each end, so the bend is cut right to
  // where it starts and ends.
  const out: Vec2[][] = [];
  at.forEach((u, i) => {
    for (const [a, b] of stagger(i % 2 === 0, sections, sheight, conn, h))
      out.push([[u, z0 - overhang + a], [u, z0 - overhang + b]]);
  });
  return out;
}

/**
 * Where a stretch's cut lines go along it: a spacing apart and centred, so
 * the bend is cut right to where it starts and ends - half a spacing and half
 * what is left over in from each end, or further where a line's cuts reach
 * further than half a spacing to either side of it (`reach`), so they stay
 * inside the stretch. At least two lines, or none.
 */
export function cutLinePositions(from: number, to: number, spacing: number, reach = 0): number[] {
  const S = spacing, span = to - from;
  if (span <= S * 2) return [];
  const inset = Math.max(0.5, reach / S);
  const n = Math.floor((span - (2 * inset - 1) * S) / S + 1e-9);
  if (n < 2) return [];
  const leftover = span - (n - 1 + 2 * inset) * S;
  return Array.from({ length: n }, (_, i) => from + (i + inset) * S + leftover / 2);
}

/**
 * Which pieces of one cut line are cut. Odd lines start at the low edge, even
 * ones at the high edge, so no two cuts meet at an edge and every step of the
 * staircase holds.
 */
function stagger(lowFirst: boolean, sections: number, sheight: number, conn: number, h: number): [number, number][] {
  const out: [number, number][] = [];
  const pairs = Math.floor((sections - 1) / 2);
  if (lowFirst) {
    out.push([0, conn + sheight]);
    for (let j = 0; j < pairs; j++)
      out.push([(2 * j + 1) * sheight + (2 * j + 2) * conn, (2 * j + 3) * (sheight + conn)]);
    if (sections % 2 === 0) out.push([h - sheight - conn, h]);
    return out;
  }
  if (sections % 2 === 1) {
    out.push([h - conn - sheight, h]);
    for (let j = 0; j < pairs; j++)
      out.push([h - (2 * j + 3) * (sheight + conn), h - ((2 * j + 1) * sheight + (2 * j + 2) * conn)]);
    return out;
  }
  for (let j = 0; j < sections / 2; j++)
    out.push([h - conn - 2 * j * (sheight + conn), h - 2 * (j + 1) * (sheight + conn)]);
  return out;
}

/**
 * The same staggering with a piece's length kept as given: gaps `piece` apart,
 * taken by the two kinds of line in turn, centred on the wall and running out
 * past both edges. Where whole pieces fill the wall it is just what stagger cuts.
 */
function exactPieces(lowFirst: boolean, piece: number, conn: number, h: number): [number, number][] {
  const P = Math.min(piece, h - conn);
  const n = Math.max(Math.floor((h - conn) / P + 1e-9), 1);
  const first = (h - n * P) / 2;
  const out: [number, number][] = [];
  let from = 0;
  for (let k = lowFirst ? -1 : -2; first + k * P < h + conn; k += 2) {
    const lo = first + k * P - conn / 2, hi = lo + conn;
    if (hi <= 0) continue;
    if (lo - from > 1e-6) out.push([from, Math.min(lo, h)]);
    from = hi;
  }
  if (h - from > 1e-6) out.push([from, h]);
  return lowFirst ? out : out.reverse().map(([a, b]) => [b, a]);
}

/** Where the strip stands at one of its own points, in its own (u, normal) plane. */
export interface BentPoint {
  /** Along the panel's own u axis. */
  along: number;
  /** Along the panel's own normal. */
  across: number;
}

/** A strip that is cut flat and bent: its own coordinates and what it forms. */
export interface Bended {
  /** Where the strip starts in its own u coordinates. */
  u0: number;
  bends: Bend[];
  offset: number;
  thickness: number;
  outside: 1 | -1;
}

/**
 * Where one of a bent strip's own points stands, in the strip's flat (u, normal)
 * plane, once the bends are rolled up. The strip is walked from u = u0 straight
 * ahead; a bend turns it, and every line of the strip follows its own arc of
 * the same circle - the outside face at its own radius, the lines behind it
 * closer to the middle, because a bend always curls in around what it forms.
 */
export function bentPoint(s: Bended, u: number, n: number): BentPoint {
  const sorted = [...s.bends].sort((a, b) => a.at - b.at);
  const out = s.outside === -1 ? s.offset : s.offset + s.thickness;
  const behind = n - out; // where this line sits behind (or before) the outside face
  let x = s.u0, y = out, heading = 0, cursor = s.u0;
  const straight = (d: number) => {
    x += d * Math.cos(heading);
    y += d * Math.sin(heading);
    cursor += d;
  };
  for (const b of sorted) {
    if (b.length <= 0 || bendEnd(b) <= cursor || u <= b.at) continue;
    straight(Math.max(b.at - cursor, 0));
    const k = Math.sign(b.sweep); // which way round, and so where its middle is
    const cx = x - b.radius * k * Math.sin(heading);
    const cy = y + b.radius * k * Math.cos(heading);
    const phi = u >= bendEnd(b) ? b.sweep : ((u - b.at) / b.length) * b.sweep;
    // The point rides its own arc: same middle, its own distance from it.
    const px = x - behind * Math.sin(heading), py = y + behind * Math.cos(heading);
    const dx = px - cx, dy = py - cy;
    const rx = cx + dx * Math.cos(phi) - dy * Math.sin(phi);
    const ry = cy + dx * Math.sin(phi) + dy * Math.cos(phi);
    if (u < bendEnd(b)) return { along: rx, across: ry }; // part way round the arc
    // Whole bend behind us: the outside face carries on from where it came out.
    const ox = x - cx, oy = y - cy;
    x = cx + ox * Math.cos(phi) - oy * Math.sin(phi);
    y = cy + ox * Math.sin(phi) + oy * Math.cos(phi);
    heading += phi;
    cursor = bendEnd(b);
  }
  if (u > cursor) straight(u - cursor);
  // Straight stretch: stand behind the strip's outside face, turned whichever
  // way the strip came out of the last bend.
  return { along: x - behind * Math.sin(heading), across: y + behind * Math.cos(heading) };
}

/**
 * How far behind the panel's outside face the point at n sits, mm. Positive is
 * inwards, towards the middle of what the strip is bent round.
 */
export function inwardOf(p: { offset: number; thickness: number; outside?: 1 | -1 }, n: number): number {
  return p.outside === -1 ? n - p.offset : p.offset + p.thickness - n;
}

/**
 * Which way a strip of this panel has to turn: towards its own normal or away
 * from it. A bend always curls inwards, so which of the two that is follows
 * from which side of the panel faces out - and the strip's own length has to
 * run the way round the box for that to hold.
 */
export const bendTurn = (outside: 1 | -1): 1 | -1 => (outside === 1 ? -1 : 1);
