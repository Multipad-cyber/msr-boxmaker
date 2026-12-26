// Flat cut layout and SVG export.

import type { Panel, Part } from "./assembly.js";
import { baseOutline } from "./assembly.js";
import type { PartMarks } from "./engraving.js";
import { faceToUv, faceUvToPart, regionsToFace, uvToFace } from "./faces.js";
import {
  type Rect, type Region, type Vec2, clipLines, cornerRelief, loopBounds, offsetRegions, orientLoop,
  subtractFromRegions,
} from "./geometry.js";

/**
 * How inner corners are cut. A round beam or bit can't cut a sharp inside
 * corner; it leaves a small radius that stops mating fingers from seating.
 * - sharp: leave it (fine for lasers with a thin kerf)
 * - relief: tiny dog-bone sized from the kerf, for lasers
 * - dogbone: dog-bone for a CNC bit of `toolDiameter`
 */
export type InnerCornerMode = "sharp" | "relief" | "dogbone";

export interface LayoutOptions {
  /** Kerf (laser beam width) in mm. Parts are grown by kerf / 2. */
  kerf?: number;
  /** Space between parts in mm. */
  gap?: number;
  innerCorners?: InnerCornerMode;
  /** CNC bit diameter in mm, for innerCorners = "dogbone". */
  toolDiameter?: number;
}

/** Shortest relief a laser gets even with zero kerf, mm. */
export const MIN_RELIEF_RADIUS = 0.05;

/** Radius of the corner circles for a mode, in mm (0 = sharp). */
export function reliefRadius(opts: LayoutOptions): number {
  switch (opts.innerCorners ?? "sharp") {
    case "sharp": return 0;
    // The kerf offset shrinks the relief circle by the beam radius k. With a
    // radius above ~1.21 k the remaining pocket stays connected to the cut,
    // and its deepest point lies exactly k from the corner: the beam clears it.
    case "relief": return Math.max(((opts.kerf ?? 0) / 2) * 1.5, MIN_RELIEF_RADIUS);
    case "dogbone": return Math.max(opts.toolDiameter ?? 0, 0) / 2;
  }
}

export interface PlacedPart {
  part: Part;
  /** Regions moved to sheet coordinates (y down, origin top-left). */
  regions: Region[];
  bounds: Rect;
  /**
   * Where to sand: the edge of the finished box crossing this part, so the
   * excess of a long finger can be sanded down to it. Sheet coordinates.
   */
  sand: Vec2[][];
  /**
   * The part's bend cuts, if it is one of the parts that gets bent: open lines
   * in sheet coordinates, on their own layer so their power can be set apart.
   */
  bendCuts: Vec2[][];
  /** Lines a pattern engraves on the part, in sheet coordinates: on the engraved lines' layer. */
  engraved: Vec2[][];
  /**
   * Maps the part's face coordinates to sheet coordinates. Parts with an
   * outside lie outside-up, so engravings in face coordinates are not mirrored.
   */
  toSheet: (p: Vec2) => Vec2;
}

export interface Layout {
  placed: PlacedPart[];
  width: number;
  height: number;
}

/**
 * Where a part reaches past the finished box: the panel's own outline, kept
 * only where material lies beyond it. Sand down to this line. Takes the part's
 * regions in face coordinates and returns lines in the same coordinates.
 */
function sandLines(part: Part, faceRegions: Region[]): Vec2[][] {
  const base = regionsToFace(part.panel, [{ outer: orientLoop(baseOutline(part.panel), true), holes: [] }]);
  const beyond = subtractFromRegions(faceRegions, base.flatMap((r) => [r.outer, ...r.holes]));
  if (beyond.length === 0) return [];
  // Grown a hair so the line the two shapes share falls inside the growth and
  // survives the clip; a flush edge has no growth and gives no line.
  const loops = offsetRegions(beyond, 0.05).flatMap((r) => [r.outer, ...r.holes]);
  return base
    .flatMap((r) => clipLines([[...r.outer, r.outer[0]]], loops))
    .filter((l) => l.length > 1);
}

/** Simple shelf packing: tallest parts first, rows of limited width. */
export function layoutParts(parts: Part[], opts: LayoutOptions = {}): Layout {
  const kerf = opts.kerf ?? 0;
  const gap = opts.gap ?? 5;
  const items = parts
    .filter((p) => p.regions.length > 0)
    .map((part) => {
      // Relief on the true outline first, then grow by kerf/2 for the beam.
      // Lay out in face coordinates: parts with an outside lie outside-up.
      const trueRegions = regionsToFace(part.panel, cornerRelief(part.regions, reliefRadius(opts)));
      const regions = offsetRegions(trueRegions, kerf / 2);
      // Where it sticks out past the finished box, from the outline before the
      // beam took its kerf - that is what a sanding line has to measure against.
      const sand = sandLines(part, trueRegions);
      // Bend cuts reach a hair past the outline on purpose, so the beam is not
      // asked to stop exactly on it; they count towards the room the part needs.
      const cuts = (part.panel.bendCuts ?? []).map((l) => l.map((q) => uvToFace(part.panel, q)));
      const b = loopBounds([...regions.flatMap((r) => r.outer), ...cuts.flat()]);
      return { part, regions, sand, bendCuts: cuts, b, w: b.x1 - b.x0, h: b.y1 - b.y0 };
    })
    .sort((a, b) => b.h - a.h);

  const totalArea = items.reduce((s, i) => s + (i.w + gap) * (i.h + gap), 0);
  const maxRow = Math.max(...items.map((i) => i.w), Math.sqrt(totalArea) * 1.4);

  const placed: PlacedPart[] = [];
  let x = 0, y = 0, rowH = 0, width = 0;
  for (const it of items) {
    if (x > 0 && x + it.w > maxRow) { x = 0; y += rowH + gap; rowH = 0; }
    // Flip b so the part reads upright (b up -> sheet y down).
    const ox = x, oy = y, b = it.b;
    const toSheet = ([px, py]: Vec2): Vec2 => [px - b.x0 + ox, b.y1 - py + oy];
    const regions = it.regions.map((r) => ({
      outer: r.outer.map(toSheet).reverse(),
      holes: r.holes.map((h) => h.map(toSheet).reverse()),
    }));
    placed.push({
      part: it.part,
      regions,
      sand: it.sand.map((l) => l.map(toSheet)),
      bendCuts: it.bendCuts.map((l) => l.map(toSheet)),
      engraved: (it.part.engraved ?? []).map((l) => l.map((q) => toSheet(uvToFace(it.part.panel, q)))),
      bounds: { x0: x, y0: y, x1: x + it.w, y1: y + it.h },
      toSheet,
    });
    x += it.w + gap;
    rowH = Math.max(rowH, it.h);
    width = Math.max(width, x - gap);
  }
  return { placed, width, height: y + rowH };
}

export const fmt = (n: number) => (Math.round(n * 1000) / 1000).toString();
export const escapeXml = (s: string) => s.replace(/[<>&"']/g, (c) => `&#${c.charCodeAt(0)};`);

export function regionPath(r: Region): string {
  const loop = (l: Vec2[]) => "M" + l.map(([x, y]) => `${fmt(x)} ${fmt(y)}`).join(" L") + " Z";
  return [r.outer, ...r.holes].map(loop).join(" ");
}

export function linePath(l: Vec2[]): string {
  return "M" + l.map(([x, y]) => `${fmt(x)} ${fmt(y)}`).join(" L");
}

/**
 * Colours of the output layers. Laser software (LightBurn, RDWorks, …)
 * assigns cut/engrave settings by colour.
 */
export interface LayerColors {
  /** Cut lines (outlines and holes). */
  cut: string;
  /** Filled engraving. */
  engrave: string;
  /** Engraved lines (score). */
  score: string;
  /** Part names. */
  label: string;
  /** Bend cuts: cut all the way through, but their own layer for their own power. */
  bendCuts: string;
}

/**
 * LightBurn's default layer palette. LightBurn puts an imported shape on the
 * layer whose colour matches exactly, so export colours must be these values.
 * T1/T2 are tool layers: shown, but never sent to the laser.
 */
export const LIGHTBURN_PALETTE: readonly { id: string; hex: string; tool?: true }[] = [
  { id: "00", hex: "#000000" }, { id: "01", hex: "#0000ff" }, { id: "02", hex: "#ff0000" },
  { id: "03", hex: "#00e000" }, { id: "04", hex: "#d0d000" }, { id: "05", hex: "#ff8000" },
  { id: "06", hex: "#00e0e0" }, { id: "07", hex: "#ff00ff" }, { id: "08", hex: "#b4b4b4" },
  { id: "09", hex: "#0000a0" }, { id: "10", hex: "#a00000" }, { id: "11", hex: "#00a000" },
  { id: "12", hex: "#a0a000" }, { id: "13", hex: "#c08000" }, { id: "14", hex: "#00a0ff" },
  { id: "15", hex: "#a000a0" }, { id: "16", hex: "#808080" }, { id: "17", hex: "#7d87b9" },
  { id: "18", hex: "#bb7784" }, { id: "19", hex: "#4a6fe3" }, { id: "20", hex: "#d33f6a" },
  { id: "21", hex: "#8cd78c" }, { id: "22", hex: "#f0b98d" }, { id: "23", hex: "#f6c4e1" },
  { id: "24", hex: "#fa9ed4" }, { id: "25", hex: "#500a78" }, { id: "26", hex: "#b45a00" },
  { id: "27", hex: "#004754" }, { id: "28", hex: "#86fa88" }, { id: "29", hex: "#ffdb66" },
  { id: "T1", hex: "#f36926", tool: true }, { id: "T2", hex: "#0c96d9", tool: true },
];

export const DEFAULT_LAYER_COLORS: LayerColors = {
  cut: "#000000", // 00
  engrave: "#0000ff", // 01
  score: "#00e000", // 03: own layer, LightBurn runs it in Line mode, not Fill
  label: "#ff0000", // 02: lasered by default; pick T1 to keep labels as notes only
  bendCuts: "#00a0ff", // 14: cut all the way through, but its own layer for its own power
};

export interface SvgOptions extends LayoutOptions {
  /** Add part names as text on their own layer. */
  labels?: boolean;
  /** Draw where to sand long fingers flush, on a tool layer. Default true. */
  sandLines?: boolean;
  colors?: Partial<LayerColors>;
  /** Margin around the layout in mm. */
  margin?: number;
  /** Label text per part; defaults to "name · thickness mm". */
  labelFor?: (part: Part) => string;
  /** Engravings per panel id, in face coordinates (see engrave module). */
  marks?: Record<string, PartMarks[]>;
  /**
   * A bar of known length under the parts, on a layer of its own, to check the
   * file came out at the right scale: 100 mm by default, false for none.
   */
  scaleBar?: { length: number; label: string } | false;
}

/** Room taken under the parts by the scale bar, mm. */
const SCALE_ROOM = 16;

/**
 * The marks that go on one part: its own, and those on its flat faces if it is
 * bent, carried over into its own face coordinates.
 */
export function partMarks(panel: Panel, marks: Record<string, PartMarks[]> | undefined): PartMarks[] {
  const own = marks?.[panel.id] ?? [];
  const carried = (panel.faces ?? []).flatMap((f) => {
    const move = (q: Vec2): Vec2 => uvToFace(panel, faceUvToPart(f, faceToUv(f.panel, q)));
    return (marks?.[f.panel.id] ?? []).map((m) => ({
      fill: m.fill.map((r) => ({ outer: r.outer.map(move), holes: r.holes.map((h) => h.map(move)) })),
      lines: m.lines.map((l) => l.map(move)),
    }));
  });
  return [...own, ...carried];
}

/** Splits marks into sheet-space fill paths and line paths for one part. */
export function placedMarks(p: PlacedPart, marks: PartMarks[] | undefined): { fills: string[]; lines: string[] } {
  const fills: string[] = [];
  const lines: string[] = [];
  for (const m of marks ?? []) {
    for (const r of m.fill) fills.push(regionPath({ outer: r.outer.map(p.toSheet), holes: r.holes.map((h) => h.map(p.toSheet)) }));
    for (const l of m.lines) if (l.length > 1) lines.push(linePath(l.map(p.toSheet)));
  }
  return { fills, lines };
}

/**
 * LightBurn's T1: shown on screen, never sent to the laser. The sanding line
 * is a note to the person at the table, not a cut.
 */
export const SAND_COLOR = "#f36926";

export function layoutToSvg(layout: Layout, opts: SvgOptions = {}): string {
  const m = opts.margin ?? 5;
  const c = { ...DEFAULT_LAYER_COLORS, ...opts.colors };
  const bar = opts.scaleBar === undefined ? { length: 100, label: "100 mm" } : opts.scaleBar;
  const W = Math.max(layout.width, bar ? bar.length : 0) + 2 * m;
  const H = layout.height + 2 * m + (bar ? SCALE_ROOM : 0);
  // One group per part, holding every line of it whatever its colour, so a
  // part moves as one in LightBurn and the like; the colour alone says which
  // laser layer a line goes to. Within a part, engraving comes before cutting,
  // for programs that run a file in order.
  const groups: string[] = [];
  for (const p of layout.placed) {
    // A panel's id can come from a shared design: it never closes the attribute it is in.
    const id = escapeXml(p.part.panel.id);
    const body: string[] = [];
    const { fills, lines } = placedMarks(p, partMarks(p.part.panel, opts.marks));
    for (const d of fills) body.push(`    <path d="${d}" fill="${c.engrave}" stroke="none" fill-rule="evenodd"/>`);
    for (const d of lines) body.push(`    <path d="${d}" fill="none" stroke="${c.score}" stroke-width="0.1"/>`);
    for (const l of p.engraved) body.push(`    <path d="${linePath(l)}" fill="none" stroke="${c.score}" stroke-width="0.1"/>`);
    for (const l of p.bendCuts)
      body.push(`    <path d="${linePath(l)}" fill="none" stroke="${c.bendCuts}" stroke-width="0.1"/>`);
    if (opts.sandLines !== false)
      for (const l of p.sand) body.push(`    <path d="${linePath(l)}" fill="none" stroke="${SAND_COLOR}" stroke-width="0.3" stroke-dasharray="2 1"/>`);
    if (opts.labels) {
      const cx = (p.bounds.x0 + p.bounds.x1) / 2;
      const cy = (p.bounds.y0 + p.bounds.y1) / 2;
      const size = Math.min(8, (p.bounds.y1 - p.bounds.y0) / 4);
      const text = opts.labelFor ? opts.labelFor(p.part) : `${p.part.panel.name} · ${fmt(p.part.panel.thickness)} mm`;
      body.push(
        `    <text x="${fmt(cx)}" y="${fmt(cy)}" font-family="sans-serif" font-size="${fmt(size)}" text-anchor="middle" dominant-baseline="middle" fill="${c.label}">${escapeXml(text)}</text>`,
      );
    }
    body.push(`    <path id="${id}" d="${p.regions.map(regionPath).join(" ")}" fill="none" stroke="${c.cut}" stroke-width="0.1" fill-rule="evenodd"/>`);
    groups.push(`  <g id="part-${id}" inkscape:label="${escapeXml(p.part.panel.name)}">`, ...body, "  </g>");
  }
  if (bar) {
    // A line with a tick at each end, measured between the ticks, and what it is under it.
    const y = layout.height + 6;
    const [x0, x1] = [0, bar.length];
    groups.push(
      `  <g id="scale" inkscape:label="Scale bar">`,
      `    <path d="M${fmt(x0)} ${fmt(y - 2)} V${fmt(y + 2)} M${fmt(x0)} ${fmt(y)} H${fmt(x1)} M${fmt(x1)} ${fmt(y - 2)} V${fmt(y + 2)}" fill="none" stroke="${c.label}" stroke-width="0.3"/>`,
      `    <text x="${fmt((x0 + x1) / 2)}" y="${fmt(y + 7)}" font-family="sans-serif" font-size="5" text-anchor="middle" fill="${c.label}">${escapeXml(bar.label)}</text>`,
      "  </g>",
    );
  }
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" width="${fmt(W)}mm" height="${fmt(H)}mm" viewBox="${fmt(-m)} ${fmt(-m)} ${fmt(W)} ${fmt(H)}">`,
    ...groups,
    "</svg>",
  ].join("\n");
}

export function partsToSvg(parts: Part[], opts: SvgOptions = {}): string {
  return layoutToSvg(layoutParts(parts, opts), opts);
}
