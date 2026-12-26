// LightBurn project export (.lbrn).
//
// The older .lbrn, not .lbrn2: both hold the same things, but .lbrn spells out
// every point as XML where .lbrn2 packs them into strings, and LightBurn opens
// either. There is no published description; this follows files LightBurn wrote.

import type { Part } from "./assembly.js";
import type { Vec2 } from "./geometry.js";
import {
  DEFAULT_LAYER_COLORS, LIGHTBURN_PALETTE, type Layout, type LayerColors, SAND_COLOR, type SvgOptions,
  escapeXml, fmt, partMarks,
} from "./svg.js";

export interface LightBurnOptions extends Omit<SvgOptions, "margin"> {
  /** Names the layers get in LightBurn's list; English by default. */
  layerNames?: Partial<Record<keyof LayerColors, string>>;
}

const LAYER_NAMES: Record<keyof LayerColors, string> = {
  engrave: "Engrave", score: "Score", label: "Labels", bendCuts: "Bend cuts", cut: "Cut",
};

/** The order the layers run in: the outline last, so a part does not drop out before the rest is done. */
const LAYER_ORDER = Object.keys(LAYER_NAMES) as (keyof LayerColors)[];

/** LightBurn's number for a palette colour: 0-29, then 30 and 31 for T1 and T2. Any other colour is black, 0. */
function layerIndex(hex: string): number {
  return Math.max(0, LIGHTBURN_PALETTE.findIndex((c) => c.hex === hex.toLowerCase()));
}

export function layoutToLightBurn(layout: Layout, opts: LightBurnOptions = {}): string {
  const colors = { ...DEFAULT_LAYER_COLORS, ...opts.colors };
  const names = { ...LAYER_NAMES, ...opts.layerNames };
  const bar = opts.scaleBar === undefined ? { length: 100, label: "100 mm" } : opts.scaleBar;
  const index = (l: keyof LayerColors) => layerIndex(colors[l]);
  const H = layout.height + (bar ? 16 : 0);
  // The sheet has y down, a LightBurn file y up.
  const flip = ([x, y]: Vec2): Vec2 => [x, H - y];
  const used = new Set<number>();

  const path = (points: Vec2[], layer: number, closed: boolean): string[] => {
    const [a, b] = [points[0], points[points.length - 1]];
    // A line that ends where it began is a loop: LightBurn only fills or offsets closed shapes.
    if (points.length > 3 && Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-6) {
      points = points.slice(0, -1);
      closed = true;
    }
    if (points.length < 2) return [];
    used.add(layer);
    const n = points.length;
    return [
      `<Shape Type="Path" CutIndex="${layer}">`,
      "<XForm>1 0 0 1 0 0</XForm>",
      ...points.map(flip).map(([x, y]) => `<V vx="${fmt(x)}" vy="${fmt(y)}"/>`),
      ...Array.from({ length: closed ? n : n - 1 }, (_, i) => `<P T="L" p0="${i}" p1="${(i + 1) % n}"/>`),
      "</Shape>",
    ];
  };
  const text = (at: Vec2, size: number, str: string): string[] => {
    const layer = index("label"), [x, y] = flip(at);
    used.add(layer);
    // Ah and Av 1: centred on the point. H is the font size in mm.
    return [
      `<Shape Type="Text" CutIndex="${layer}" Font="Arial,-1,100,5,50,0,0,0,0,0" Str="${escapeXml(str)}" H="${fmt(size)}" LS="0" LnS="0" Ah="1" Av="1" Weld="1">`,
      `<XForm>1 0 0 1 ${fmt(x)} ${fmt(y)}</XForm>`,
      "</Shape>",
    ];
  };
  const group = (children: string[]) =>
    ['<Shape Type="Group">', "<XForm>1 0 0 1 0 0</XForm>", "<Children>", ...children, "</Children>", "</Shape>"];

  const shapes: string[] = [];
  // One group per part, as in the SVG, so a part moves as one.
  for (const p of layout.placed) {
    const body: string[] = [];
    const add = (points: Vec2[], layer: number, closed = false) => { for (const s of path(points, layer, closed)) body.push(s); };
    for (const m of partMarks(p.part.panel, opts.marks)) {
      for (const r of m.fill) for (const l of [r.outer, ...r.holes]) add(l.map(p.toSheet), index("engrave"), true);
      for (const l of m.lines) if (l.length > 1) add(l.map(p.toSheet), index("score"));
    }
    for (const l of p.engraved) add(l, index("score"));
    for (const l of p.bendCuts) add(l, index("bendCuts"));
    if (opts.sandLines !== false) for (const l of p.sand) add(l, layerIndex(SAND_COLOR));
    if (opts.labels) {
      const b = p.bounds;
      const name = opts.labelFor ?? ((q: Part) => `${q.panel.name} · ${fmt(q.panel.thickness)} mm`);
      body.push(...text([(b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2], Math.min(8, (b.y1 - b.y0) / 4), name(p.part)));
    }
    for (const r of p.regions) for (const l of [r.outer, ...r.holes]) add(l, index("cut"), true);
    shapes.push(...group(body));
  }
  if (bar) {
    const y = layout.height + 6, layer = index("label"), x1 = bar.length;
    shapes.push(...group([
      ...path([[0, y - 2], [0, y + 2]], layer, false),
      ...path([[0, y], [x1, y]], layer, false),
      ...path([[x1, y - 2], [x1, y + 2]], layer, false),
      ...text([x1 / 2, y + 5], 5, bar.label),
    ]));
  }

  // Only what the design knows: which layers there are, filled or line, and in
  // what order. Speed and power belong to the machine and are set in LightBurn.
  const settings: string[] = [];
  const setting = (type: string, layer: number, name: string) => settings.push(
    `<CutSetting type="${type}">`, `<index Value="${layer}"/>`, `<name Value="${escapeXml(name)}"/>`,
    `<priority Value="${settings.length / 5}"/>`, "</CutSetting>",
  );
  for (const layer of [...used].sort((a, b) => lastRole(a) - lastRole(b))) {
    const tool = LIGHTBURN_PALETTE[layer].tool;
    const roles = LAYER_ORDER.filter((l) => index(l) === layer);
    // Two things sharing a colour share a layer; filling is only safe if engraving has it to itself.
    if (tool) setting("Tool", layer, LIGHTBURN_PALETTE[layer].id);
    else setting(roles.length === 1 && roles[0] === "engrave" ? "Scan" : "Cut", layer, roles.map((l) => names[l]).join(" / "));
  }
  function lastRole(layer: number): number {
    return LAYER_ORDER.reduce((last, l, i) => (index(l) === layer ? i : last), -1);
  }

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<LightBurnProject AppVersion="1.0.06" FormatVersion="0" MaterialHeight="0" MirrorX="False" MirrorY="False">',
    ...settings, ...shapes,
    "</LightBurnProject>",
  ].join("\n");
}
