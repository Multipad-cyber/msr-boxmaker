// SVG import: turns vector artwork into filled areas and lines in mm.
//
// Safe for untrusted files: the document is only parsed, never inserted
// into the page, so scripts and event handlers can't run. Only geometry and
// the fill/stroke styles that decide what is engraved are read.

import svgpath from "svgpath";
import { type Region, type Vec2, loopBounds, unionLoops } from "../geometry.js";
import { encodePath, encodeRegions } from "./codec.js";

export type ImportWarning = "text" | "image" | "use" | "empty";

export interface ImportedArtwork {
  /** Filled areas, path data in mm, centred, y up. */
  fill: string;
  /** Lines from strokes, path data in mm, centred, y up. */
  lines: string;
  /** Natural size in mm. */
  size: Vec2;
  /** Things that were skipped. */
  warnings: ImportWarning[];
}

const UNIT_MM: Record<string, number> = { mm: 1, cm: 10, in: 25.4, pt: 25.4 / 72, pc: 25.4 / 6, px: 25.4 / 96, "": 25.4 / 96 };
const SKIP = new Set(["defs", "clippath", "mask", "symbol", "pattern", "marker", "metadata", "title", "desc", "style", "script", "foreignobject", "lineargradient", "radialgradient", "filter"]);

interface Style { fill: string; stroke: string; fillRule: string; display: string; visibility: string }
type Declarations = Record<string, string>;

function parseLength(v: string | null): { value: number; unit: string } | null {
  const m = v?.trim().match(/^([+-]?[\d.]+(?:e[+-]?\d+)?)\s*([a-z%]*)$/i);
  return m ? { value: parseFloat(m[1]), unit: m[2].toLowerCase() } : null;
}

function parseDeclarations(text: string): Declarations {
  const out: Declarations = {};
  for (const part of text.split(";")) {
    const i = part.indexOf(":");
    if (i > 0) out[part.slice(0, i).trim().toLowerCase()] = part.slice(i + 1).trim().replace(/\s*!important$/, "");
  }
  return out;
}

/** Simple CSS rules from <style>: .class, #id and tag selectors. */
function parseCss(doc: Document): { selector: string; decl: Declarations }[] {
  const rules: { selector: string; decl: Declarations }[] = [];
  for (const el of Array.from(doc.getElementsByTagName("style"))) {
    const css = (el.textContent ?? "").replace(/\/\*[\s\S]*?\*\//g, "");
    for (const m of css.matchAll(/([^{}]+)\{([^}]*)\}/g)) {
      const decl = parseDeclarations(m[2]);
      for (const sel of m[1].split(",")) rules.push({ selector: sel.trim(), decl });
    }
  }
  return rules;
}

function matches(el: Element, selector: string): boolean {
  if (selector.startsWith(".")) return (el.getAttribute("class") ?? "").split(/\s+/).includes(selector.slice(1));
  if (selector.startsWith("#")) return el.getAttribute("id") === selector.slice(1);
  return el.localName.toLowerCase() === selector.toLowerCase();
}

const num = (el: Element, name: string) => parseFloat(el.getAttribute(name) ?? "0") || 0;

/** Path data for the basic shapes. */
function shapePath(el: Element): string | null {
  switch (el.localName.toLowerCase()) {
    case "path": return el.getAttribute("d");
    case "rect": {
      const x = num(el, "x"), y = num(el, "y"), w = num(el, "width"), h = num(el, "height");
      if (w <= 0 || h <= 0) return null;
      let rx = el.hasAttribute("rx") ? num(el, "rx") : num(el, "ry");
      let ry = el.hasAttribute("ry") ? num(el, "ry") : rx;
      rx = Math.min(rx, w / 2); ry = Math.min(ry, h / 2);
      if (rx <= 0 || ry <= 0) return `M${x} ${y}H${x + w}V${y + h}H${x}Z`;
      return `M${x + rx} ${y}H${x + w - rx}A${rx} ${ry} 0 0 1 ${x + w} ${y + ry}V${y + h - ry}A${rx} ${ry} 0 0 1 ${x + w - rx} ${y + h}` +
        `H${x + rx}A${rx} ${ry} 0 0 1 ${x} ${y + h - ry}V${y + ry}A${rx} ${ry} 0 0 1 ${x + rx} ${y}Z`;
    }
    case "circle": case "ellipse": {
      const cx = num(el, "cx"), cy = num(el, "cy");
      const rx = el.localName === "circle" ? num(el, "r") : num(el, "rx");
      const ry = el.localName === "circle" ? rx : num(el, "ry");
      if (rx <= 0 || ry <= 0) return null;
      return `M${cx - rx} ${cy}A${rx} ${ry} 0 1 0 ${cx + rx} ${cy}A${rx} ${ry} 0 1 0 ${cx - rx} ${cy}Z`;
    }
    case "line": return `M${num(el, "x1")} ${num(el, "y1")}L${num(el, "x2")} ${num(el, "y2")}`;
    case "polyline": case "polygon": {
      const pts = (el.getAttribute("points") ?? "").trim().split(/[\s,]+/).map(Number);
      if (pts.length < 4) return null;
      let d = `M${pts[0]} ${pts[1]}`;
      for (let i = 2; i + 1 < pts.length; i += 2) d += `L${pts[i]} ${pts[i + 1]}`;
      return el.localName === "polygon" ? d + "Z" : d;
    }
  }
  return null;
}

/** Flattens a path (any commands, transformed) into subpaths of points. */
function flatten(d: string, transform: string, tol: number): { pts: Vec2[]; closed: boolean }[] {
  const subs: { pts: Vec2[]; closed: boolean }[] = [];
  let cur: { pts: Vec2[]; closed: boolean } | null = null;
  let x = 0, y = 0, sx = 0, sy = 0;
  const lineTo = (nx: number, ny: number) => { cur?.pts.push([nx, ny]); x = nx; y = ny; };
  const cubic = (x1: number, y1: number, x2: number, y2: number, x3: number, y3: number) => {
    // Adaptive subdivision until the control polygon is flat enough.
    const rec = (p0: Vec2, p1: Vec2, p2: Vec2, p3: Vec2, depth: number) => {
      const dx = p3[0] - p0[0], dy = p3[1] - p0[1];
      const d1 = Math.abs((p1[0] - p3[0]) * dy - (p1[1] - p3[1]) * dx);
      const d2 = Math.abs((p2[0] - p3[0]) * dy - (p2[1] - p3[1]) * dx);
      if (depth > 12 || (d1 + d2) * (d1 + d2) <= tol * tol * (dx * dx + dy * dy) * 16) { lineTo(p3[0], p3[1]); return; }
      const m = (a: Vec2, b: Vec2): Vec2 => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      const p01 = m(p0, p1), p12 = m(p1, p2), p23 = m(p2, p3), p012 = m(p01, p12), p123 = m(p12, p23), mid = m(p012, p123);
      rec(p0, p01, p012, mid, depth + 1);
      rec(mid, p123, p23, p3, depth + 1);
    };
    rec([x, y], [x1, y1], [x2, y2], [x3, y3], 0);
  };
  svgpath(d).transform(transform).abs().unarc().unshort().iterate((seg) => {
    const [cmd, ...a] = seg as [string, ...number[]];
    switch (cmd) {
      case "M": cur = { pts: [[a[0], a[1]]], closed: false }; subs.push(cur); x = sx = a[0]; y = sy = a[1]; break;
      case "L": lineTo(a[0], a[1]); break;
      case "H": lineTo(a[0], y); break;
      case "V": lineTo(x, a[0]); break;
      case "C": cubic(a[0], a[1], a[2], a[3], a[4], a[5]); break;
      // Quadratic as cubic.
      case "Q": cubic(x + (2 / 3) * (a[0] - x), y + (2 / 3) * (a[1] - y), a[2] + (2 / 3) * (a[0] - a[2]), a[3] + (2 / 3) * (a[1] - a[3]), a[2], a[3]); break;
      case "Z": if (cur) cur.closed = true; x = sx; y = sy; cur = null; break;
    }
  });
  return subs.filter((s) => s.pts.length > 1);
}

export function importSvg(source: string, parser: DOMParser = new DOMParser()): ImportedArtwork {
  const doc = parser.parseFromString(source, "image/svg+xml");
  const root = doc.documentElement;
  if (!root || root.localName.toLowerCase() !== "svg" || doc.getElementsByTagName("parsererror").length > 0) {
    throw new Error("not an SVG file");
  }

  // Size of one user unit in mm, from width/height and viewBox.
  const vb = (root.getAttribute("viewBox") ?? "").trim().split(/[\s,]+/).map(Number);
  const width = parseLength(root.getAttribute("width"));
  let mmPerUnit = UNIT_MM.px;
  if (width && width.unit in UNIT_MM) {
    const widthMm = width.value * UNIT_MM[width.unit];
    mmPerUnit = vb.length === 4 && vb[2] > 0 ? widthMm / vb[2] : UNIT_MM[width.unit];
  }
  const tol = 0.02 / mmPerUnit;

  const css = parseCss(doc);
  const warnings = new Set<ImportWarning>();
  const fillLoops: Region[] = [];
  const lines: Vec2[][] = [];

  const styleOf = (el: Element, inherited: Style): Style => {
    const s: Style = { ...inherited };
    const set = (d: Declarations) => {
      if (d.fill) s.fill = d.fill;
      if (d.stroke) s.stroke = d.stroke;
      if (d["fill-rule"]) s.fillRule = d["fill-rule"];
      if (d.display) s.display = d.display;
      if (d.visibility) s.visibility = d.visibility;
    };
    const attrs: Declarations = {};
    for (const n of ["fill", "stroke", "fill-rule", "display", "visibility"]) {
      const v = el.getAttribute(n);
      if (v) attrs[n] = v;
    }
    set(attrs); // presentation attributes < CSS rules < inline style
    for (const r of css) if (matches(el, r.selector)) set(r.decl);
    set(parseDeclarations(el.getAttribute("style") ?? ""));
    return s;
  };

  const walk = (el: Element, inherited: Style, transform: string) => {
    const tag = el.localName.toLowerCase();
    if (SKIP.has(tag)) return;
    if (tag === "text") { warnings.add("text"); return; }
    if (tag === "image") { warnings.add("image"); return; }
    if (tag === "use") { warnings.add("use"); return; }
    const style = styleOf(el, inherited);
    if (style.display === "none") return;
    const t = `${transform} ${el.getAttribute("transform") ?? ""}`.trim();
    const d = shapePath(el);
    if (d && style.visibility !== "hidden") {
      const subs = flatten(d, t, tol);
      if (style.fill !== "none" && style.fill !== "transparent") {
        fillLoops.push(...unionLoops(subs.map((s) => s.pts), style.fillRule === "evenodd"));
      }
      if (style.stroke && style.stroke !== "none" && style.stroke !== "transparent") {
        for (const s of subs) lines.push(s.closed ? [...s.pts, s.pts[0]] : s.pts);
      }
    }
    for (const child of Array.from(el.children)) walk(child, style, t);
  };
  walk(root, { fill: "black", stroke: "none", fillRule: "nonzero", display: "inline", visibility: "visible" }, "");

  // Merge all filled shapes, then convert to mm, y up, centred.
  const fill = unionLoops(fillLoops.flatMap((r) => [r.outer, ...r.holes]));
  const all = [...fill.map((r) => r.outer), ...lines];
  if (all.length === 0) {
    warnings.add("empty");
    return { fill: "", lines: "", size: [0, 0], warnings: [...warnings] };
  }
  const b = loopBounds(all.flat());
  const cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2;
  const toMm = ([x, y]: Vec2): Vec2 => [(x - cx) * mmPerUnit, -(y - cy) * mmPerUnit];
  const fillMm = fill.map((r) => ({ outer: r.outer.map(toMm), holes: r.holes.map((h) => h.map(toMm)) }));
  return {
    fill: encodeRegions(fillMm),
    lines: encodePath(lines.map((l) => l.map(toMm)), false),
    size: [(b.x1 - b.x0) * mmPerUnit, (b.y1 - b.y0) * mmPerUnit],
    warnings: [...warnings],
  };
}
