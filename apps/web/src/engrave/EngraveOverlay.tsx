import { useEffect, useMemo, useRef } from "react";
import { useFrame, useThree, type ThreeEvent } from "@react-three/fiber";
import { Html } from "@react-three/drei";
import * as THREE from "three";
import {
  type Engraving, type Part, type PartMarks, type Vec2, faceToWorld, outerPlane, panelFrame, placeablePanel, withFaces, worldToFace,
} from "@boxmaker/core";
import { artworkPointAt, engravingMarks, placeAt } from "@boxmaker/core/engrave";
import { useStore } from "../store";
import { useSolved } from "../hooks";
import { displayOffset, useOverlay } from "../Viewport3D";
import { NumberField } from "../NumberField";
import { useT } from "../i18n";

/**
 * Applies at most one drag update per animation frame. Trackpads can send
 * 120+ pointer events a second; only the latest position matters.
 */
let pending: (() => void) | null = null;
function perFrame(update: () => void) {
  if (!pending) requestAnimationFrame(() => { const run = pending; pending = null; run?.(); });
  pending = update;
}

/** Lift above the surface, mm (plus polygon offset) so engravings don't flicker. */
const LIFT = 0.15;

function shapeGeometry(part: Part, regions: PartMarks["fill"]): THREE.BufferGeometry | null {
  if (regions.length === 0) return null;
  const shapes = regions.map((r) => {
    const s = new THREE.Shape(r.outer.map(([x, y]) => new THREE.Vector2(x, y)));
    for (const h of r.holes) s.holes.push(new THREE.Path(h.map(([x, y]) => new THREE.Vector2(x, y))));
    return s;
  });
  const g = new THREE.ShapeGeometry(shapes);
  const pos = g.getAttribute("position") as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const w = faceToWorld(part.panel, [pos.getX(i), pos.getY(i)], LIFT);
    pos.setXYZ(i, w[0], w[1], w[2]);
  }
  g.computeVertexNormals();
  return g;
}

/** Grab area: the bounds of everything this engraving puts on the face, so sparse logos are easy to pick up. */
function grabRegions(marks: PartMarks): PartMarks["fill"] {
  const pts = [...marks.fill.map((r) => r.outer), ...marks.lines].flat();
  if (pts.length === 0) return [];
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  const [x0, x1, y0, y1] = [Math.min(...xs) - 1, Math.max(...xs) + 1, Math.min(...ys) - 1, Math.max(...ys) + 1];
  return [{ outer: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]], holes: [] }];
}

function buildLines(part: Part, marks: PartMarks): THREE.BufferGeometry | null {
  const pts: number[] = [];
  for (const l of marks.lines)
    for (let i = 0; i + 1 < l.length; i++) pts.push(...faceToWorld(part.panel, l[i], LIFT), ...faceToWorld(part.panel, l[i + 1], LIFT));
  if (pts.length === 0) return null;
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pts, 3));
  return g;
}

/** First box panel with an outside under the ray, and the hit in that panel's face coordinates. */
function faceHit(scene: THREE.Scene, raycaster: THREE.Raycaster, parts: Part[]): { panelId: string; at: Vec2 } | null {
  for (const hit of raycaster.intersectObjects(scene.children, true)) {
    let o: THREE.Object3D | null = hit.object;
    while (o && !o.userData.panelId) o = o.parent;
    if (!o) continue;
    const part = parts.find((p) => p.panel.id === o!.userData.panelId);
    if (!part?.panel.outside) continue;
    // The panel group carries the explode offset; its local space is model space.
    const local = o.worldToLocal(hit.point.clone());
    // A bent part takes artwork only on its flat stretches, each a face of its own.
    const panel = placeablePanel(part.panel, [local.x, local.y, local.z]);
    if (!panel) continue;
    return { panelId: panel.id, at: worldToFace(panel, [local.x, local.y, local.z]) };
  }
  return null;
}

interface Piece { e: Engraving; part: Part; marks: PartMarks }

function PieceMesh({ e, part, marks, parts }: Piece & { parts: Part[] }) {
  const fill = useMemo(() => shapeGeometry(part, marks.fill), [part, marks]);
  const grabArea = useMemo(() => shapeGeometry(part, grabRegions(marks)), [part, marks]);
  const lines = useMemo(() => buildLines(part, marks), [part, marks]);
  useEffect(() => () => { fill?.dispose(); grabArea?.dispose(); lines?.dispose(); }, [fill, grabArea, lines]);

  const params = useStore((s) => s.geometry);
  const explode = useStore((s) => s.explode);
  const lidOpen = useStore((s) => s.lidOpen);
  const selected = useStore((s) => s.selected === e.id);
  const { scene, raycaster, controls } = useThree() as unknown as { scene: THREE.Scene; raycaster: THREE.Raycaster; controls: { enabled: boolean } | null };

  // Follow the panel when the view explodes or the lid lifts (same easing as the panel).
  const group = useRef<THREE.Group>(null);
  const target = displayOffset(part, params, explode, lidOpen);
  useFrame(() => { group.current?.position.lerp(target, 0.2); });

  const grab = useRef<Vec2 | null>(null);
  const onDown = (ev: ThreeEvent<PointerEvent>) => {
    if (ev.button !== 0) return;
    ev.stopPropagation();
    useStore.getState().select(e.id);
    const local = group.current!.worldToLocal(ev.point.clone());
    const current = useStore.getState().params.engravings.find((x) => x.id === e.id);
    if (!current) return;
    grab.current = artworkPointAt(parts, current, part.panel.id, worldToFace(part.panel, [local.x, local.y, local.z]));
    if (!grab.current) return;
    (ev.target as unknown as Element).setPointerCapture(ev.pointerId);
    if (controls) controls.enabled = false;
    document.body.style.cursor = "grabbing";
  };
  const onMove = (ev: ThreeEvent<PointerEvent>) => {
    if (!grab.current) return;
    raycaster.set(ev.ray.origin, ev.ray.direction);
    const hit = faceHit(scene, raycaster, parts);
    if (!hit) return;
    const g = grab.current;
    perFrame(() => useStore.getState().updateEngraving(e.id, (cur) => placeAt(parts, cur, hit.panelId, hit.at, g)));
  };
  const onUp = (ev: ThreeEvent<PointerEvent>) => {
    if (!grab.current) return;
    grab.current = null;
    (ev.target as unknown as Element).releasePointerCapture(ev.pointerId);
    if (controls) controls.enabled = true;
    document.body.style.cursor = "";
  };

  const color = selected ? "#1d4ed8" : "#3a2414";
  return (
    <group ref={group} userData={{ engravingId: e.id }}>
      {fill && (
        <mesh geometry={fill} raycast={() => null}>
          <meshBasicMaterial color={color} transparent opacity={selected ? 0.9 : 0.82} polygonOffset polygonOffsetFactor={-4} polygonOffsetUnits={-4} />
        </mesh>
      )}
      {grabArea && (
        <mesh
          geometry={grabArea}
          visible={false}
          onPointerDown={onDown}
          // Stop the click here, or the wall behind selects itself.
          onClick={(ev) => ev.stopPropagation()}
          onPointerMove={onMove}
          onPointerUp={onUp}
          onPointerOver={(ev) => { ev.stopPropagation(); if (!grab.current) document.body.style.cursor = "grab"; }}
          onPointerOut={() => { if (!grab.current) document.body.style.cursor = ""; }}
        />
      )}
      {lines && (
        <lineSegments geometry={lines} raycast={() => null}>
          <lineBasicMaterial color={color} />
        </lineSegments>
      )}
    </group>
  );
}

const SCALE_STEP = 1.1;
/** Distance of the rotation knob above the artwork's top edge, mm. */
const KNOB_GAP = 10;
const ROTATE_STEP = 15;
const normalize = (deg: number) => ((((deg + 180) % 360) + 360) % 360) - 180;

/** Scales or rotates the selected engraving. */
function adjust(id: string, change: { scale?: number; rotate?: number }) {
  useStore.getState().updateEngraving(id, (e) => ({
    ...e,
    width: change.scale ? Math.max(1, Math.round(e.width * change.scale * 10) / 10) : e.width,
    rotation: change.rotate ? normalize(e.rotation + change.rotate) : e.rotation,
  }));
}

/**
 * Floating toolbar above the selected engraving: size, rotation, remove.
 * Always mounted (hidden when nothing is selected): unmounting drei <Html>
 * mid-render is unreliable.
 */
function EngravingToolbar({ parts }: { parts: Part[] }) {
  const { t } = useT();
  const overlay = useOverlay();
  const params = useStore((s) => s.geometry);
  const explode = useStore((s) => s.explode);
  const lidOpen = useStore((s) => s.lidOpen);
  const e = useStore((s) => s.params.engravings.find((x) => x.id === s.selected));
  const part = e && withFaces(parts).find((p) => p.panel.id === e.panel);

  // Just above the artwork's top edge, on its anchor face (follows explode/lid).
  let position: [number, number, number] = [0, 0, 0];
  if (e && part) {
    const h = (e.width * e.size[1]) / Math.max(e.size[0], 1e-9);
    const r = (e.rotation * Math.PI) / 180;
    const up = h / 2 + KNOB_GAP + 8;
    const w = faceToWorld(part.panel, [e.center[0] - Math.sin(r) * up, e.center[1] + Math.cos(r) * up], 1);
    const off = displayOffset(part, params, explode, lidOpen);
    position = [w[0] + off.x, w[1] + off.y, w[2] + off.z];
  }

  return (
    <Html position={position} portal={overlay} style={{ display: e ? undefined : "none" }}>
      <div className="engrave-toolbar" onPointerDown={(ev) => ev.stopPropagation()}>
        {e && (
          <>
            <button title={t("engrave.smaller")} onClick={() => adjust(e.id, { scale: 1 / SCALE_STEP })}>−</button>
            <NumberField value={e.width} min={1} step={1} width={104} onChange={(v) => useStore.getState().updateEngraving(e.id, { width: v })} />
            <button title={t("engrave.larger")} onClick={() => adjust(e.id, { scale: SCALE_STEP })}>+</button>
            <span className="sep" />
            <button title={t("engrave.rotateLeft")} onClick={() => adjust(e.id, { rotate: ROTATE_STEP })}>⟲</button>
            <button title={t("engrave.rotateRight")} onClick={() => adjust(e.id, { rotate: -ROTATE_STEP })}>⟳</button>
            <span className="sep" />
            <button className="remove" title={t("engrave.remove")} onClick={() => useStore.getState().removeEngraving(e.id)}>×</button>
          </>
        )}
      </div>
    </Html>
  );
}

/** Where the ray meets the plane of a panel's outside, in that panel's face coordinates. */
function rayToFace(ray: THREE.Ray, group: THREE.Object3D, part: Part): Vec2 | null {
  // Into the handle group's local space, which is model space.
  const inv = group.matrixWorld.clone().invert();
  const o = ray.origin.clone().applyMatrix4(inv);
  const d = ray.direction.clone().transformDirection(inv);
  const en = new THREE.Vector3(...panelFrame(part.panel.normal, part.panel.yaw).en);
  const dn = d.dot(en);
  if (Math.abs(dn) < 1e-6) return null;
  const t = (outerPlane(part.panel) - o.dot(en)) / dn;
  const p = o.add(d.multiplyScalar(t));
  return worldToFace(part.panel, [p.x, p.y, p.z]);
}

const HANDLE_R = 2.4;

/**
 * Resize and rotate handles for the selected engraving: a dashed box with
 * four corner handles (scale, aspect kept) and a knob above (rotate).
 * Drawn on the plane of the face the engraving is anchored on.
 */
function EngravingHandles({ parts }: { parts: Part[] }) {
  const params = useStore((s) => s.geometry);
  const explode = useStore((s) => s.explode);
  const lidOpen = useStore((s) => s.lidOpen);
  const e = useStore((s) => s.params.engravings.find((x) => x.id === s.selected));
  const part = e && withFaces(parts).find((p) => p.panel.id === e.panel);
  const controls = useThree((s) => s.controls) as unknown as { enabled: boolean } | null;
  const group = useRef<THREE.Group>(null);
  const drag = useRef<{ mode: "scale" | "rotate"; width: number; rotation: number; from: Vec2 } | null>(null);

  const target = part ? displayOffset(part, params, explode, lidOpen) : new THREE.Vector3();
  useFrame(() => { group.current?.position.lerp(target, 0.2); });

  const geometry = useMemo(() => {
    if (!e || !part) return null;
    const w = e.width / 2, h = (e.width * e.size[1]) / Math.max(e.size[0], 1e-9) / 2;
    const r = (e.rotation * Math.PI) / 180, cos = Math.cos(r), sin = Math.sin(r);
    const at = (x: number, y: number): THREE.Vector3 =>
      new THREE.Vector3(...faceToWorld(part.panel, [e.center[0] + x * cos - y * sin, e.center[1] + x * sin + y * cos], 0.4));
    const corners = [at(-w, -h), at(w, -h), at(w, h), at(-w, h)];
    // A ready-made THREE.Line: the JSX tag <line> clashes with SVG's <line>.
    const box = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints([...corners, corners[0]]),
      new THREE.LineDashedMaterial({ color: "#1d4ed8", dashSize: 2, gapSize: 1.5, depthTest: false, depthWrite: false, transparent: true }),
    );
    box.computeLineDistances(); // dashes need per-vertex distances
    box.renderOrder = 10;
    box.raycast = () => {};
    const stem = new THREE.BufferGeometry().setFromPoints([at(0, h), at(0, h + KNOB_GAP)]);
    return { corners, knob: at(0, h + KNOB_GAP), box, stem };
  }, [e, part]);
  useEffect(() => () => {
    geometry?.box.geometry.dispose();
    (geometry?.box.material as THREE.Material | undefined)?.dispose();
    geometry?.stem.dispose();
  }, [geometry]);

  if (!e || !part || !geometry) return null;

  const start = (mode: "scale" | "rotate") => (ev: ThreeEvent<PointerEvent>) => {
    if (ev.button !== 0 || !group.current) return;
    ev.stopPropagation();
    const p = rayToFace(ev.ray, group.current, part);
    if (!p) return;
    drag.current = { mode, width: e.width, rotation: e.rotation, from: [p[0] - e.center[0], p[1] - e.center[1]] };
    (ev.target as unknown as Element).setPointerCapture(ev.pointerId);
    if (controls) controls.enabled = false;
  };
  const move = (ev: ThreeEvent<PointerEvent>) => {
    const d = drag.current;
    if (!d || !group.current) return;
    const p = rayToFace(ev.ray, group.current, part);
    if (!p) return;
    const v: Vec2 = [p[0] - e.center[0], p[1] - e.center[1]];
    if (d.mode === "scale") {
      const ratio = Math.hypot(v[0], v[1]) / Math.max(Math.hypot(d.from[0], d.from[1]), 1e-9);
      const step = ev.shiftKey ? 5 : 0.5;
      const width = Math.max(1, Math.round((d.width * ratio) / step) * step);
      perFrame(() => useStore.getState().updateEngraving(e.id, { width }));
    } else {
      const deg = d.rotation + ((Math.atan2(v[1], v[0]) - Math.atan2(d.from[1], d.from[0])) * 180) / Math.PI;
      const step = ev.shiftKey ? 15 : 1;
      const rotation = normalize(Math.round(deg / step) * step);
      perFrame(() => useStore.getState().updateEngraving(e.id, { rotation }));
    }
  };
  const end = (ev: ThreeEvent<PointerEvent>) => {
    if (!drag.current) return;
    drag.current = null;
    (ev.target as unknown as Element).releasePointerCapture(ev.pointerId);
    if (controls) controls.enabled = true;
    document.body.style.cursor = "";
  };
  const handlers = (mode: "scale" | "rotate", cursor: string) => ({
    onPointerDown: start(mode),
    onPointerMove: move,
    onPointerUp: end,
    onClick: (ev: ThreeEvent<MouseEvent>) => ev.stopPropagation(),
    onPointerOver: (ev: ThreeEvent<PointerEvent>) => { ev.stopPropagation(); document.body.style.cursor = cursor; },
    onPointerOut: () => { if (!drag.current) document.body.style.cursor = ""; },
  });

  // Always drawn on top so the handles stay visible on any face.
  const onTop = { depthTest: false, depthWrite: false, transparent: true };
  return (
    <group ref={group} renderOrder={10}>
      <primitive object={geometry.box} />
      <lineSegments geometry={geometry.stem} raycast={() => null}>
        <lineBasicMaterial color="#1d4ed8" {...onTop} />
      </lineSegments>
      {geometry.corners.map((c, i) => (
        <mesh key={i} position={c} renderOrder={11} {...handlers("scale", i % 2 === 0 ? "nesw-resize" : "nwse-resize")}>
          <sphereGeometry args={[HANDLE_R, 16, 10]} />
          <meshBasicMaterial color="#ffffff" {...onTop} />
        </mesh>
      ))}
      {geometry.corners.map((c, i) => (
        <mesh key={`r${i}`} position={c} renderOrder={10} raycast={() => null}>
          <sphereGeometry args={[HANDLE_R + 0.7, 16, 10]} />
          <meshBasicMaterial color="#1d4ed8" {...onTop} />
        </mesh>
      ))}
      <mesh position={geometry.knob} renderOrder={11} {...handlers("rotate", "grab")}>
        <sphereGeometry args={[HANDLE_R + 0.6, 16, 10]} />
        <meshBasicMaterial color="#1d4ed8" {...onTop} />
      </mesh>
    </group>
  );
}

/** Draws engravings on the box and lets you drag them across faces and edges. */
export function EngraveOverlay() {
  const { parts } = useSolved();
  const engravings = useStore((s) => s.params.engravings);
  // Recompute only engravings that changed (each change makes a new object);
  // the others keep their pieces, so their geometry isn't rebuilt either.
  const cache = useRef<{ parts: Part[]; byEngraving: WeakMap<Engraving, Piece[]> }>({ parts, byEngraving: new WeakMap() });
  if (cache.current.parts !== parts) cache.current = { parts, byEngraving: new WeakMap() };
  const pieces = useMemo(() => {
    const { byEngraving } = cache.current;
    return engravings.flatMap((e) => {
      let list = byEngraving.get(e);
      if (!list) {
        const faces = withFaces(parts);
        list = [...engravingMarks(parts, e)].map(([panelId, marks]) => ({ e, marks, part: faces.find((p) => p.panel.id === panelId)! }));
        byEngraving.set(e, list);
      }
      return list;
    });
  }, [parts, engravings]);
  // + / − scale the selected engraving (when not typing in a field).
  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if ((ev.target as HTMLElement).closest("input, textarea")) return;
      const { selected, params } = useStore.getState();
      if (!selected || !params.engravings.some((x) => x.id === selected)) return;
      if (ev.key === "+" || ev.key === "=") adjust(selected, { scale: SCALE_STEP });
      if (ev.key === "-" || ev.key === "_") adjust(selected, { scale: 1 / SCALE_STEP });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <>
      {pieces.map((p) => <PieceMesh key={`${p.e.id}:${p.part.panel.id}`} e={p.e} part={p.part} marks={p.marks} parts={parts} />)}
      <EngravingHandles parts={parts} />
      <EngravingToolbar parts={parts} />
    </>
  );
}
