import { Suspense, createContext, lazy, useContext, useEffect, useMemo, useRef, useState, type DragEvent, type ReactNode, type RefObject } from "react";
import { Canvas, useFrame, useThree, type RootState, type ThreeEvent } from "@react-three/fiber";
import { Grid, Html, OrbitControls } from "@react-three/drei";
import * as THREE from "three";
import {
  type BoxParams, type Divider, type Opening, type OpeningShape, type Part, type Panel, type Region, type Vec2,
  MIN_OPENING_SIZE, baseOutline, boxDesign, boxDividers, floorZ, dividerGaps, dividerLine, dividerMiddle, dividerTopZ, faceToUv, faceToWorld,
  chestLeaves, chestPivot, isChestLid, leafOf, isSlidingLid, placeDivider, slideMaxTravel,
  localToWorld, openingOutline, openingSize, oppositeWall, outerPlane, outerSize, panelAxes, panelFrame,
  isRoundBox, isWallId, placeablePanel, regionArea, subdivideLoop, subtractFromRegions, withFaces, worldToFace,
  artworkLoops, openingRatio, openingSafeRect,
  type Piece, addPiece, innerRange, newDividerThickness, isPieceKey, pieceAt, pieceGaps, pieceOf,
} from "@boxmaker/core";
import { type Dim, materialColor, useStore } from "./store";
import { useSolved } from "./hooks";
import { readArtwork } from "./artworkFile";
import { MM_PER_INCH, useT } from "./i18n";
import { BoardTag } from "./BoardTag";
import { FingerWarning } from "./FingerWarning";
import { LazyEngraveOverlay } from "./engraveLazy";
import { loadEngrave } from "./engraveLoader";

// The banana model is a megabyte: it loads only once someone asks for it.
const LazyBanana = lazy(() => import("./Banana"));

export const MATERIAL_MIME = "application/x-boxmaker-thickness";
/** Divider chips; the axis is in the type because drag-over can't read data. */
export const DIVIDER_MIME = { x: "application/x-boxmaker-divider-x", y: "application/x-boxmaker-divider-y" } as const;
/** Shape chips from the sidebar; the payload is the shape id. */
export const OPENING_MIME = "application/x-boxmaker-opening";

/**
 * Fixed DOM container for drei <Html> labels. Without it drei picks its parent
 * from the event system, which changes after connect and leaves labels empty.
 */
const OverlayContext = createContext<RefObject<HTMLDivElement | null> | null>(null);
export const useOverlay = () => (useContext(OverlayContext) ?? undefined) as RefObject<HTMLElement> | undefined;

type Controls = { enabled: boolean } | null;

/** The scene group holding the boards, looked up to see what they hide. */
const BOARDS = "boards";
/** Frames between two looks at whether a size chip is behind a board. */
const BEHIND_EVERY = 4;
/** Where a size chip floats, in mm along its arrow. */
const CHIP_AT = 28;

/**
 * Cuts every triangle into slices no wider than `step` along u (the shape's x),
 * at grid lines shared by all triangles. A face that gets bent is otherwise
 * filled with long triangles reaching across the whole strip, and each of them
 * stays flat when the strip rolls up: they cut across the curve and the wall
 * looks twisted. Two triangles sharing an edge split it at the same points, so
 * the bent surface has no cracks.
 */
function sliceAlongU(g: THREE.BufferGeometry, step: number): THREE.BufferGeometry {
  const src = g.index ? g.toNonIndexed() : g;
  const pos = src.getAttribute("position");
  type P = [number, number, number];
  const out: number[] = [];
  const push = (...pts: P[]) => { for (const q of pts) out.push(q[0], q[1], q[2]); };
  /** Where edge a-b crosses u = x; endpoints taken in a fixed order so both sides agree. */
  const cross = (a: P, b: P, x: number): P => {
    const [p, q] = a[0] < b[0] || (a[0] === b[0] && (a[1] < b[1] || (a[1] === b[1] && a[2] <= b[2]))) ? [a, b] : [b, a];
    const t = (x - p[0]) / (q[0] - p[0]);
    return [x, p[1] + t * (q[1] - p[1]), p[2] + t * (q[2] - p[2])];
  };
  /** Keeps the part of a convex polygon on one side of u = x. */
  const clip = (poly: P[], x: number, keepAbove: boolean): P[] => {
    const res: P[] = [];
    const inside = (q: P) => (keepAbove ? q[0] >= x : q[0] <= x);
    poly.forEach((a, i) => {
      const b = poly[(i + 1) % poly.length];
      if (inside(a)) res.push(a);
      if (inside(a) !== inside(b)) res.push(cross(a, b, x));
    });
    return res;
  };
  for (let i = 0; i < pos.count; i += 3) {
    const tri: P[] = [0, 1, 2].map((k) => [pos.getX(i + k), pos.getY(i + k), pos.getZ(i + k)] as P);
    const us = tri.map((q) => q[0]);
    const lo = Math.min(...us), hi = Math.max(...us);
    const k0 = Math.floor(lo / step), k1 = Math.ceil(hi / step);
    if (k1 - k0 <= 1) { push(...tri); continue; }
    for (let k = k0; k < k1; k++) {
      const poly = clip(clip(tri, k * step, true), (k + 1) * step, false);
      for (let j = 1; j + 1 < poly.length; j++) push(poly[0], poly[j], poly[j + 1]);
    }
  }
  const res = new THREE.BufferGeometry();
  res.setAttribute("position", new THREE.Float32BufferAttribute(out, 3));
  return res;
}

/**
 * Extrudes outlines drawn in a panel's own plane and places them at `plane`
 * along its normal. Used for the panels themselves and for opening ghosts.
 */
function extrudePlane(panel: Panel, regions: Region[], depth: number, plane: number): THREE.BufferGeometry {
  // A panel that gets bent needs points to bend between: a strip's outline is
  // four corners, and four corners roll up into two flat faces.
  const every = panel.bend?.length ? 3 : 0;
  const shapes = regions.map((r) => {
    const s = new THREE.Shape(subdivideLoop(r.outer, every).map(([x, y]) => new THREE.Vector2(x, y)));
    for (const h of r.holes) s.holes.push(new THREE.Path(subdivideLoop(h, every).map(([x, y]) => new THREE.Vector2(x, y))));
    return s;
  });
  const extruded = new THREE.ExtrudeGeometry(shapes, { depth, bevelEnabled: false });
  const g = every ? sliceAlongU(extruded, every) : extruded;
  const [u, v] = panelAxes(panel.normal);
  const pos = g.getAttribute("position") as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const [x, y, z] = localToWorld(panel, pos.getX(i), pos.getY(i), plane + pos.getZ(i));
    pos.setXYZ(i, x, y, z);
  }
  // Mapping (u, v, n) onto (x, y, z) may mirror; fix triangle winding if so.
  const basis = new THREE.Matrix3();
  const cols = [u, v, panel.normal].map((a) => new THREE.Vector3().setComponent(a, 1));
  basis.set(cols[0].x, cols[1].x, cols[2].x, cols[0].y, cols[1].y, cols[2].y, cols[0].z, cols[1].z, cols[2].z);
  if (basis.determinant() < 0) {
    for (const name of Object.keys(g.attributes)) {
      const a = g.getAttribute(name) as THREE.BufferAttribute;
      const arr = a.array as Float32Array;
      const n = a.itemSize;
      for (let t = 0; t < a.count; t += 3)
        for (let c = 0; c < n; c++) {
          const tmp = arr[(t + 1) * n + c];
          arr[(t + 1) * n + c] = arr[(t + 2) * n + c];
          arr[(t + 2) * n + c] = tmp;
        }
    }
  }
  g.computeVertexNormals();
  return g;
}

/** Extrudes a part's outline and places it at its 3D position. */
function buildPanelGeometry(part: Part): THREE.BufferGeometry {
  return extrudePlane(part.panel, part.regions, part.panel.thickness, part.panel.offset);
}

/**
 * What a part has that the finished box doesn't: the tips of long fingers. That
 * is what gets sanded off after gluing, so it is shown in sanding orange.
 */
function buildSandGeometry(part: Part): THREE.BufferGeometry | null {
  // Rounding leaves hairlines along slanted edges; extruded they would show as
  // orange patches. A tip worth sanding is square millimetres, not millionths.
  const beyond = subtractFromRegions(part.regions, [baseOutline(part.panel)]).filter((r) => regionArea(r) > 0.01);
  return beyond.length === 0 ? null : extrudePlane(part.panel, beyond, part.panel.thickness, part.panel.offset);
}

/**
 * Lines on a part, drawn where the laser runs them: on the wall's outside - the
 * cuts that make a strip bendable, and what a pattern engraves. They follow the
 * wall as it rolls up, since every point goes through the same mapping.
 */
function buildLinesGeometry(part: Part, lines: Vec2[][] | undefined): THREE.BufferGeometry | null {
  if (!lines?.length) return null;
  const p = part.panel;
  const n = (p.outside ?? 1) > 0 ? p.offset + p.thickness + 0.03 : p.offset - 0.03;
  const pts: number[] = [];
  for (const l of lines)
    for (let i = 0; i + 1 < l.length; i++)
      for (const q of [l[i], l[i + 1]]) {
        const [x, y, z] = localToWorld(p, q[0], q[1], n);
        pts.push(x, y, z);
      }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pts, 3));
  return g;
}

/**
 * Outline edges straight from the 2D shape: both faces plus the vertical
 * edges at every corner. (EdgesGeometry draws spurious lines at T-junctions
 * of the face triangulation.)
 */
function buildPanelEdges(part: Part): THREE.BufferGeometry {
  const p = part.panel;
  const pts: number[] = [];
  const push = (x: number, y: number, z: number) => {
    const [wx, wy, wz] = localToWorld(p, x, y, p.offset + z);
    pts.push(wx, wy, wz);
  };
  // On a bent panel a straight edge has to follow the curve: draw it in short pieces.
  const step = p.bend?.length ? 3 : Infinity;
  for (const r of part.regions)
    for (const loop of [r.outer, ...r.holes])
      for (let i = 0; i < loop.length; i++) {
        const [x0, y0] = loop[i];
        const [x1, y1] = loop[(i + 1) % loop.length];
        const n = Math.max(1, Math.ceil(Math.abs(x1 - x0) / step));
        for (let k = 0; k < n; k++) {
          const a = k / n, b = (k + 1) / n;
          for (const z of [0, p.thickness]) {
            push(x0 + a * (x1 - x0), y0 + a * (y1 - y0), z);
            push(x0 + b * (x1 - x0), y0 + b * (y1 - y0), z);
          }
        }
        push(x0, y0, 0); push(x0, y0, p.thickness);
      }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pts, 3));
  return g;
}

/** Parameter along line (p + s*a) of the point closest to the ray. */
function closestOnLine(ray: THREE.Ray, p: THREE.Vector3, a: THREE.Vector3): number {
  const w0 = p.clone().sub(ray.origin);
  const b = a.dot(ray.direction);
  const d = a.dot(w0);
  const e = ray.direction.dot(w0);
  const denom = 1 - b * b;
  if (Math.abs(denom) < 1e-6) return 0;
  return (b * e - d) / denom;
}

/** How far a hinged lid turns when it is all the way open, in radians. */
/** How far a hinged lid stands open, fully opened. */
export const LID_OPEN_ANGLE_DEG = 105;

/**
 * How far the lid is drawn open right now. The store holds where it is going
 * (the slider); this eases after it once a frame, so every part of the lid
 * turns together about the same pivot instead of each finding its own way.
 */
export const lidMotion = { shown: 0 };

/** Eases `lidMotion` towards the slider. One per scene. */
function LidAnimator() {
  useFrame((_, dt) => {
    const target = useStore.getState().lidOpen;
    const d = target - lidMotion.shown;
    lidMotion.shown = Math.abs(d) < 1e-4 ? target : lidMotion.shown + d * Math.min(1, dt * 7);
  });
  return null;
}

/** The hinge's axis, drawn while a hinged lid stands open: what it turns about. */
function PivotAxis() {
  const params = useStore((s) => s.geometry);
  const ref = useRef<THREE.Group>(null);
  useFrame(() => { if (ref.current) ref.current.visible = lidMotion.shown > 0.02; });
  if (!isChestLid(params)) return null;
  const { width: W, depth: D } = outerSize(params);
  // One axis per leaf. A cylinder stands along y; a hinge along x lies down.
  return (
    <group ref={ref}>
      {chestLeaves(params).map((leaf) => {
        const h = chestPivot(params, leaf);
        const along = h.axis === "x";
        return (
          <mesh key={leaf} position={along ? [W / 2, h.at[1], h.at[2]] : [h.at[0], D / 2, h.at[2]]}
            rotation={along ? [0, 0, Math.PI / 2] : [0, 0, 0]} raycast={() => null}>
            <cylinderGeometry args={[0.9, 0.9, (along ? W : D) + 24, 16]} />
            <meshBasicMaterial color="#2563eb" transparent opacity={0.8} depthTest={false} />
          </mesh>
        );
      })}
    </group>
  );
}

/**
 * A hinged lid does not move: it turns, about its own hinge. The geometry holds
 * world coordinates, so a mesh that turns has to shift by the pivot minus the
 * pivot turned - which is the same thing as saying the pivot stays where it is.
 */
export function lidTurn(part: Part, params: BoxParams, open: number) {
  const quaternion = new THREE.Quaternion();
  if (part.panel.group !== "lid" || !isChestLid(params) || open <= 0) {
    return { quaternion, offset: new THREE.Vector3() };
  }
  // A lid in two leaves: each turns about its own hinge.
  const h = chestPivot(params, leafOf(part.panel.id));
  const axis = h.axis === "x" ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
  quaternion.setFromAxisAngle(axis, h.sense * LID_OPEN_ANGLE_DEG * (Math.PI / 180) * open);
  const pivot = new THREE.Vector3(...h.at);
  const turned = pivot.clone().applyQuaternion(quaternion);
  return { quaternion, offset: pivot.sub(turned) };
}

/** Where a panel is drawn: exploded outwards, the lid lifted, dividers pulled up. */
export function displayOffset(part: Part, params: BoxParams, explode: number, open: number): THREE.Vector3 {
  const { width: W, depth: D, height: H } = outerSize(params);
  const spread = explode * 0.45 * Math.max(W, D, H);
  const p = part.panel;
  const off = new THREE.Vector3();
  if (p.group === "divider") return off.set(0, 0, spread * 1.2);
  // A sliding lid comes out of the box over its low front wall rather than
  // lifting off, and pulling the explode slider pulls it out too.
  if (p.id === "lid-slide" && isSlidingLid(params)) {
    // The open slider draws it out, and so does the explode slider; it never
    // comes so far out that it falls off.
    const pulled = Math.max(open, explode * 0.8);
    return off.set(0, -slideMaxTravel(params) * Math.min(0.95, pulled), 0);
  }
  // Outwards means away from the middle of the box, along the panel's own face normal.
  const en = new THREE.Vector3(...panelFrame(p.normal, p.yaw).en);
  const centre = new THREE.Vector3(p.offset + p.thickness / 2, 0, 0);
  const [u, v] = panelAxes(p.normal);
  centre.setComponent(u, (p.uRange[0] + p.uRange[1]) / 2);
  centre.setComponent(v, (p.vRange[0] + p.vRange[1]) / 2);
  const side = centre.sub(new THREE.Vector3(W / 2, D / 2, H / 2)).dot(en) < 0 ? -1 : 1;
  off.addScaledVector(en, side * spread);
  // A lift-off lid rises; a hinged one turns instead (lidTurn).
  if (p.group === "lid") off.z += spread * 0.6 + (isChestLid(params) ? 0 : open * (params.lidHeight + 40));
  return off;
}

function PanelMesh({ part, parts }: { part: Part; parts: Part[] }) {
  const id = part.panel.id;
  const isDivider = part.panel.group === "divider";
  const geom = useMemo(() => buildPanelGeometry(part), [part]);
  const edges = useMemo(() => buildPanelEdges(part), [part]);
  const sand = useMemo(() => buildSandGeometry(part), [part]);
  const bend = useMemo(() => buildLinesGeometry(part, part.panel.bendCuts), [part]);
  const engraved = useMemo(() => buildLinesGeometry(part, part.engraved), [part]);
  const bendColor = useStore((s) => s.layerColors.bendCuts);
  useEffect(() => () => { geom.dispose(); edges.dispose(); sand?.dispose(); bend?.dispose(); engraved?.dispose(); }, [geom, edges, sand, bend, engraved]);

  const params = useStore((s) => s.geometry);
  const explode = useStore((s) => s.explode);
  const selected = useStore((s) => s.selected === id);
  const hovered = useStore((s) => s.hovered === id);
  const dropTarget = useStore((s) => s.dropTarget === id);
  const controls = useThree((s) => s.controls) as unknown as Controls;
  const { select, hover, updateDivider } = useStore.getState();

  // Exploding eases towards its offset; the lid's own motion is already eased
  // (lidMotion), and its turn is added on top so the pivot stays put.
  const group = useRef<THREE.Group>(null);
  const base = useRef(new THREE.Vector3());
  useFrame(() => {
    if (!group.current) return;
    const open = lidMotion.shown;
    const turn = lidTurn(part, params, open);
    base.current.lerp(displayOffset(part, params, explode, open), 0.2);
    group.current.position.copy(base.current).add(turn.offset);
    group.current.quaternion.copy(turn.quaternion);
  });

  const drag = useRef<{ origin: THREE.Vector3; axis: THREE.Vector3; s0: number; pos0: number; piece: string | null; moved: boolean } | null>(null);
  /** The piece of a rectangle's divider under the pointer; null on a polygon's. */
  const pieceUnder = (e: { point: THREE.Vector3 }): Piece | null => {
    const p = useStore.getState().params;
    const d = p.dividers.find((x) => x.id === id);
    if (!d || d.pair != null || p.shape !== "rectangle" || !group.current) return null;
    const m = group.current.worldToLocal(e.point.clone());
    const along = d.axis === "x" ? m.y - innerRange(p, "y")[0] : m.x - innerRange(p, "x")[0];
    return pieceAt(p, id, along);
  };
  const onDown = (e: ThreeEvent<PointerEvent>) => {
    if (!isDivider || e.button !== 0) return;
    e.stopPropagation();
    const d = useStore.getState().params.dividers.find((x) => x.id === id);
    if (!d) return;
    // A rectangle's divider is picked a piece at a time: the stretch between
    // two places another meets it.
    const piece = pieceUnder(e);
    select(piece?.key ?? id);
    (e.target as unknown as Element).setPointerCapture(e.pointerId);
    // Along the divider's face normal: on a polygon that is turned with it.
    const axis = new THREE.Vector3(...panelFrame(part.panel.normal, part.panel.yaw).en);
    drag.current = {
      origin: e.point.clone(), axis, s0: closestOnLine(e.ray, e.point, axis),
      pos0: piece?.position ?? d.position, piece: piece?.key ?? null, moved: false,
    };
    if (controls) controls.enabled = false;
  };
  const onMove = (e: ThreeEvent<PointerEvent>) => {
    const d = drag.current;
    if (!d) {
      // Hovering shows which piece a click would pick.
      const piece = isDivider ? pieceUnder(e) : null;
      const key = piece?.key ?? id;
      if (useStore.getState().hovered !== key) hover(key);
      return;
    }
    const step = e.shiftKey ? 10 : 1;
    const pos = Math.round((d.pos0 + closestOnLine(e.ray, d.origin, d.axis) - d.s0) / step) * step;
    if (!d.piece) {
      updateDivider(id, { position: pos });
      return;
    }
    const st = useStore.getState();
    if (Math.abs(pos - d.pos0) >= 1) d.moved = true;
    if (!d.moved) return;
    st.movePiece(d.piece, pos);
    d.piece = useStore.getState().selected;
  };
  const onUp = (e: ThreeEvent<PointerEvent>) => {
    if (!drag.current) return;
    (e.target as unknown as Element).releasePointerCapture(e.pointerId);
    drag.current = null;
    if (controls) controls.enabled = true;
  };

  const emissive = dropTarget ? "#22c55e" : selected ? "#3b82f6" : hovered ? "#ffffff" : "#000000";
  const intensity = dropTarget ? 0.55 : selected ? 0.4 : hovered ? 0.15 : 0;

  return (
    <group ref={group} userData={{ panelId: id }}>
      <mesh
        geometry={geom}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onClick={(e) => { e.stopPropagation(); if (e.delta <= 4) select(pieceUnder(e)?.key ?? id); /* a drag is not a click */ }}
        onPointerOver={(e) => { e.stopPropagation(); hover(pieceUnder(e)?.key ?? id); document.body.style.cursor = isDivider ? "grab" : "pointer"; }}
        onPointerOut={() => { hover(null); document.body.style.cursor = ""; }}
      >
        <meshStandardMaterial
          color={materialColor(part.panel.thickness)}
          emissive={emissive}
          emissiveIntensity={intensity}
          roughness={0.85}
        />
      </mesh>
      <lineSegments geometry={edges} raycast={() => null}>
        <lineBasicMaterial color={selected ? "#1d4ed8" : "#5b4326"} transparent opacity={selected ? 1 : 0.55} />
      </lineSegments>
      {bend && (
        <lineSegments geometry={bend} raycast={() => null}>
          <lineBasicMaterial color={bendColor} />
        </lineSegments>
      )}
      {engraved && (
        <lineSegments geometry={engraved} raycast={() => null}>
          <lineBasicMaterial color="#3a2414" />
        </lineSegments>
      )}
      {sand && (
        <mesh geometry={sand} raycast={() => null}>
          {/* Lies exactly on the board's own faces: pulled towards the camera
              in depth so it wins every pixel instead of flickering with them. */}
          <meshBasicMaterial
            color="#f36926"
            transparent
            opacity={0.8}
            depthWrite={false}
            polygonOffset
            polygonOffsetFactor={-2}
            polygonOffsetUnits={-4}
          />
        </mesh>
      )}
      <BoardTag part={part} parts={parts} />
    </group>
  );
}

/**
 * The size chip beside a resize handle: the number is a field. Click it (or
 * press Enter on it) to type an exact size; the arrows nudge while typing.
 */
function DimLabel({ value, label, title, onSet, color, highlight, hidden: off, behind }: {
  value: number;
  /** Chip text built from the formatted number, so the field lands where the value is. */
  label: (v: string) => string;
  title: string;
  onSet: (v: number) => void;
  color: string;
  highlight: boolean;
  hidden: boolean;
  /** Behind a board: out of sight, unless a size is being typed into it. */
  behind: boolean;
}) {
  const { len, units } = useT();
  // Typed and nudged in the units shown; handed on in mm.
  const f = units === "in" ? MM_PER_INCH : 1;
  const own = (mm: number) => String(Math.round((mm / f) * 1000) / 1000);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const hidden = off || (behind && !editing);

  // Split the translated label around the number, so the field sits where the
  // value is in every language ("W 200 mm", "W 200 mm innen").
  const shown = len(value);
  const text = label(shown);
  const at = text.indexOf(shown);
  const before = at < 0 ? "" : text.slice(0, at);
  const after = at < 0 ? text : text.slice(at + shown.length);

  const set = (v: number) => onSet(v);
  const commit = () => {
    const v = parseFloat(draft.replace(",", "."));
    if (Number.isFinite(v)) set(v * f);
    setEditing(false);
  };  /** Arrow keys apply at once, so the box follows while you nudge. */
  const nudge = (step: number) => {
    const v = parseFloat(draft.replace(",", "."));
    // An inch is nudged by sixteenths.
    const next = (Number.isFinite(v) ? v : value / f) + (units === "in" ? step / 16 : step);
    setDraft(String(Math.round(next * 1000) / 1000));
    set(next * f);
  };

  return (
    <div
      className={`dim-label ${highlight || editing ? "active" : ""}`}
      style={{ borderColor: color, display: hidden ? "none" : undefined }}
      title={title}
      tabIndex={hidden ? -1 : 0}
      onClick={() => { if (!editing) { setDraft(own(value)); setEditing(true); } }}
      onKeyDown={(e) => {
        if (!editing && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); setDraft(own(value)); setEditing(true); }
      }}
    >
      {editing ? (
        <>
          {before}
          <input
            className="dim-input"
            autoFocus
            value={draft}
            style={{ width: `${Math.max(3, draft.length) + 0.5}ch` }}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={commit}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === "Enter") commit();
              else if (e.key === "Escape") setEditing(false);
              else if (e.key === "ArrowUp") { e.preventDefault(); nudge(e.shiftKey ? 10 : 1); }
              else if (e.key === "ArrowDown") { e.preventDefault(); nudge(e.shiftKey ? -10 : -1); }
            }}
          />
          {after}
        </>
      ) : (
        text
      )}
    </div>
  );
}

interface HandleProps {
  dir: [number, number, number];
  position: [number, number, number];
  /** Size change per mm of drag: 2 for centred axes, so the face follows the cursor. */
  factor: number;
  color: string;
  /** Current value, shown and edited in the chip. */
  value: number;
  onSet: (v: number) => void;
  label: (v: string) => string;
  title: string;
  /** Hidden handles stay mounted (unmounting drei <Html> mid-render throws). */
  hidden?: boolean;
  /** The chip goes away while a board is in front of it. */
  occlude?: boolean;
}

function ResizeHandle({ dir, position, factor, color, value, onSet, label, title, hidden: off = false, occlude = false }: HandleProps) {
  const controls = useThree((s) => s.controls) as unknown as Controls;
  const camera = useThree((s) => s.camera);
  const overlay = useOverlay();
  const [hover, setHover] = useState(false);
  const [active, setActive] = useState(false);
  const drag = useRef<{ origin: THREE.Vector3; axis: THREE.Vector3; s0: number; v0: number } | null>(null);
  const [dx, dy, dz] = dir;
  // Seen end on (the height arrow in the top view) an arrow can't be dragged,
  // and it and its label would cover what lies behind it: the dividers.
  const [endOn, setEndOn] = useState(false);
  const view = useMemo(() => new THREE.Vector3(), []);
  const arrow = useMemo(() => new THREE.Vector3(dx, dy, dz), [dx, dy, dz]);
  useFrame(() => {
    if (drag.current) return;
    const along = Math.abs(camera.getWorldDirection(view).dot(arrow));
    const next = endOn ? along > 0.97 : along > 0.985;
    if (next !== endOn) setEndOn(next);
  });
  // The chip is HTML on top of the canvas, so the boards can't cover it by
  // themselves: look along the line from the eye to it.
  const scene = useThree((s) => s.scene);
  const [behind, setBehind] = useState(false);
  const frame = useRef(0);
  const sight = useMemo(() => new THREE.Raycaster(), []);
  useFrame(() => {
    if (!occlude || off || drag.current || frame.current++ % BEHIND_EVERY) return;
    const boards = scene.getObjectByName(BOARDS);
    if (!boards) return;
    const chip = new THREE.Vector3(...position).addScaledVector(arrow, CHIP_AT);
    const dist = chip.distanceTo(camera.position);
    sight.set(camera.position, chip.sub(camera.position).normalize());
    sight.far = dist;
    const next = sight.intersectObject(boards, true).length > 0;
    if (next !== behind) setBehind(next);
  });
  const hidden = off || endOn;
  const quat = useMemo(
    () => new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(dx, dy, dz)),
    [dx, dy, dz],
  );

  const onDown = (e: ThreeEvent<PointerEvent>) => {
    if (hidden) return;
    e.stopPropagation();
    (e.target as unknown as Element).setPointerCapture(e.pointerId);
    const origin = new THREE.Vector3(...position);
    const axis = new THREE.Vector3(...dir);
    drag.current = { origin, axis, s0: closestOnLine(e.ray, origin, axis), v0: value };
    if (controls) controls.enabled = false;
    setActive(true);
  };
  const onMove = (e: ThreeEvent<PointerEvent>) => {
    const d = drag.current;
    if (!d) return;
    const step = e.shiftKey ? 10 : 1;
    const v = Math.round((d.v0 + (closestOnLine(e.ray, d.origin, d.axis) - d.s0) * factor) / step) * step;
    onSet(v);
  };
  const onUp = (e: ThreeEvent<PointerEvent>) => {
    if (!drag.current) return;
    (e.target as unknown as Element).releasePointerCapture(e.pointerId);
    drag.current = null;
    if (controls) controls.enabled = true;
    setActive(false);
  };

  const highlight = hover || active;
  return (
    <group position={position} quaternion={quat} visible={!hidden}>
      <group
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerOver={(e) => { if (hidden) return; e.stopPropagation(); setHover(true); document.body.style.cursor = "grab"; }}
        onPointerOut={() => { setHover(false); document.body.style.cursor = ""; }}
        scale={highlight ? 1.25 : 1}
      >
        {/* invisible, larger hit area */}
        <mesh position={[0, 6, 0]} visible={false}>
          <cylinderGeometry args={[9, 9, 30]} />
        </mesh>
        <mesh position={[0, 4, 0]}>
          <cylinderGeometry args={[1.6, 1.6, 12, 12]} />
          <meshBasicMaterial color={color} />
        </mesh>
        <mesh position={[0, 13, 0]}>
          <coneGeometry args={[5, 10, 20]} />
          <meshBasicMaterial color={color} />
        </mesh>
        <mesh>
          <sphereGeometry args={[4, 20, 12]} />
          <meshBasicMaterial color={highlight ? "#ffffff" : color} />
        </mesh>
      </group>
      <Html position={[0, CHIP_AT, 0]} center portal={overlay} style={{ pointerEvents: "none" }}>
        <DimLabel value={value} label={label} title={title} onSet={onSet} color={color} highlight={highlight} hidden={hidden} behind={behind} />
      </Html>
    </group>
  );
}

/**
 * Where the selected divider (or divider piece) is, in model (x, y): its
 * middle, and the point just past its far end where its label goes. Null
 * when no divider is selected.
 */
function selectedDividerSpot(p: BoxParams, selected: string | null): { mid: Vec2; end: Vec2; gaps: [number, number] } | null {
  if (!selected) return null;
  const piece = isPieceKey(selected) ? pieceOf(p, selected) : null;
  if (piece) {
    const [ix] = innerRange(p, "x"), [iy] = innerRange(p, "y");
    const m = (piece.from + piece.to) / 2;
    const at = (along: number): Vec2 => (piece.axis === "x" ? [ix + piece.position, iy + along] : [ix + along, iy + piece.position]);
    return { mid: at(m), end: at(piece.to + 8), gaps: pieceGaps(p, piece) };
  }
  const d = boxDividers(p).find((x) => x.id === selected);
  if (!d) return null;
  const [mx, my] = dividerMiddle(p, d);
  const l = dividerLine(p, d);
  // At the far end of the panel, so the height arrow owns the middle.
  const reach = l.span / 2 + 8;
  return { mid: [mx, my], end: [mx + l.along[0] * reach, my + l.along[1] * reach], gaps: dividerGaps(p, d) };
}

/** Shows the free space on both sides of the selected divider. Always mounted. */
function DividerLabel() {
  const params = useStore((s) => s.geometry);
  const selected = useStore((s) => s.selected);
  const explode = useStore((s) => s.explode);
  const overlay = useOverlay();
  const { lenU } = useT();
  const spot = selectedDividerSpot(params, selected);
  const { width: W, depth: D } = outerSize(params);
  let pos: [number, number, number] = [0, 0, 0];
  let text = "";
  if (spot) {
    pos = [spot.end[0] - W / 2, spot.end[1] - D / 2, dividerTopZ(params) + 14];
    text = `${lenU(spot.gaps[0])} ⟷ ${lenU(spot.gaps[1])}`;
  }
  return (
    <Html position={pos} center portal={overlay} style={{ pointerEvents: "none", display: spot && explode < 0.02 ? undefined : "none" }}>
      <div className="dim-label divider-label">{text}</div>
    </Html>
  );
}

/** Translucent preview of where a dragged divider chip will land. */
function DividerGhost() {
  const preview = useStore((s) => s.dividerPreview);
  const params = useStore((s) => s.geometry);
  if (!preview) return null;
  const { width: W, depth: D, height: H } = outerSize(params);
  const d: Divider = { id: "", thickness: newDividerThickness(params), ...preview };
  const l = dividerLine(params, d);
  let [mx, my] = dividerMiddle(params, d);
  let length = l.span;
  if (preview.along) {
    // A rectangle's: across the compartment it was dropped in.
    const [s, e] = preview.along;
    const i0 = innerRange(params, d.axis === "x" ? "y" : "x")[0];
    length = e - s;
    if (d.axis === "x") my = i0 + (s + e) / 2;
    else mx = i0 + (s + e) / 2;
  }
  // A box as thick as the divider along its normal, as long as it runs.
  const size: [number, number, number] = [d.thickness, length, H];
  const pos: [number, number, number] = [mx - W / 2, my - D / 2, H / 2];
  return (
    <mesh position={pos} rotation={[0, 0, Math.atan2(l.normal[1], l.normal[0])]} raycast={() => null}>
      <boxGeometry args={size} />
      <meshBasicMaterial color="#22c55e" transparent opacity={0.45} depthWrite={false} />
    </mesh>
  );
}

/** The hovered and the selected divider piece, lit up: a piece is only part of its board. */
function PieceMarks() {
  const params = useStore((s) => s.geometry);
  const selected = useStore((s) => s.selected);
  const hovered = useStore((s) => s.hovered);
  const explode = useStore((s) => s.explode);
  if (explode >= 0.02) return null;
  const marks: [string, string, number][] = [];
  if (hovered && hovered !== selected && isPieceKey(hovered)) marks.push([hovered, "#ffffff", 0.35]);
  if (selected && isPieceKey(selected)) marks.push([selected, "#3b82f6", 0.5]);
  return (
    <>
      {marks.map(([key, color, opacity]) => {
        const piece = pieceOf(params, key);
        if (!piece) return null;
        const [ix] = innerRange(params, "x"), [iy] = innerRange(params, "y");
        const z0 = floorZ(params), z1 = dividerTopZ(params);
        const m = (piece.from + piece.to) / 2, len = piece.to - piece.from, t = piece.thickness + 0.6;
        const pos: [number, number, number] = piece.axis === "x" ? [ix + piece.position, iy + m, (z0 + z1) / 2] : [ix + m, iy + piece.position, (z0 + z1) / 2];
        const size: [number, number, number] = piece.axis === "x" ? [t, len, z1 - z0 + 0.6] : [len, t, z1 - z0 + 0.6];
        return (
          <mesh key={key} position={pos} raycast={() => null}>
            <boxGeometry args={size} />
            <meshBasicMaterial color={color} transparent opacity={opacity} depthWrite={false} />
          </mesh>
        );
      })}
    </>
  );
}

/**
 * Where the selected divider's height arrow stands: on its top edge, mid-panel,
 * so it reads as belonging to that divider and not to the box.
 */
function dividerHandlePosition(p: BoxParams, selected: string | null): [number, number, number] {
  const { width: W, depth: D } = outerSize(p);
  const z = dividerTopZ(p);
  const spot = selectedDividerSpot(p, selected);
  if (!spot) return [0, 0, z];
  return [spot.mid[0] - W / 2, spot.mid[1] - D / 2, z];
}

/** Face coordinates where a ray meets a panel's outside surface. */
function rayToFace(e: ThreeEvent<PointerEvent>, panel: Panel): Vec2 | null {
  // The event ray is in world space; the wall planes are in the model space of
  // the mark's parent group (box centring plus any lid lift).
  const parent = e.eventObject.parent;
  const ray = parent ? e.ray.clone().applyMatrix4(parent.matrixWorld.clone().invert()) : e.ray;
  const en = new THREE.Vector3(...panelFrame(panel.normal, panel.yaw).en);
  const dn = ray.direction.dot(en);
  if (Math.abs(dn) < 1e-9) return null;
  const t = (outerPlane(panel) - ray.origin.dot(en)) / dn;
  if (t < 0) return null;
  const hit = ray.origin.clone().addScaledVector(ray.direction, t);
  return worldToFace(panel, [hit.x, hit.y, hit.z]);
}

const snap = (v: number, step: number) => Math.round(v / step) * step;
/** Corner handles, as sign of the corner relative to the opening's centre. */
const CORNERS: [number, number][] = [[-1, -1], [1, -1], [1, 1], [-1, 1]];

/** Ghost of an opening, sitting on its wall: drag it, or drag its corners. */
function OpeningMark({ o, panel, selected, interactive }: { o: Opening; panel: Panel; selected: boolean; interactive: boolean }) {
  const controls = useThree((s) => s.controls) as unknown as Controls;
  const { updateOpening, select } = useStore.getState();
  const grab = useRef<{ at: Vec2; centre: Vec2 } | null>(null);
  const resize = useRef<{ sx: number; sy: number; at: Vec2; width: number; height: number } | null>(null);
  const [w, h] = openingSize(o);
  const ratio = openingRatio(o);
  // A wall is seen from outside. The bottom, a lid or a divider is as often
  // seen from its other side: there the ghost goes right through the board.
  const through = !isWallId(panel.id);
  const sides = through ? [0.4, -panel.thickness - 0.4] : [0.4];

  // The ghost is the shape itself, floating a hair off the outside surface.
  // One made of many holes is its whole rectangle, to be easy to get hold of.
  const many = o.shape === "fan" || o.shape === "artwork";
  const geom = useMemo(() => {
    const [a, b] = o.center;
    const outline: Vec2[][] = many
      ? [[[a - w / 2, b - h / 2], [a + w / 2, b - h / 2], [a + w / 2, b + h / 2], [a - w / 2, b + h / 2]]]
      : openingOutline(o);
    const regions = outline.map((l) => ({ outer: l.map((pt) => faceToUv(panel, pt)), holes: [] }));
    return through
      ? extrudePlane(panel, regions, panel.thickness + 0.8, panel.offset - 0.4)
      : extrudePlane(panel, regions, 0.4, outerPlane(panel) + (panel.outside ?? 1) * 0.2);
  }, [panel, o, w, h, many, through]);
  useEffect(() => () => { geom.dispose(); }, [geom]);

  const begin = (e: ThreeEvent<PointerEvent>) => {
    (e.target as unknown as Element).setPointerCapture(e.pointerId);
    if (controls) controls.enabled = false;
  };
  const end = (e: ThreeEvent<PointerEvent>) => {
    (e.target as unknown as Element).releasePointerCapture(e.pointerId);
    if (controls) controls.enabled = true;
    grab.current = null;
    resize.current = null;
    document.body.style.cursor = "";
  };

  const onDown = (e: ThreeEvent<PointerEvent>) => {
    if (!interactive || e.button !== 0) return;
    e.stopPropagation();
    select(o.id);
    const at = rayToFace(e, panel);
    if (!at) return;
    grab.current = { at, centre: o.center };
    begin(e);
    document.body.style.cursor = "move";
  };
  const onMove = (e: ThreeEvent<PointerEvent>) => {
    const g = grab.current;
    if (!g) return;
    const at = rayToFace(e, panel);
    if (!at) return;
    const step = e.shiftKey ? 10 : 1;
    updateOpening(o.id, { center: [snap(g.centre[0] + at[0] - g.at[0], step), snap(g.centre[1] + at[1] - g.at[1], step)] });
  };

  const startResize = (sx: number, sy: number) => (e: ThreeEvent<PointerEvent>) => {
    if (!selected || e.button !== 0) return;
    e.stopPropagation();
    const at = rayToFace(e, panel);
    if (!at) return;
    resize.current = { sx, sy, at, width: w, height: h };
    begin(e);
  };
  const moveResize = (e: ThreeEvent<PointerEvent>) => {
    const r = resize.current;
    if (!r) return;
    const at = rayToFace(e, panel);
    if (!at) return;
    const step = e.shiftKey ? 10 : 1;
    const width = Math.max(MIN_OPENING_SIZE, snap(r.width + r.sx * (at[0] - r.at[0]) * 2, step));
    const height = Math.max(MIN_OPENING_SIZE, snap(r.height + r.sy * (at[1] - r.at[1]) * 2, step));
    updateOpening(o.id, ratio === null ? { width, height } : { width: Math.max(width, height / ratio) });
  };

  return (
    <>
      <mesh
        geometry={geom}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={end}
        onClick={(e) => { if (!interactive) return; e.stopPropagation(); select(o.id); }}
        onPointerOver={(e) => { if (!interactive) return; e.stopPropagation(); if (!grab.current) document.body.style.cursor = "move"; }}
        onPointerOut={() => { if (!grab.current) document.body.style.cursor = ""; }}
      >
        <meshBasicMaterial color={selected ? "#0ea5e9" : "#64748b"} transparent opacity={(selected ? 0.55 : 0.16) * (many ? 0.45 : 1)} depthWrite={false} />
      </mesh>
      {selected && sides.flatMap((lift) => CORNERS.map(([sx, sy]) => {
        const p = faceToWorld(panel, [o.center[0] + (sx * w) / 2, o.center[1] + (sy * h) / 2], lift);
        return (
          <mesh
            key={`${sx}:${sy}:${lift}`}
            position={[p[0], p[1], p[2]]}
            onPointerDown={startResize(sx, sy)}
            onPointerMove={moveResize}
            onPointerUp={end}
            onPointerOver={(e) => { e.stopPropagation(); document.body.style.cursor = sx * sy < 0 ? "nesw-resize" : "nwse-resize"; }}
            onPointerOut={() => { if (!resize.current) document.body.style.cursor = ""; }}
          >
            <sphereGeometry args={[3.5, 16, 12]} />
            <meshBasicMaterial color="#0ea5e9" />
          </mesh>
        );
      }))}
    </>
  );
}

/** Moves its children along with a panel's display offset (e.g. a lifted lid). */
function FollowPanel({ part, children }: { part: Part; children: ReactNode }) {
  const params = useStore((s) => s.geometry);
  const group = useRef<THREE.Group>(null);
  useFrame(() => {
    if (!group.current) return;
    const turn = lidTurn(part, params, lidMotion.shown);
    group.current.position.copy(displayOffset(part, params, 0, lidMotion.shown)).add(turn.offset);
    group.current.quaternion.copy(turn.quaternion);
  });
  return <group ref={group}>{children}</group>;
}

/** Ghosts of all openings; a paired opening shows a dim copy on the far wall. */
function OpeningsLayer({ parts }: { parts: Part[] }) {
  const params = useStore((s) => s.params);
  const openings = params.openings;
  const selected = useStore((s) => s.selected);
  const explode = useStore((s) => s.explode);
  if (explode >= 0.02) return null;
  // Openings on a bent wall sit on its flat stretches, which are faces of their own.
  const faces = withFaces(parts);
  return (
    <>
      {openings.map((o) => {
        const own = faces.find((p) => p.panel.id === o.panel);
        const mateId = o.pair ? oppositeWall(params, o.panel) : null;
        const mate = mateId ? faces.find((p) => p.panel.id === mateId) : null;
        const mateCentre: Vec2 = [-o.center[0], o.center[1]];
        return (
          <group key={o.id}>
            {own && <FollowPanel part={own}><OpeningMark o={o} panel={own.panel} selected={selected === o.id} interactive /></FollowPanel>}
            {own && selected === o.id && mate && (
              <FollowPanel part={mate}>
                <OpeningMark o={{ ...o, panel: mate.panel.id, center: mateCentre }} panel={mate.panel} selected={false} interactive={false} />
              </FollowPanel>
            )}
          </group>
        );
      })}
    </>
  );
}

function Scene({ onReady }: { onReady: (s: RootState) => void }) {
  const state = useThree();
  useEffect(() => { onReady(state); }, [state, onReady]);
  const { parts, size, bounds } = useSolved();
  const params = useStore((s) => s.geometry);
  const explode = useStore((s) => s.explode);
  const selected = useStore((s) => s.selected);
  const engraveActive = useStore((s) => s.engraveActive);
  const showBanana = useStore((s) => s.showBanana);
  const moreBananas = useStore((s) => s.moreBananas);
  const { t, units } = useT();
  const { width: W, depth: D, height: H } = size;
  const divider = selectedDividerSpot(params, selected);
  // A selected divider gets an arrow of its own, so the box arrows step aside.
  const hidden = explode >= 0.02 || divider != null;
  // Handles sit just outside everything, including a lift-off lid.
  const right = bounds.max[0] - W / 2 + 10;
  const front = bounds.min[1] - D / 2 - 10;
  const top = bounds.max[2] + 10;
  const groundZ = -0.05 - explode * 0.45 * Math.max(W, D, H);

  const boxHandle = (dim: Dim, dir: [number, number, number], position: [number, number, number], factor: number, color: string) => (
    <ResizeHandle
      dir={dir} position={position} factor={factor} color={color} hidden={hidden} occlude
      value={params[dim]}
      onSet={(v) => useStore.getState().setDim(dim, v)}
      label={(v) => t(params.dimensions === "inner" ? "dim.labelInside" : "dim.label", { axis: t(`dim.${dim}`), v, u: units })}
      title={t("dim.edit")}
    />
  );

  return (
    <>
      <ambientLight intensity={0.8} />
      <directionalLight position={[300, -500, 700]} intensity={1.8} />
      <directionalLight position={[-400, 300, 200]} intensity={0.5} />
      <group position={[-W / 2, -D / 2, 0]}>
        <LidAnimator />
        <PivotAxis />
        <group name={BOARDS}>
          {parts.map((part) => <PanelMesh key={part.panel.id} part={part} parts={parts} />)}
        </group>
        <PieceMarks />
        {engraveActive && (
          <Suspense fallback={null}>
            <LazyEngraveOverlay />
          </Suspense>
        )}
        {/* Openings live in model space, like the panels they are cut into. */}
        <OpeningsLayer parts={parts} />
      </group>
      <DividerGhost />
      <DividerLabel />
      {boxHandle("width", [1, 0, 0], [right, 0, H / 2], 2, "#e5484d")}
      {/* A round box is as deep as it is wide: its width arrow is its diameter. */}
      {!isRoundBox(params) && boxHandle("depth", [0, -1, 0], [0, front, H / 2], 2, "#30a46c")}
      {boxHandle("height", [0, 0, 1], [0, 0, top], 1, "#3e63dd")}
      {/* The divider arrow stays mounted even with nothing selected (see HandleProps). */}
      <ResizeHandle
        dir={[0, 0, 1]} position={dividerHandlePosition(params, selected)} factor={1} color="#f76808"
        hidden={explode >= 0.02 || divider == null}
        value={dividerTopZ(params) - floorZ(params)}
        onSet={(v) => useStore.getState().setDividerHeight(v)}
        label={(v) => t("dim.dividerHeight", { v, u: units })}
        title={t("dim.dividerHeightEdit")}
      />
      {showBanana && (
        <Suspense fallback={null}>
          {/* Clear of the width arrow, on the ground even as the box explodes. */}
          <LazyBanana x={right + 40} groundZ={groundZ} reach={Math.hypot(right, front)} more={moreBananas} />
        </Suspense>
      )}
      <Grid
        rotation={[Math.PI / 2, 0, 0]}
        position={[0, 0, groundZ]}
        cellSize={10}
        sectionSize={100}
        cellColor="#d9dde3"
        sectionColor="#b8bfc9"
        fadeDistance={2000}
        infiniteGrid
      />
      <OrbitControls makeDefault target={[0, 0, H / 3]} enableDamping={false} />
    </>
  );
}

/** Looks straight down on the box, front at the bottom, from as far away as the camera is now. */
function topView(s: RootState | null) {
  if (!s) return;
  const controls = s.controls as unknown as { target: THREE.Vector3; update: () => void } | null;
  const target = controls?.target ?? new THREE.Vector3();
  const dist = s.camera.position.distanceTo(target);
  // A hair to the front, so "up" on screen is the back of the box.
  s.camera.position.set(target.x, target.y - dist * 1e-3, target.z + dist);
  s.camera.lookAt(target);
  controls?.update();
}

function dividerAxisOf(e: DragEvent): "x" | "y" | null {
  if (e.dataTransfer.types.includes(DIVIDER_MIME.x)) return "x";
  if (e.dataTransfer.types.includes(DIVIDER_MIME.y)) return "y";
  return null;
}

export function Viewport3D() {
  const three = useRef<RootState | null>(null);
  const overlay = useRef<HTMLDivElement>(null);
  /** Where the last press started, to tell clicks from drags. */
  const downAt = useRef<[number, number]>([0, 0]);
  const lid = useStore((s) => s.params.lid);
  const lidOpen = useStore((s) => s.lidOpen);
  const tool = useStore((s) => s.tool);
  const { t } = useT();

  // Delete removes the selected divider, piece of one, or engraving (when not
  // typing in a field).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest("input, textarea")) return;
      if (e.key !== "Delete" && e.key !== "Backspace") return;
      const { selected, params, removeDivider, removeEngraving, removeOpening, removePiece } = useStore.getState();
      if (selected && isPieceKey(selected)) removePiece(selected);
      if (selected && params.dividers.some((d) => d.id === selected)) removeDivider(selected);
      if (selected && params.openings.some((o) => o.id === selected)) removeOpening(selected);
      if (selected && params.engravings.some((x) => x.id === selected)) removeEngraving(selected);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  /** First panel under the cursor and the hit point in model coordinates. */
  const hitAt = (clientX: number, clientY: number): { panelId: string; model: THREE.Vector3 } | null => {
    const s = three.current;
    if (!s) return null;
    const rect = s.gl.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    s.raycaster.setFromCamera(ndc, s.camera);
    for (const hit of s.raycaster.intersectObjects(s.scene.children, true)) {
      let o: THREE.Object3D | null = hit.object;
      while (o) {
        // A panel's group carries its explode offset; its local space is model space.
        if (o.userData.panelId) return { panelId: o.userData.panelId, model: o.worldToLocal(hit.point.clone()) };
        o = o.parent;
      }
    }
    return null;
  };

  /**
   * Where a divider chip dropped here would stand: on a polygon, also which
   * walls it runs between; on a rectangle, the stretch across the compartment
   * under the pointer, and that point from the inner left and front walls.
   */
  const dividerPlaceAt = (axis: "x" | "y", e: DragEvent) => {
    const hit = hitAt(e.clientX, e.clientY);
    if (!hit) return null;
    const p = useStore.getState().params;
    if (p.shape === "rectangle") {
      const inner: Vec2 = [Math.round(hit.model.x - innerRange(p, "x")[0]), Math.round(hit.model.y - innerRange(p, "y")[0])];
      const made = addPiece(p, axis, inner, newDividerThickness(p));
      const piece = made.key ? pieceOf({ ...p, dividers: made.dividers }, made.key) : null;
      return piece ? { axis, position: piece.position, along: [piece.from, piece.to] as [number, number], inner } : null;
    }
    const at = placeDivider(p, [hit.model.x, hit.model.y], axis, newDividerThickness(p));
    return { ...at, position: Math.round(at.position) };
  };

  /** The panel under the pointer that takes an opening, and where on its face; `over` is the board it is part of. */
  const openingPlaceAt = (e: DragEvent): { panel: string; center: Vec2; over: string } | null => {
    const hit = hitAt(e.clientX, e.clientY);
    if (!hit) return null;
    const p = useStore.getState().params;
    const at: [number, number, number] = [hit.model.x, hit.model.y, hit.model.z];
    // A bent wall takes openings only on its flat stretches, each a wall of its own.
    const under = boxDesign(p).panels.find((x) => x.id === hit.panelId);
    const flat = under && placeablePanel(under, at);
    return flat && openingSafeRect(p, flat.id) ? { panel: flat.id, center: worldToFace(flat, at), over: hit.panelId } : null;
  };

  const clearDrag = () => {
    const st = useStore.getState();
    st.setDropTarget(null);
    st.setDividerPreview(null);
  };

  return (
    <div
      className="viewport"
      onPointerDownCapture={(e) => { downAt.current = [e.clientX, e.clientY]; }}
      onDragOver={(e) => {
        const st = useStore.getState();
        if (e.dataTransfer.types.includes("Files")) {
          e.preventDefault();
          e.dataTransfer.dropEffect = "copy";
          return;
        }
        const axis = dividerAxisOf(e);
        if (e.dataTransfer.types.includes(OPENING_MIME)) {
          e.preventDefault();
          e.dataTransfer.dropEffect = "copy";
          // The panel it would be cut into lights up.
          const target = openingPlaceAt(e)?.over ?? null;
          if (st.dropTarget !== target) st.setDropTarget(target);
          return;
        }
        if (axis) {
          e.preventDefault();
          e.dataTransfer.dropEffect = "copy";
          const at = dividerPlaceAt(axis, e);
          st.setDividerPreview(at && { axis: at.axis, position: at.position, pair: "pair" in at ? at.pair : undefined, along: "along" in at ? at.along : undefined });
          return;
        }
        if (!e.dataTransfer.types.includes(MATERIAL_MIME)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "copy";
        const target = hitAt(e.clientX, e.clientY)?.panelId ?? null;
        if (st.dropTarget !== target) st.setDropTarget(target);
      }}
      onDragLeave={clearDrag}
      onDrop={(e) => {
        const st = useStore.getState();
        const axis = dividerAxisOf(e);
        const shape = e.dataTransfer.types.includes(OPENING_MIME) ? e.dataTransfer.getData(OPENING_MIME) : "";
        const file = [...e.dataTransfer.files].find((f) => /\.svg$/i.test(f.name) || f.type === "image/svg+xml");
        if (file && st.tool === "openings") {
          // With the openings at hand, a drawing is cut out where it landed.
          e.preventDefault();
          const at = openingPlaceAt(e);
          if (at) void readArtwork(file).then((r) => {
            if ("art" in r && artworkLoops(r.art).length) st.addOpening("artwork", at.panel, at.center, r.art);
          });
        } else if (file) {
          // SVG dropped onto the box: engrave it where it landed.
          e.preventDefault();
          const hit = hitAt(e.clientX, e.clientY);
          const at = hit ? { panelId: hit.panelId, model: [hit.model.x, hit.model.y, hit.model.z] as [number, number, number] } : undefined;
          st.setEngraveActive(true);
          void Promise.all([file.text(), loadEngrave()]).then(([text, m]) => m.addSvgEngraving(text, file.name, at));
        } else if (shape) {
          // A shape chip lands where it was dropped, on the panel underneath it.
          const at = openingPlaceAt(e);
          if (at) {
            e.preventDefault();
            st.addOpening(shape as OpeningShape, at.panel, at.center);
          }
        } else if (axis) {
          e.preventDefault();
          const at = dividerPlaceAt(axis, e);
          if (at?.inner) st.addPiece(axis, at.inner);
          else st.addDivider(axis, at?.position, at?.pair);
        } else {
          const t = parseFloat(e.dataTransfer.getData(MATERIAL_MIME));
          const target = hitAt(e.clientX, e.clientY)?.panelId;
          if (target && t > 0) {
            e.preventDefault();
            st.setThickness([target], t);
            st.select(target);
          }
        }
        clearDrag();
      }}
    >
      <Canvas
        camera={{ position: [320, -460, 330], up: [0, 0, 1], fov: 35, near: 1, far: 20000 }}
        onPointerMissed={(e) => {
          // Only a real click on empty space deselects, not the end of a drag.
          if (Math.hypot(e.clientX - downAt.current[0], e.clientY - downAt.current[1]) <= 4) useStore.getState().select(null);
        }}
        dpr={[1, 2]}
      >
        <color attach="background" args={["#f4f5f7"]} />
        <OverlayContext.Provider value={overlay}>
          <Scene onReady={(s) => { three.current = s; }} />
        </OverlayContext.Provider>
      </Canvas>
      <div ref={overlay} className="overlay" />
      {(lid === "liftoff" || lid === "chest" || lid === "slide") && (
        <div className="float-button lid-control">
          <button type="button" className="link" onClick={() => useStore.getState().setLidOpen(lidOpen > 0.5 ? 0 : 1)}>
            {t(lidOpen > 0.5 ? "view.closeLid" : lid === "liftoff" ? "view.liftLid" : "view.openLid")}
          </button>
          <input type="range" min={0} max={1} step={0.01} value={lidOpen} aria-label={t("view.openAmount")}
            onChange={(e) => useStore.getState().setLidOpen(+e.target.value)} />
        </div>
      )}
      {tool === "dividers" && (
        <button type="button" className="float-button top-view" onClick={() => topView(three.current)}>{t("view.top")}</button>
      )}
      <FingerWarning />
      <div className="viewport-hint">{t("view.hint")}</div>
    </div>
  );
}
