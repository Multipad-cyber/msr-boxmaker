import type { ReactNode } from "react";
import { type LidStyle, type SlideStyle, type Vec2, convexHull } from "@boxmaker/core";
import { type BoxKind, kindOutline } from "./boxKinds";

const EDGE = "#6b4f2c";
const TOP = "#ecd3a6";
const RIM = "#b38145";
const CAVITY = "#8a6234";

/** Screen point of an outline point at height z (px); y is squashed for a view from above. */
const S = 26;
/** Turned a little clockwise, so a side wall shows next to the front one. */
const YAW = -0.38, COS = Math.cos(YAW), SIN = Math.sin(YAW);
const project = ([x, y]: Vec2, z: number): Vec2 => {
  const rx = x * COS - y * SIN, ry = x * SIN + y * COS;
  return [rx * S, -ry * S * 0.5 - z];
};

const path = (pts: Vec2[]) => "M" + pts.map((p) => `${p[0].toFixed(2)} ${p[1].toFixed(2)}`).join(" L") + " Z";

/** Walls facing the viewer get a shade by how much they face the light (from the left). */
function sideShade(nx: number): string {
  const l = 72 - 14 * (nx + 1) / 2;
  return `hsl(36, 52%, ${l.toFixed(0)}%)`;
}

/** A prism over the outline from z0 up to z1: the visible walls, then the top face. */
function Prism({ outline, z0, z1, top }: { outline: Vec2[]; z0: number; z1: number; top: string | null }) {
  const walls: ReactNode[] = [];
  outline.forEach((a, i) => {
    const b = outline[(i + 1) % outline.length];
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const len = Math.hypot(dx, dy) || 1;
    const ox = dy / len, oy = -dx / len;
    const nx = ox * COS - oy * SIN, ny = ox * SIN + oy * COS;
    if (ny >= -1e-6) return; // faces away
    walls.push(
      <path key={i} d={path([project(a, z1), project(b, z1), project(b, z0), project(a, z0)])} fill={sideShade(nx)} stroke={sideShade(nx)} strokeWidth={0.6} />,
    );
  });
  const ring = outline.map((p) => project(p, z1));
  const silhouette = convexHull([...ring, ...outline.map((p) => project(p, z0))]);
  return (
    <>
      {walls}
      {top && <path d={path(ring)} fill={top} />}
      <path d={path(ring)} fill="none" stroke={EDGE} strokeWidth={0.9} strokeLinejoin="round" />
      <path d={path(silhouette)} fill="none" stroke={EDGE} strokeWidth={1.1} strokeLinejoin="round" />
    </>
  );
}

/**
 * A little 3D picture of a box: its kind gives the outline, its lid style how
 * the top looks. The viewBox is fitted to whatever got drawn.
 */
export function BoxGlyph({
  kind, sides, lid = "none", size = 60, slideStyle = "groove",
}: {
  kind: BoxKind; sides?: number; lid?: LidStyle; size?: number; slideStyle?: SlideStyle;
}) {
  const outline = kindOutline(kind, sides);
  const h = 18;
  const inset = outline.map(([x, y]) => [x * 0.8, y * 0.8] as Vec2);
  const lidOutline = outline.map(([x, y]) => [x * 1.06, y * 1.06] as Vec2);
  const lift = 9, lidH = 6;
  // A sliding lid is a plate, drawn on its way out so the picture says what it
  // does. It lies between the walls, in a groove or between rails alike.
  // A hinged lid is shown standing open behind the box, which is the one
  // picture that says "turns on a hinge" without a hinge to draw.
  const back = Math.max(...outline.map(([, y]) => y));
  const standing = lid === "chest"
    ? outline.map(([x, y]) => [x, back + 0.06 + (y - back) * 0.04] as Vec2)
    : null;
  const plate = lid === "slide"
    ? outline.map(([x, y]) => [x * 0.9, y * 0.9 - 0.34] as Vec2)
    : null;
  const all = [
    ...outline.map((p) => project(p, 0)),
    ...outline.map((p) => project(p, h)),
    ...(lid === "liftoff" ? lidOutline.map((p) => project(p, h + lift + lidH)) : []),
    ...(plate ? plate.map((p) => project(p, h + 1.5)) : []),
    ...(standing ? [...standing.map((p) => project(p, h)), ...standing.map((p) => project(p, h + 13))] : []),
  ];
  const xs = all.map((p) => p[0]), ys = all.map((p) => p[1]);
  const pad = 2;
  const x0 = Math.min(...xs) - pad, y0 = Math.min(...ys) - pad;
  const w = Math.max(...xs) - x0 + pad, hgt = Math.max(...ys) - y0 + pad;
  return (
    <svg viewBox={`${x0} ${y0} ${w} ${hgt}`} width={size} height={(size * hgt) / w} aria-hidden>
      <Prism outline={outline} z0={0} z1={h} top={lid === "none" || lid === "slide" ? RIM : TOP} />
      {(lid === "none" || lid === "slide") && <path d={path(inset.map((p) => project(p, h)))} fill={CAVITY} />}
      {plate && <Prism outline={plate} z0={h - 2} z1={h + 1.5} top={TOP} />}
      {lid === "liftoff" && <Prism outline={lidOutline} z0={h + lift} z1={h + lift + lidH} top={TOP} />}
      {standing && <Prism outline={standing} z0={h} z1={h + 13} top={TOP} />}
    </svg>
  );
}
