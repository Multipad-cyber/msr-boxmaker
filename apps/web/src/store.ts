import { create } from "zustand";
import {
  clampDividerHeight, maxDividerHeight,
  type Opening, type OpeningShape, OPENING_SHAPES, clampOpening, openingSafeRect, outerSize,
  type Vec2,
  type BoxParams, type BoxPanelId, type Divider, type Engraving, type InnerCornerMode, type LayerColors, type LidStyle, type PartMarks,
  DEFAULT_LAYER_COLORS, LIGHTBURN_PALETTE,
  BOX_PANEL_NAMES, BOX_SHAPES, BOX_STYLES, DEFAULT_BOX, MAX_SIDES, MIN_SIDES, boxDividers, clampDividerPosition, distributeDividers, dividerLine, isWallId, newDividerThickness, nextDividerId, sameRun,
  thicknessKey, panelThicknessKey, wallIds, patternWallIds, type WallRef, isPolygonBox, sandOverhang,
  type PatternArtwork, type PatternFill, type PatternId, PATTERNS, cleanArtwork, patternSettings,
  patternDef,
  type BendCuts, type CutShape, type CutStyle, type Wood, type WoodChoice, type WoodPreset, CUT_STYLES, DEFAULT_BEND_CUTS, POPLAR_PLYWOOD, WOOD_PRESETS,
  type DividerPreset, addPiece, addRun, evenOut, movePiece, moveRun, pieceAt, pieceOf, presetDividers, removePiece, removeRun,
} from "@boxmaker/core";
import { type BoxKind, kindPatch } from "./boxKinds";

export interface Material {
  thickness: number;
  label: string;
  color: string;
}

export const MATERIALS: Material[] = [
  { thickness: 3, label: "3 mm", color: "#e9cf9f" },
  { thickness: 4, label: "4 mm", color: "#dcb57a" },
  { thickness: 5, label: "5 mm", color: "#c99b5c" },
  { thickness: 6, label: "6 mm", color: "#b38145" },
];

export function materialColor(t: number): string {
  const exact = MATERIALS.find((m) => Math.abs(m.thickness - t) < 1e-6);
  if (exact) return exact.color;
  // Interpolate lightness for custom thicknesses: thinner = lighter.
  const k = Math.min(1, Math.max(0, (t - 2) / 6));
  return `hsl(36, ${50 + k * 10}%, ${82 - k * 34}%)`;
}

export type Dim = "width" | "depth" | "height";

export const MIN_SIZE = 20;

const isBoxPanel = (id: string): id is BoxPanelId => id in BOX_PANEL_NAMES;

/**
 * Both working lids need straight walls to be built against: a sliding lid runs
 * between them, a hinged one is holed through them. So only the square box
 * keeps one when the shape changes.
 */
function noLidForShape(kind: BoxKind, p: BoxParams): Partial<BoxParams> {
  const shape = kindPatch(kind, p).shape ?? p.shape;
  return (p.lid === "slide" || p.lid === "chest") && shape !== "rectangle" ? { lid: "none" } : {};
}

/** The tools in the rail on the left; each shows its own settings. */
export const TOOLS = ["shape", "lid", "bottom", "size", "material", "openings", "patterns", "dividers", "engrave", "joints", "test", "export"] as const;
export type Tool = (typeof TOOLS)[number];

interface State {
  /** The tool open in the rail. */
  tool: Tool;
  /** Part names go into the SVG on a layer of their own. */
  exportLabels: boolean;
  /** A bar of known length goes into the SVG, to check it came out at scale. */
  exportScale: boolean;
  /** A banana lies beside the box in the 3D view, for scale. */
  showBanana: boolean;
  /** How many more bananas lie in a pile round the box. */
  moreBananas: number;
  params: BoxParams;
  /**
   * `params`, but only replaced when the box geometry changes, not when an
   * engraving moves. Components that draw the box subscribe to this, so
   * dragging an engraving doesn't re-render them.
   */
  geometry: BoxParams;
  kerf: number;
  /** How inner corners are cut (machine setting, like kerf). */
  innerCorners: InnerCornerMode;
  /** CNC bit diameter for dog-bones, mm. */
  toolDiameter: number;
  explode: number;
  /** How far the lid is shown open, 0 (closed) to 1. A view setting, not part of the design. */
  lidOpen: number;
  selected: string | null;
  hovered: string | null;
  dropTarget: string | null;
  /**
   * Ghost divider shown while a divider chip is dragged over the box. On a
   * rectangle it shows the stretch it would take, measured as runExtent does.
   */
  dividerPreview: DividerPreview | null;
  showLayout: boolean;
  /** The engraving module has been requested (it loads lazily). */
  engraveActive: boolean;
  /** Engraving marks per panel, computed by the engraving module. */
  marks: Record<string, PartMarks[]> | null;
  /** Last import problem or notice from the engraving module (message key). */
  engraveNotice: string[];
  layerColors: LayerColors;
  /** False on the start screen: a fresh design waits for a box type. */
  started: boolean;
  /** The user picked "n-sided": keep calling it that even at 5, 6 or 8 sides. */
  /** Turns the design into a box kind and leaves the start screen. */
  chooseKind: (kind: BoxKind) => void;
  set: (patch: Partial<BoxParams>) => void;
  setDim: (dim: Dim, value: number) => void;
  setLid: (lid: LidStyle) => void;
  /** Sets the thickness of box panels and/or dividers by id. */
  setThickness: (ids: string[], t: number) => void;
  /** Every board of the box in one thickness: the parts it has now, and any it might get. */
  setAllThickness: (t: number) => void;
  /** Height of every divider above the inner bottom; null = full height. */
  setDividerHeight: (height: number | null) => void;
  /** Places an opening on a panel; `center` is in that panel's face coordinates. `artwork` is the drawing of an "artwork" one. */
  addOpening: (shape: OpeningShape, panel: string, center?: Vec2, artwork?: PatternArtwork) => string | null;
  /** Moves, resizes or re-shapes an opening; it is clamped into the wall. */
  updateOpening: (id: string, patch: Partial<Opening>) => void;
  removeOpening: (id: string) => void;
  /** Fills the walls with a pattern of holes; an uploaded drawing makes it the artwork pattern. */
  /** On the given panels only (taken off any other pattern), or else on every wall. */
  addPattern: (pattern: PatternId, artwork?: PatternArtwork, panels?: string[]) => string;
  /** Changes a pattern; `settings` here are the current pattern's own, merged in. */
  updatePattern: (id: string, patch: Partial<Omit<PatternFill, "settings">> & { settings?: Record<string, number> }) => void;
  removePattern: (id: string) => void;
  /** A rectangle's splits the axis; a polygon's runs from wall `pair` across (the emptiest pair if none). */
  addDivider: (axis: "x" | "y", position?: number, pair?: number) => string;
  updateDivider: (id: string, patch: Partial<Divider>) => void;
  removeDivider: (id: string) => void;
  /** Spaces evenly every divider parallel to this one. */
  distribute: (like: Divider) => void;
  /** A rectangle's dividers laid out as a preset, replacing those it has. */
  applyDividerPreset: (preset: DividerPreset) => void;
  /** A new piece splitting the compartment round `at` (from the inner left and front walls); selects it. */
  addPiece: (axis: "x" | "y", at: Vec2) => void;
  /** Moves a divider piece across. */
  movePiece: (key: string, position: number) => void;
  removePiece: (key: string) => void;
  /** Spaces evenly the lines beside a piece's stretch. */
  evenOutPiece: (key: string) => void;
  setKerf: (k: number) => void;
  setInnerCorners: (mode: InnerCornerMode) => void;
  setToolDiameter: (d: number) => void;
  setExplode: (e: number) => void;
  setLidOpen: (open: number) => void;
  select: (id: string | null) => void;
  hover: (id: string | null) => void;
  setDropTarget: (id: string | null) => void;
  setDividerPreview: (p: DividerPreview | null) => void;
  toggleLayout: () => void;
  setEngraveActive: (on: boolean) => void;
  addEngraving: (e: Engraving) => void;
  updateEngraving: (id: string, patch: Partial<Engraving> | ((e: Engraving) => Engraving)) => void;
  removeEngraving: (id: string) => void;
  setMarks: (marks: Record<string, PartMarks[]> | null) => void;
  setEngraveNotice: (keys: string[]) => void;
  setLayerColor: (layer: keyof LayerColors, color: string) => void;
  reset: () => void;
  setTool: (tool: Tool) => void;
  setExportLabels: (on: boolean) => void;
  setExportScale: (on: boolean) => void;
  setShowBanana: (on: boolean) => void;
  addBananas: () => void;
}

export interface Saved { params: BoxParams; kerf: number; innerCorners: InnerCornerMode; toolDiameter: number }

export interface DividerPreview { axis: "x" | "y"; position: number; pair?: number; along?: [number, number] }

const CHOICES: Partial<Record<keyof BoxParams, readonly string[]>> = {
  shape: BOX_SHAPES.map((s) => s.id), lid: BOX_STYLES.map((s) => s.id), dimensions: ["outer", "inner"],
  pull: ["slot", "notch", "tab", "none"], roundWall: ["flex", "staves"],
};

/**
 * The box's fields with every one of the wrong kind left out, so it takes its
 * default: a link may be written by hand, or by an AI (see llms.md).
 */
function cleanParams(given: any): any {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(given ?? {})) {
    const usual = DEFAULT_BOX[key as keyof BoxParams];
    const choices = CHOICES[key as keyof BoxParams];
    if (choices ? !choices.includes(value as string)
      : typeof usual === "number" ? typeof value !== "number" || !Number.isFinite(value)
        : typeof usual === "boolean" ? typeof value !== "boolean" : false) continue;
    out[key] = value;
  }
  for (const key of ["width", "depth", "height"]) if (key in out) out[key] = num(out[key], MIN_SIZE, MIN_SIZE, 10000);
  if ("sides" in out) out.sides = Math.round(num(out.sides, 6, MIN_SIDES, MAX_SIDES));
  if ("fingerWidth" in out) out.fingerWidth = num(out.fingerWidth, DEFAULT_BOX.fingerWidth, 1, 1000);
  out.thickness = Object.fromEntries(Object.entries(given?.thickness ?? {})
    .filter(([key, v]) => key in DEFAULT_BOX.thickness && typeof v === "number" && Number.isFinite(v))
    .map(([key, v]) => [key, num(v, 4, 0.5, 100)]));
  return out;
}

/** Saved dividers, each with what it needs to stand: a side, a place, a board, and an id of its own. */
function loadDividers(p: BoxParams, stored: any[]): Divider[] {
  const out: Divider[] = [];
  const taken = new Set(stored.map((d) => d?.id));
  for (const d of stored) {
    if (!d || (d.axis !== "x" && d.axis !== "y") || typeof d.position !== "number" || !Number.isFinite(d.position)) continue;
    let id = d.id;
    for (let n = 1; typeof id !== "string" || !id; n++) if (!taken.has(`divider-${n}`)) taken.add((id = `divider-${n}`));
    out.push({ ...d, id, thickness: num(d.thickness, newDividerThickness({ ...p, dividers: [] }), 0.5, 100) });
  }
  return out;
}

/** Normalises saved data (from a link or local storage, possibly older versions). */
export function parseSaved(data: any): Saved {
  // A design written by hand may leave out the envelope.
  const p = cleanParams(data?.params ?? data);
  // v0.1 links used `top: boolean` instead of a lid style.
  const lid: LidStyle = p.lid ?? (p.top ? "fixed" : "none");
  // Older links carried a height per divider; every divider now shares one height.
  const stored: any[] = Array.isArray(p.dividers) ? p.dividers : [];
  const dividers = stored.map(({ height, ...rest }) => rest);
  const heights = stored.map((d) => d?.height);
  const dividerHeight: number | null =
    p.dividerHeight === undefined
      ? (heights.length > 0 && heights.every((h) => typeof h === "number") ? Math.max(...heights) : null)
      : typeof p.dividerHeight === "number" ? p.dividerHeight : null;
  // Openings: clamped into the box as it is now, so a saved design never holds
  // a hole that could not be cut.
  const base: BoxParams = {
    ...DEFAULT_BOX, ...p, lid, dividerHeight, openings: [],
    // A hinged lid saved before the door existed (or on the pegs that came
    // before the rings) turns on rings: the lid with walls it was.
    hingeStyle: p.hingeStyle === "door" ? "door" : "ring",
    // A door saved before the side could be chosen turned at the right.
    hingeSide: ["back", "front", "left", "right"].includes(p.hingeSide as string) ? p.hingeSide!
      : p.hingeStyle === "door" ? "right" : "back",
    twoLeaves: p.twoLeaves === true,
    lidFit: p.lidFit === "inside" ? "inside" : "over",
    lipHeight: typeof p.lipHeight === "number" && p.lipHeight > 0 ? p.lipHeight : DEFAULT_BOX.lipHeight,
    lidRim: p.lidRim === "glued" ? "glued" : "jointed",
    rimWidth: typeof p.rimWidth === "number" && p.rimWidth > 0 ? p.rimWidth : DEFAULT_BOX.rimWidth,
    rimLayers: typeof p.rimLayers === "number" && p.rimLayers >= 1 ? Math.round(p.rimLayers) : DEFAULT_BOX.rimLayers,
    rimSolid: p.rimSolid === true,
    rimPins: p.rimPins === true,
    brim: typeof p.brim === "number" && p.brim > 0 ? p.brim : 0,
    // One brim stood for the bottom and the top alike before each had its own.
    topBrim: typeof p.topBrim === "number" ? Math.max(0, p.topBrim) : typeof p.brim === "number" && p.brim > 0 ? p.brim : 0,
    topOpen: p.topOpen === true,
    topRing: typeof p.topRing === "number" && p.topRing > 0 ? p.topRing : DEFAULT_BOX.topRing,
    bottomRaise: typeof p.bottomRaise === "number" && p.bottomRaise > 0 ? p.bottomRaise : 0,
    groovePegs: p.groovePegs === true,
    corners: p.corners === "rounded" ? "rounded" : "sharp",
    cornerRadius: typeof p.cornerRadius === "number" && p.cornerRadius > 0 ? p.cornerRadius : DEFAULT_BOX.cornerRadius,
    wallPieces: p.wallPieces === "strip" ? "strip" : "corners",
    // A many-sided box saved before its corners had their own setting was
    // sanded at its corners when its long fingers were the corners' length.
    ...legacyCorners(p),
    stackBelow: p.stackBelow === true,
    stackAbove: p.stackAbove === true,
    stackHeight: typeof p.stackHeight === "number" && p.stackHeight > 0 ? p.stackHeight : DEFAULT_BOX.stackHeight,
    stackLength: typeof p.stackLength === "number" && p.stackLength > 0 ? p.stackLength : DEFAULT_BOX.stackLength,
    stackPlay: typeof p.stackPlay === "number" && p.stackPlay >= 0 ? p.stackPlay : DEFAULT_BOX.stackPlay,
    // A sliding lid saved before the rails existed ran in a groove unless it
    // said frames, and frames are what the rails replace.
    slideStyle: p.slideStyle === "rails" || (p.slideStyle as string) === "frames" ? "rails" : p.slideStyle === "groove" || p.lid === "slide" ? "groove" : DEFAULT_BOX.slideStyle,
    thickness: { ...DEFAULT_BOX.thickness, ...p.thickness },
    flex: loadBendCuts(p.flex, num(p.thickness?.wall, DEFAULT_BOX.thickness.wall)),
    wood: loadWood(p.wood, p.flex),
    dividers: [],
    engravings: Array.isArray(p.engravings) ? p.engravings : [],
    patterns: [],
  };
  base.dividers = loadDividers(base, dividers);
  base.patterns = loadPatterns(p.patterns, patternWallIds(base));
  return {
    params: { ...base, openings: loadOpenings(base, p) },
    kerf: typeof data?.kerf === "number" ? data.kerf : 0.1,
    innerCorners: ["sharp", "relief", "dogbone"].includes(data?.innerCorners) ? data.innerCorners : "sharp",
    toolDiameter: typeof data?.toolDiameter === "number" ? data.toolDiameter : 3,
  };
}

/** What a new pattern starts with, before its pattern and walls are chosen. */
export const DEFAULT_PATTERN: Omit<PatternFill, "id" | "pattern" | "panels"> = {
  settings: {}, rotation: 0, margin: 6, corner: 0, minHole: 2, edge: "clip", seed: 1,
};

function nextPatternId(p: BoxParams): string {
  let n = 1;
  while (p.patterns.some((f) => f.id === `pattern-${n}`)) n++;
  return `pattern-${n}`;
}

const num = (v: unknown, fallback: number, lo = -Infinity, hi = Infinity) =>
  typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fallback;

/** What a saved pattern set by hand says about its style's shape; what it leaves out keeps the style's own. */
function loadCutShape(saved: any): CutShape {
  const out: CutShape = {};
  const ranges = {
    repeat: [2, 500], open: [0.1, 0.9], neck: [0.1, 1], count: [1, 200], long: [1, 500], reach: [0.1, 50], across: [1, 100], arm: [0.3, 50],
  } as const;
  for (const [key, [lo, hi]] of Object.entries(ranges) as [keyof typeof ranges, readonly [number, number]][])
    if (typeof saved[key] === "number" && Number.isFinite(saved[key])) out[key] = Math.min(hi, Math.max(lo, saved[key]));
  if (saved.exact === true) out.exact = true;
  return out;
}

/**
 * Saved bend cuts. Before they were worked out from the bend they were given
 * in multiples of the wall's thickness: left at the old defaults they become
 * auto, changed they are kept, by hand, in mm.
 */
function loadBendCuts(saved: any, wall: number): BendCuts {
  const d = DEFAULT_BEND_CUTS;
  if (saved?.mode === "auto" || saved?.mode === "manual") {
    return {
      mode: saved.mode,
      margin: num(saved.margin, d.margin, 1, 4),
      // Relief holes were a style of their own before they could go on any.
      style: CUT_STYLES.includes(saved.style) ? (saved.style as CutStyle) : d.style,
      holes: saved.holes === true || saved.style === "relief",
      distance: num(saved.distance, d.distance, 0.3, 50),
      connection: num(saved.connection, d.connection, 0.3, 50),
      width: num(saved.width, d.width, 1, 500),
      amount: num(saved.amount, d.amount, 0.1, 50),
      hole: num(saved.hole, d.hole, 0.1, 5),
      ...loadCutShape(saved),
    };
  }
  const old = { distance: num(saved?.distance, 0.5), connection: num(saved?.connection, 1), width: num(saved?.width, 5) };
  if (old.distance === 0.5 && old.connection === 1 && old.width === 5) return d;
  return { ...d, mode: "manual", distance: old.distance * wall, connection: old.connection * wall, width: old.width * wall };
}

/** The saved wood; a K-factor set by hand before there were woods makes a wood of its own. */
function loadWood(saved: any, oldFlex: any): WoodChoice {
  if (saved?.preset === "custom")
    return { preset: "custom", k: num(saved.k, POPLAR_PLYWOOD.k, 0, 1), stiffness: num(saved.stiffness, POPLAR_PLYWOOD.stiffness, 0.1, 10) };
  if (typeof saved?.preset === "string" && saved.preset in WOOD_PRESETS) return { preset: saved.preset as WoodPreset };
  if (typeof oldFlex?.k === "number" && Math.abs(oldFlex.k - POPLAR_PLYWOOD.k) > 1e-9)
    return { preset: "custom", k: num(oldFlex.k, POPLAR_PLYWOOD.k, 0, 1), stiffness: POPLAR_PLYWOOD.stiffness };
  return { preset: "poplar" };
}

const CUSTOM_WOOD_KEY = "boxmaker.customWood.v1";

/** The wood last described by hand in this browser, to start the next custom wood from. */
export function loadCustomWood(): Wood {
  try {
    const w = JSON.parse(localStorage.getItem(CUSTOM_WOOD_KEY) ?? "null");
    return { k: num(w?.k, POPLAR_PLYWOOD.k, 0, 1), stiffness: num(w?.stiffness, POPLAR_PLYWOOD.stiffness, 0.1, 10) };
  } catch {
    return POPLAR_PLYWOOD;
  }
}

export function saveCustomWood(w: Wood): void {
  try { localStorage.setItem(CUSTOM_WOOD_KEY, JSON.stringify({ k: w.k, stiffness: w.stiffness })); } catch { /* storage disabled */ }
}

/** Saved patterns, each setting checked: a link from anywhere never holds one that cannot be drawn. */
function loadPatterns(saved: unknown, walls: string[]): PatternFill[] {
  if (!Array.isArray(saved)) return [];
  const ids = new Set(PATTERNS.map((d) => d.id));
  return saved.flatMap((f: any, i): PatternFill[] => {
    if (!f || !ids.has(f.pattern)) return [];
    const settings: PatternFill["settings"] = {};
    for (const d of PATTERNS) if (f.settings?.[d.id]) settings[d.id] = patternSettings(d.id, f.settings[d.id]);
    // A link can come from anyone: its drawing is taken only if it is path data within bounds.
    const artwork = cleanArtwork(f.artwork) ?? undefined;
    return [{
      id: typeof f.id === "string" ? f.id : `pattern-${i + 1}`,
      panels: Array.isArray(f.panels) ? f.panels.filter((x: unknown) => typeof x === "string").slice(0, 200) : walls,
      pattern: f.pattern,
      settings,
      rotation: num(f.rotation, 0, -180, 180),
      margin: num(f.margin, DEFAULT_PATTERN.margin, 0, 100),
      corner: num(f.corner, 0, 0, 500),
      minHole: num(f.minHole, DEFAULT_PATTERN.minHole, 0, 50),
      edge: f.edge === "whole" ? "whole" : "clip",
      seed: Math.round(num(f.seed, 1)),
      ...(artwork ? { artwork } : {}),
    }];
  });
}

function legacyCorners(p: Partial<BoxParams>): Pick<BoxParams, "cornerSand"> | Pick<BoxParams, "cornerSand" | "fingerOverhang"> {
  if (typeof p.cornerSand === "boolean") return { cornerSand: p.cornerSand };
  const probe = { ...DEFAULT_BOX, ...p, thickness: { ...DEFAULT_BOX.thickness, ...p.thickness } } as BoxParams;
  const o = typeof p.fingerOverhang === "number" ? p.fingerOverhang : 0;
  if (isPolygonBox(probe) && o > 0 && Math.abs(o - legacySandOverhang(probe)) < 1e-9) return { cornerSand: true, fingerOverhang: 0 };
  return { cornerSand: false };
}

/**
 * The finger length the old "Sand off" button of a many-sided box set: the
 * corner's reach, capped at a board and rounded up to half a millimetre.
 * Only for recognising designs saved with it.
 */
function legacySandOverhang(p: BoxParams): number {
  return Math.ceil(Math.min(sandOverhang(p), Math.max(2, p.thickness.wall)) * 2) / 2;
}

/** The size a freshly placed opening of this shape starts out at. */
function shapeDefaults(shape: OpeningShape) {
  return OPENING_SHAPES.find((s) => s.id === shape) ?? OPENING_SHAPES[0];
}

function nextOpeningId(p: BoxParams): string {
  let n = 1;
  while (p.openings.some((o) => o.id === `opening-${n}`)) n++;
  return `opening-${n}`;
}

/** Links from before openings were objects: one handle centred in each chosen wall. */
function legacyHandles(params: BoxParams, handles: any): any[] {
  const offset = Number(handles?.offset) || 10;
  const height = Number(handles?.height) || 25;
  const top = outerSize(params).height - offset;
  return (handles.walls as BoxPanelId[]).map((panel, i) => ({
    id: `opening-${i + 1}`, panel, shape: "slot",
    center: [wallMiddle(params, panel), top - height / 2],
    width: Number(handles?.width) || 100, height, radius: Number(handles?.radius) || 12.5,
    // Each wall had a handle of its own, so nothing is paired.
    pair: false,
  }));
}

/** Face coordinate of a wall's middle. */
function wallMiddle(params: BoxParams, panel: string): number {
  const r = openingSafeRect(params, panel);
  return r ? (r.x0 + r.x1) / 2 : 0;
}

/** Openings of a saved design, normalised and clamped. */
function loadOpenings(params: BoxParams, saved: any): Opening[] {
  const raw: any[] = Array.isArray(saved.openings)
    ? saved.openings
    : Array.isArray(saved.handles?.walls) ? legacyHandles(params, saved.handles) : [];
  const out: Opening[] = [];
  for (const o of raw) {
    const artwork = o?.shape === "artwork" ? cleanArtwork(o.artwork) : null;
    if (o?.shape === "artwork" && !artwork) continue;
    const shape: OpeningShape = artwork ? "artwork" : OPENING_SHAPES.some((s) => s.id === o?.shape) ? o.shape : "slot";
    const d = shapeDefaults(shape);
    const panel = typeof o?.panel === "string" ? o.panel : wallIds(params)[0] ?? "bottom";
    // Not said where: in the middle of what the panel has for it.
    const safe = Array.isArray(o?.center) ? null : openingSafeRect(params, panel);
    const fitted = clampOpening(params, {
      id: typeof o?.id === "string" ? o.id : nextOpeningId({ ...params, openings: out }),
      panel,
      shape,
      center: safe ? [(safe.x0 + safe.x1) / 2, (safe.y0 + safe.y1) / 2] : [Number(o?.center?.[0]) || 0, Number(o?.center?.[1]) || 0],
      width: Number(o?.width) || d.width,
      height: Number(o?.height) || d.height,
      radius: Number(o?.radius) || d.radius,
      pair: o?.pair !== false,
      ...(o?.fanOpen === true ? { fanOpen: true } : {}),
      ...(artwork ? { artwork } : {}),
    });
    if (fitted) out.push(fitted);
  }
  return out;
}

const DESIGN_KEY = "boxmaker.design";

/** The design in a link: base64 as the app writes it, or plain JSON, percent-encoded or not, as anyone can. */
function decodeLink(raw: string): unknown {
  const plain = /^(\{|%7B)/i.test(raw);
  return JSON.parse(plain ? (/^%7B/i.test(raw) || /%22/.test(raw) ? decodeURIComponent(raw) : raw) : decodeURIComponent(atob(raw)));
}

/**
 * Startup: a shared link (#…) wins, then the autosaved design, then defaults.
 * A link is loaded once and then removed from the address bar, so the URL
 * never goes stale while editing.
 */
function loadInitial(): Saved | null {
  try {
    const raw = location.hash.slice(1);
    if (raw) {
      const saved = parseSaved(decodeLink(raw));
      history.replaceState(null, "", location.pathname + location.search);
      return saved;
    }
  } catch {
    // Broken link: fall back to the autosave.
  }
  try {
    const stored = localStorage.getItem(DESIGN_KEY);
    return stored ? parseSaved(JSON.parse(stored)) : null;
  } catch {
    return null;
  }
}

/** Centre of the widest free space beside the dividers parallel to this one, measured like Divider.position. */
function largestGapCenter(p: BoxParams, like: Divider): number {
  const { thickness } = like;
  const length = dividerLine(p, like).length;
  const edges = [[0, 0] as [number, number]];
  for (const d of boxDividers(p).filter((x) => sameRun(x, like))) {
    const c = clampDividerPosition(p, d, d.position);
    edges.push([c - d.thickness / 2, c + d.thickness / 2]);
  }
  edges.push([length, length]);
  edges.sort((a, b) => a[0] - b[0]);
  let best = length / 2, width = -Infinity;
  for (let i = 0; i < edges.length - 1; i++) {
    const g0 = edges[i][1], g1 = edges[i + 1][0];
    if (g1 - g0 > width) { width = g1 - g0; best = (g0 + g1) / 2; }
  }
  return Math.max(best, thickness / 2);
}

// v2: colours are picked from the LightBurn palette; v1 held free picker colours.
const COLORS_KEY = "boxmaker.layerColors.v2";

/** Layer colours are a machine preference: kept in the browser, not in the design link. */
function loadColors(): LayerColors {
  try {
    const saved = JSON.parse(localStorage.getItem(COLORS_KEY) ?? "{}") as Partial<LayerColors>;
    const known = new Set(LIGHTBURN_PALETTE.map((c) => c.hex));
    const colors = { ...DEFAULT_LAYER_COLORS };
    for (const k of Object.keys(colors) as (keyof LayerColors)[]) {
      const v = saved[k]?.toLowerCase();
      if (v && known.has(v)) colors[k] = v;
    }
    return colors;
  } catch {
    return DEFAULT_LAYER_COLORS;
  }
}

export const isEngraving = (id: string | null, params: BoxParams) => !!id && params.engravings.some((e) => e.id === id);

const initial = loadInitial();

export const useStore = create<State>((set, get) => ({
  params: initial?.params ?? DEFAULT_BOX,
  tool: "shape",
  exportLabels: false,
  exportScale: true,
  showBanana: false,
  moreBananas: 0,
  geometry: initial?.params ?? DEFAULT_BOX,
  kerf: initial?.kerf ?? 0.1,
  innerCorners: initial?.innerCorners ?? "sharp",
  toolDiameter: initial?.toolDiameter ?? 3,
  explode: 0,
  lidOpen: 0.5,
  selected: null,
  hovered: null,
  dropTarget: null,
  dividerPreview: null,
  showLayout: true,
  engraveActive: (initial?.params.engravings.length ?? 0) > 0,
  marks: null,
  engraveNotice: [],
  layerColors: loadColors(),
  started: initial !== null,
  chooseKind: (kind) =>
    set((s) => ({
      params: { ...s.params, ...kindPatch(kind, s.params), ...noLidForShape(kind, s.params) },
      started: true,
      selected: null,
    })),
  set: (patch) => set((s) => ({ params: { ...s.params, ...patch } })),
  setDim: (dim, value) => set((s) => ({ params: { ...s.params, [dim]: Math.max(MIN_SIZE, value) } })),
  setLid: (lid) =>
    set((s) => {
      // Which panels a given top does not have: anything selected among them is
      // no longer something the box has, and a cut in a wall of a lid that went
      // away went with it.
      const gone = (id: string) =>
        id === "top" ? lid !== "fixed"
        : id === "lid-slide" || id.startsWith("liner-") || id.startsWith("rail-") || id.startsWith("groove-peg-")
          || id.startsWith("frame-") ? lid !== "slide"
        : id.startsWith("lid-") ? lid !== "liftoff" && lid !== "chest"
        : false;
      const panelGone = (id: string | null) => id !== null && isBoxPanel(id) && gone(id);
      // Openings cut into walls of a lid go away with that lid.
      const openings = s.params.openings.filter((o) => !gone(o.panel));
      const lostCut = s.params.openings.some((o) => gone(o.panel) && o.id === s.selected);
      return {
        params: { ...s.params, lid, openings },
        selected: panelGone(s.selected) || lostCut ? null : s.selected,
        lidOpen: 0.5,
      };
    }),
  setThickness: (ids, t) =>
    set((s) => {
      if (!(t > 0)) return s;
      const thickness = { ...s.params.thickness };
      // Wall 1, wall 2, ... of a many-sided box are all cut from one board, so
      // a thickness set on any of them is the thickness of all of them.
      for (const id of ids) {
        const key = panelThicknessKey(s.params, id);
        if (key in thickness) thickness[key] = t;
      }
      const dividers = s.params.dividers.map((d) => (ids.includes(d.id) ? { ...d, thickness: t } : d));
      return { params: { ...s.params, thickness, dividers } };
    }),
  setAllThickness: (t) =>
    set((s) => {
      if (!(t > 0)) return s;
      const thickness = Object.fromEntries(Object.keys(s.params.thickness).map((k) => [k, t])) as typeof s.params.thickness;
      const dividers = s.params.dividers.map((d) => ({ ...d, thickness: t }));
      return { params: { ...s.params, thickness, dividers } };
    }),
  addOpening: (shape, panel, center, artwork) => {
    const p = get().params;
    const d = artwork ? { width: artwork.size[0], height: artwork.size[1], radius: 0 } : shapeDefaults(shape);
    const safe = openingSafeRect(p, panel);
    // Without a drop point, a handle goes near the top edge of its wall, and anything else in the middle.
    const top = isWallId(panel) && shape !== "fan" && shape !== "artwork" && shape !== "square";
    const at: Vec2 = center ?? (safe ? [(safe.x0 + safe.x1) / 2, top ? safe.y1 - d.height / 2 : (safe.y0 + safe.y1) / 2] : [0, 0]);
    const fitted = clampOpening(p, {
      id: nextOpeningId(p), panel, shape, center: at, width: d.width, height: d.height, radius: d.radius,
      // Handles come in pairs; a fan or a drawing sits in one wall.
      pair: shape !== "fan" && shape !== "artwork",
      ...(artwork ? { artwork } : {}),
    });
    if (!fitted) return null;
    set({ params: { ...p, openings: [...p.openings, fitted] }, selected: fitted.id });
    return fitted.id;
  },
  updateOpening: (id, patch) =>
    set((s) => {
      const openings = s.params.openings.map((o) => {
        if (o.id !== id) return o;
        const next = { ...o, ...patch };
        // A change that cannot be cut leaves the opening as it was.
        return clampOpening(s.params, next) ?? o;
      });
      return { params: { ...s.params, openings } };
    }),
  addPattern: (pattern, artwork, panels) => {
    const p = get().params;
    // Asked for no panels in particular, a pattern goes on the walls no other
    // pattern is on yet; with every wall taken, on all of them in place of the others.
    const used = new Set(p.patterns.flatMap((f) => f.panels));
    const walls = patternWallIds(p);
    const free = walls.filter((w) => !used.has(w));
    const on = panels ?? (free.length ? free : walls);
    const fill: PatternFill = {
      ...DEFAULT_PATTERN, id: nextPatternId(p), pattern, panels: on, rotation: patternDef(pattern).rotation ?? 0,
      ...(artwork ? { artwork } : {}),
    };
    // A wall holds one pattern: the new one replaces what was on its panels,
    // and a pattern left on no panel at all goes.
    const others = p.patterns
      .map((f) => ({ ...f, panels: f.panels.filter((x) => !on.includes(x)) }))
      .filter((f) => f.panels.length > 0);
    set({ params: { ...p, patterns: [...others, fill] }, selected: fill.id });
    return fill.id;
  },
  updatePattern: (id, patch) =>
    set((s) => ({
      params: {
        ...s.params,
        patterns: s.params.patterns.map((f) => {
          // A panel put under this pattern leaves any other it was under:
          // one pattern to a panel, never two cut over each other.
          if (f.id !== id) return patch.panels ? { ...f, panels: f.panels.filter((x) => !patch.panels!.includes(x)) } : f;
          const { settings, ...rest } = patch;
          const next = { ...f, ...rest };
          if (settings) next.settings = { ...f.settings, [next.pattern]: { ...f.settings[next.pattern], ...settings } };
          return next;
        }),
      },
    })),
  removePattern: (id) =>
    set((s) => ({
      params: { ...s.params, patterns: s.params.patterns.filter((f) => f.id !== id) },
      selected: s.selected === id ? null : s.selected,
    })),
  removeOpening: (id) =>
    set((s) => ({
      params: { ...s.params, openings: s.params.openings.filter((o) => o.id !== id) },
      selected: s.selected === id ? null : s.selected,
    })),
  setDividerHeight: (height) =>
    set((s) => {
      const h = clampDividerHeight(s.params, height);
      // Reaching the top of the walls means full height again.
      const dividerHeight = h == null || h >= maxDividerHeight(s.params) ? null : h;
      return { params: { ...s.params, dividerHeight } };
    }),
  addDivider: (axis, position, pair) => {
    const p = get().params;
    // A polygon's goes between the walls that have the fewest so far.
    if (p.shape === "polygon" && pair == null) {
      const count = (k: number) => boxDividers(p).filter((x) => x.pair === k).length;
      pair = 0;
      for (let k = 1; k < p.sides / 2; k++) if (count(k) < count(pair)) pair = k;
    }
    const d: Divider = { id: nextDividerId(p), axis, position: 0, thickness: newDividerThickness(p), ...(p.shape === "polygon" ? { pair } : {}) };
    d.position = position ?? largestGapCenter(p, d);
    d.position = clampDividerPosition(p, d, d.position);
    if (p.shape === "rectangle") {
      // Wall to wall; crossing what it meets.
      const made = addRun(p, axis, d.position, d.thickness);
      set({ params: { ...p, dividers: made.dividers }, selected: made.id });
      return made.id;
    }
    set({ params: { ...p, dividers: [...p.dividers, d] }, selected: d.id });
    return d.id;
  },
  updateDivider: (id, patch) =>
    set((s) => {
      const d = s.params.dividers.find((x) => x.id === id);
      // A rectangle's board moves with what ends on it.
      if (d && s.params.shape === "rectangle" && d.pair == null && patch.position != null) {
        const moved = moveRun(s.params, id, patch.position);
        return { params: { ...s.params, dividers: moved } };
      }
      return {
        params: {
          ...s.params,
          dividers: s.params.dividers.map((x) => {
            if (x.id !== id) return x;
            const next = { ...x, ...patch };
            return { ...next, position: clampDividerPosition(s.params, next, next.position) };
          }),
        },
      };
    }),
  removeDivider: (id) => {
    set((s) => ({
      params: { ...s.params, dividers: s.params.shape === "rectangle" ? removeRun(s.params, id) : s.params.dividers.filter((d) => d.id !== id) },
      selected: s.selected === id ? null : s.selected,
    }));
  },
  distribute: (like) => {
    set((s) => {
      if (s.params.shape !== "rectangle") return { params: { ...s.params, dividers: distributeDividers(s.params, like) } };
      // Every line of that way, wall to wall.
      const L = dividerLine(s.params, { ...like, axis: like.axis === "x" ? "y" : "x" }).length;
      const whole = { key: "", run: like.id, axis: like.axis, position: like.position, thickness: like.thickness, from: 0, to: L };
      return { params: { ...s.params, dividers: evenOut(s.params, whole) } };
    });
  },
  applyDividerPreset: (preset) => {
    const p = get().params;
    set({ params: { ...p, dividers: presetDividers(p, preset, newDividerThickness(p)) }, selected: null });
  },
  addPiece: (axis, at) => {
    const p = get().params;
    const made = addPiece(p, axis, at, newDividerThickness(p));
    if (!made.key) return;
    set({ params: { ...p, dividers: made.dividers }, selected: made.key });
  },
  movePiece: (key, position) => {
    const p = get().params;
    const moved = movePiece(p, key, position);
    if (moved.dividers === p.dividers) return;
    set({ params: { ...p, dividers: moved.dividers }, selected: moved.key });
  },
  removePiece: (key) => {
    const p = get().params;
    set({ params: { ...p, dividers: removePiece(p, key) }, selected: null });
  },
  evenOutPiece: (key) => {
    const p = get().params;
    const piece = pieceOf(p, key);
    if (!piece) return;
    const next = { ...p, dividers: evenOut(p, piece) };
    // The piece itself may have moved: keep it selected where it went.
    set({ params: next, selected: pieceAt(next, piece.run, (piece.from + piece.to) / 2)?.key ?? null });
  },
  setKerf: (kerf) => set({ kerf: Math.max(0, kerf) }),
  setInnerCorners: (innerCorners) => set({ innerCorners }),
  setToolDiameter: (d) => set({ toolDiameter: Math.max(0, d) }),
  setExplode: (explode) => set({ explode }),
  setLidOpen: (open) => set({ lidOpen: Math.min(1, Math.max(0, open)) }),
  select: (selected) => set({ selected }),
  hover: (hovered) => set({ hovered }),
  setDropTarget: (dropTarget) => set({ dropTarget }),
  setDividerPreview: (dividerPreview) => set({ dividerPreview }),
  toggleLayout: () => set((s) => ({ showLayout: !s.showLayout })),
  setEngraveActive: (engraveActive) => set({ engraveActive }),
  addEngraving: (e) => set((s) => ({ params: { ...s.params, engravings: [...s.params.engravings, e] }, selected: e.id, engraveActive: true })),
  updateEngraving: (id, patch) =>
    set((s) => ({
      params: {
        ...s.params,
        engravings: s.params.engravings.map((e) => (e.id !== id ? e : typeof patch === "function" ? patch(e) : { ...e, ...patch })),
      },
    })),
  removeEngraving: (id) =>
    set((s) => ({
      params: { ...s.params, engravings: s.params.engravings.filter((e) => e.id !== id) },
      selected: s.selected === id ? null : s.selected,
    })),
  setMarks: (marks) => set({ marks }),
  setEngraveNotice: (engraveNotice) => set({ engraveNotice }),
  setLayerColor: (layer, color) =>
    set((s) => {
      const layerColors = { ...s.layerColors, [layer]: color };
      localStorage.setItem(COLORS_KEY, JSON.stringify(layerColors));
      return { layerColors };
    }),
  setTool: (tool) =>
    set((s) => {
      // Back in Patterns with nothing picked, the pattern last worked on is
      // picked again, so its settings show rather than the gallery. A picked
      // wall stays picked: the gallery then puts a pattern on it alone.
      if (tool !== "patterns" || s.selected !== null) return { tool };
      const last = s.params.patterns.find((f) => f.id === lastPattern) ?? s.params.patterns.at(-1);
      return { tool, selected: last?.id ?? s.selected };
    }),
  setExportLabels: (exportLabels) => set({ exportLabels }),
  setExportScale: (exportScale) => set({ exportScale }),
  // Putting the banana away clears the pile too.
  setShowBanana: (showBanana) => set({ showBanana, moreBananas: 0 }),
  addBananas: () => set((s) => ({ moreBananas: s.moreBananas + 30 })),
  reset: () => set({ tool: "shape", started: false, params: DEFAULT_BOX, kerf: 0.1, innerCorners: "sharp", toolDiameter: 3, selected: null, lidOpen: 0.5, marks: null, engraveNotice: [] }),
}));

/** True if two parameter sets give the same box (engravings don't change it). */
export function sameGeometry(a: BoxParams, b: BoxParams): boolean {
  if (a === b) return true;
  return (Object.keys(b) as (keyof BoxParams)[]).every((k) => k === "engravings" || a[k] === b[k]);
}

// Derive `geometry` from `params`.
useStore.subscribe((s) => {
  if (!sameGeometry(s.geometry, s.params)) useStore.setState({ geometry: s.params });
});

/** Puts another design in place of the one shown; undo brings that back. */
export function openDesign(saved: Saved): void {
  useStore.setState((s) => ({
    ...saved, started: true, selected: null, hovered: null, marks: null,
    engraveActive: s.engraveActive || saved.params.engravings.length > 0,
  }));
}

// A link opened while the app is already on the page only changes the hash.
window.addEventListener("hashchange", () => {
  const raw = location.hash.slice(1);
  if (!raw) return;
  try {
    openDesign(parseSaved(decodeLink(raw)));
    history.replaceState(null, "", location.pathname + location.search);
  } catch {
    // Not a design: leave the one shown as it is.
  }
});

/** What makes up the design: saved, shared, and gone back over by undo. */
export const savedState = (s: State): Saved => ({ params: s.params, kerf: s.kerf, innerCorners: s.innerCorners, toolDiameter: s.toolDiameter });

/** A link that opens exactly this design. */
export function shareLink(): string {
  const hash = btoa(encodeURIComponent(JSON.stringify(savedState(useStore.getState()))));
  return `${location.origin}${location.pathname}${location.search}#${hash}`;
}

// Autosave to local storage, at most once per pause in editing (not on every
// drag step), so a reload keeps the design. Never throws into the store.
let saveTimer: ReturnType<typeof setTimeout> | undefined;
useStore.subscribe((s, prev) => {
  // Back on the start screen there is no design to keep: a reload shows it again.
  if (!s.started) {
    clearTimeout(saveTimer);
    try { localStorage.removeItem(DESIGN_KEY); } catch { /* storage disabled */ }
    return;
  }
  if (s.params === prev.params && s.kerf === prev.kerf && s.innerCorners === prev.innerCorners && s.toolDiameter === prev.toolDiameter) return;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try {
      localStorage.setItem(DESIGN_KEY, JSON.stringify(savedState(useStore.getState())));
    } catch {
      // Storage full or disabled: the design just isn't kept across reloads.
    }
  }, 500);
});

// Picking an opening, a divider or an engraving (in the 3D view, the layout or
// by adding one) opens the tool that edits it, so its settings are in view.
/** The pattern picked last, to pick again on coming back to Patterns. */
let lastPattern: string | null = null;

useStore.subscribe((s, prev) => {
  if (!s.selected || s.selected === prev.selected) return;
  const id = s.selected;
  if (s.params.patterns.some((f) => f.id === id)) lastPattern = id;
  const tool: Tool | null =
    s.params.openings.some((o) => o.id === id) ? "openings"
      : s.params.patterns.some((f) => f.id === id) ? "patterns"
      : s.params.dividers.some((d) => d.id === id) ? "dividers"
        : s.params.engravings.some((e) => e.id === id) ? "engrave"
          : null;
  if (tool && tool !== s.tool) useStore.setState({ tool });
});
