import { useEffect, useMemo } from "react";
import * as THREE from "three";
import {
  type Panel, type Part, type Rect, type Vec2,
  localToWorld, loopBounds, outerSize, pointInLoop, pointInRegion, worldToLocal,
} from "@boxmaker/core";
import { useStore } from "./store";
import { useT } from "./i18n";

/** Tag height as a share of the box's longest side. */
const SIZE = 0.03;
/** On a small box it would get too small to read: at least this high, in mm, where the board has room. */
const SMALL_BOX = 11;
/** Smaller than this, in mm, nobody could read it: the board goes without. */
const MIN_HEIGHT = 2.5;
const OPACITY = 0.7;
/** How far the tag floats off the board, in mm. */
const LIFT = 0.15;

type Label = { texture: THREE.CanvasTexture; aspect: number };
const labels = new Map<string, Label>();

/** The tag as a picture, shared by every board of that thickness. */
function labelFor(text: string): Label {
  const known = labels.get(text);
  if (known) return known;
  const H = 128, line = 7;
  const font = `600 68px system-ui, -apple-system, "Segoe UI", sans-serif`;
  const canvas = document.createElement("canvas");
  const c = canvas.getContext("2d")!;
  c.font = font;
  canvas.width = Math.ceil(c.measureText(text).width) + 88;
  canvas.height = H;
  // Resizing a canvas resets it, the font included.
  c.font = font;
  c.textAlign = "center";
  c.textBaseline = "middle";
  c.beginPath();
  c.roundRect(line / 2 + 1, line / 2 + 1, canvas.width - line - 2, H - line - 2, 26);
  c.fillStyle = "#ffffff";
  c.fill();
  c.lineWidth = line;
  c.strokeStyle = "#e5484d";
  c.stroke();
  c.fillStyle = "#1f2328";
  c.fillText(text, canvas.width / 2, H / 2 + 3);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  const label = { texture, aspect: canvas.width / H };
  labels.set(text, label);
  return label;
}

/** Whether another board lies against this point of the assembled box. */
function isCovered(others: Part[], w: [number, number, number]): boolean {
  return others.some(({ panel: q, regions }) => {
    if (q.bend?.length) return false;
    const [u, v, n] = worldToLocal(q, w);
    return n > q.offset && n < q.offset + q.thickness && regions.some((r) => pointInRegion([u, v], r));
  });
}

/** The tag's four sides in the board's own plane, and which way it reads there. */
interface Spot { rect: Rect; right: Vec2; up: Vec2; plane: number }

/**
 * Where the tag goes on one face of a board: as near as it can get to the top
 * right corner, as seen looking at that face, on solid wood no other board
 * covers. On a wall bent round the box, near the top at the front.
 */
function findSpot(part: Part, others: Part[], face: 1 | -1, aspect: number, wanted: number): Spot | null {
  const p: Panel = part.panel;
  if (!part.regions.length) return null;
  const surface = face > 0 ? p.offset + p.thickness : p.offset;
  const boxes = part.regions.map((r) => loopBounds(r.outer));
  const b: Rect = {
    x0: Math.min(...boxes.map((q) => q.x0)), x1: Math.max(...boxes.map((q) => q.x1)),
    y0: Math.min(...boxes.map((q) => q.y0)), y1: Math.max(...boxes.map((q) => q.y1)),
  };
  const cu = (b.x0 + b.x1) / 2, cv = (b.y0 + b.y1) / 2;

  // Which way is up and right in the board's own plane, measured in the world.
  const at = (u: number, v: number, n = surface) => new THREE.Vector3(...localToWorld(p, u, v, n));
  const o = at(cu, cv);
  const du = at(cu + 0.01, cv).sub(o).normalize();
  const dv = at(cu, cv + 0.01).sub(o).normalize();
  const out = at(cu, cv, surface + face * 0.01).sub(o).normalize();
  // A lying board reads from the front.
  const upward = Math.abs(out.z) > 0.7 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(0, 0, 1);
  const alongV = Math.abs(dv.dot(upward)) >= Math.abs(du.dot(upward));
  const up: Vec2 = alongV ? [0, Math.sign(dv.dot(upward)) || 1] : [Math.sign(du.dot(upward)) || 1, 0];
  const upWorld = du.clone().multiplyScalar(up[0]).addScaledVector(dv, up[1]);
  const rightWorld = upWorld.cross(out);
  const right: Vec2 = alongV ? [Math.sign(rightWorld.dot(du)) || 1, 0] : [0, Math.sign(rightWorld.dot(dv)) || 1];

  const lenU = b.x1 - b.x0, lenV = b.y1 - b.y0;
  const across = alongV ? lenU : lenV, tall = alongV ? lenV : lenU;
  const full = Math.min(wanted, tall * 0.5, (across * 0.7) / aspect);
  const holes = part.regions.flatMap((r) => r.holes.map((loop) => ({ loop, box: loopBounds(loop) })));

  let front = 0;
  if (p.bend?.length) {
    let best = Infinity;
    for (let i = 0; i <= 60; i++) {
      const x = (i / 60) * across;
      const q = alongV ? at(b.x0 + x, cv) : at(cu, b.y0 + x);
      if (q.y * face * (p.outside ?? 1) < best) { best = q.y * face * (p.outside ?? 1); front = x; }
    }
  }

  let fallback: Spot | null = null;
  for (const scale of [1, 0.75, 0.55, 0.4]) {
    const h = full * scale, w = h * aspect;
    if (h < MIN_HEIGHT) break;
    const gap = h * 0.5;
    const roomX = across - w - 2 * gap, roomY = tall - h;
    if (roomX < 0) continue;
    const nx = Math.min(24, Math.max(1, Math.ceil(roomX / (h * 0.6))));
    const ny = Math.min(12, Math.max(1, Math.ceil(roomY / (h * 0.4))));
    const tries: { x: number; y: number; far: number }[] = [];
    for (let i = 0; i <= nx; i++)
      for (let j = 0; j <= ny; j++) {
        // From the right end, and from the top.
        const x = gap + (roomX * i) / nx, y = (roomY * j) / ny;
        const positive = (alongV ? right[0] : right[1]) > 0;
        const middle = positive ? across - x - w / 2 : x + w / 2;
        tries.push({ x, y, far: (p.bend?.length ? Math.abs(middle - front) : x) + y });
      }
    tries.sort((a, c) => a.far - c.far);

    for (const { x, y } of tries) {
      // A little air all round, to stay clear of edges and holes.
      const air = h * 0.2;
      const span = (positive: boolean, lo: number, hi: number, from: number, size: number): [number, number] =>
        positive ? [hi - from - size, hi - from] : [lo + from, lo + from + size];
      const [u0, u1] = alongV ? span(right[0] > 0, b.x0, b.x1, x, w) : span(up[0] > 0, b.x0, b.x1, y, h);
      const [v0, v1] = alongV ? span(up[1] > 0, b.y0, b.y1, y, h) : span(right[1] > 0, b.y0, b.y1, x, w);
      const samples: Vec2[] = [];
      for (let i = 0; i <= 4; i++)
        for (let j = 0; j <= 2; j++)
          samples.push([u0 - air + ((u1 - u0 + 2 * air) * i) / 4, v0 - air + ((v1 - v0 + 2 * air) * j) / 2]);
      const solid = part.regions.some((r) => samples.every((s) => pointInLoop(s, r.outer)));
      if (!solid) continue;
      const cut = holes.some(({ loop, box }) =>
        box.x0 < u1 + air && box.x1 > u0 - air && box.y0 < v1 + air && box.y1 > v0 - air &&
        // Inside its rectangle is not yet inside the hole: a ring's is round.
        (samples.some((s) => pointInLoop(s, loop)) ||
          loop.some(([lu, lv]) => lu > u0 - air && lu < u1 + air && lv > v0 - air && lv < v1 + air)));
      if (cut) continue;
      const spot: Spot = { rect: { x0: u0, x1: u1, y0: v0, y1: v1 }, right, up, plane: surface + face * LIFT };
      if (!samples.some(([u, v]) => isCovered(others, localToWorld(p, u, v, surface + face * 0.5)))) return spot;
      // Covered now, but maybe not once the lid is off or the box exploded.
      fallback ??= spot;
    }
  }
  return fallback;
}

/** A flat tag, or one that follows the bend of the wall it lies on. */
function tagGeometry(p: Panel, s: Spot): THREE.BufferGeometry {
  const { x0, x1, y0, y1 } = s.rect;
  const g = new THREE.PlaneGeometry(1, 1, p.bend?.length ? 24 : 1, 1);
  const pos = g.getAttribute("position") as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const a = pos.getX(i), b = pos.getY(i);
    const u = (x0 + x1) / 2 + (a * s.right[0] + b * s.up[0]) * (x1 - x0);
    const v = (y0 + y1) / 2 + (a * s.right[1] + b * s.up[1]) * (y1 - y0);
    pos.setXYZ(i, ...localToWorld(p, u, v, s.plane));
  }
  return g;
}

/** The board's thickness, on a tag lying on each of its two faces. */
export function BoardTag({ part, parts }: { part: Part; parts: Part[] }) {
  const { lenU } = useT();
  const params = useStore((s) => s.geometry);
  const { texture, aspect } = labelFor(lenU(part.panel.thickness));
  const tags = useMemo(() => {
    const { width, depth, height } = outerSize(params);
    const wanted = Math.max(SMALL_BOX, Math.max(width, depth, height) * SIZE);
    const others = parts.filter((q) => q !== part);
    return ([1, -1] as const).flatMap((face) => {
      const spot = findSpot(part, others, face, aspect, wanted);
      return spot ? [tagGeometry(part.panel, spot)] : [];
    });
  }, [part, parts, params, aspect]);
  useEffect(() => () => { for (const g of tags) g.dispose(); }, [tags]);

  return (
    <>
      {tags.map((g, i) => (
        <mesh key={i} geometry={g} raycast={() => null}>
          <meshBasicMaterial map={texture} transparent opacity={OPACITY} depthWrite={false} toneMapped={false}
            polygonOffset polygonOffsetFactor={-2} polygonOffsetUnits={-4} />
        </mesh>
      ))}
    </>
  );
}
