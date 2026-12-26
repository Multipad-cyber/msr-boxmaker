import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { layoutParts, linePath, partMarks, placedMarks, regionPath } from "@boxmaker/core";
import { materialColor, useStore } from "./store";
import { useSolved } from "./hooks";
import { panelLabel, useT } from "./i18n";

type Layout = ReturnType<typeof layoutParts>;

/** Room around the sheet, in mm. */
const M = 6;

function useLayout(): Layout {
  const { parts } = useSolved();
  const kerf = useStore((s) => s.kerf);
  const innerCorners = useStore((s) => s.innerCorners);
  const toolDiameter = useStore((s) => s.toolDiameter);
  return useMemo(() => layoutParts(parts, { kerf, innerCorners, toolDiameter }), [parts, kerf, innerCorners, toolDiameter]);
}

/** The flat cut layout, interactive: click a part to select it, click the
 *  sheet to look at it large. */
export function LayoutPreview() {
  const show = useStore((s) => s.showLayout);
  const { t, len, units } = useT();
  const bendColor = useStore((s) => s.layerColors.bendCuts);
  const layout = useLayout();
  const [zoomed, setZoomed] = useState(false);

  return (
    <div className={`layout ${show ? "" : "collapsed"}`}>
      <div className="layout-bar">
        <button className="link" onClick={() => useStore.getState().toggleLayout()}>
          {show ? "▾" : "▸"} {t("layout.title")}
        </button>
        <span className="hint">{t("layout.sheet", { w: len(layout.width), h: len(layout.height), u: units })}</span>
        {layout.placed.some((p) => p.sand.length > 0) && (
          <span className="hint sand-legend">
            <span className="sand-dash" aria-hidden /> {t("layout.sandLegend")}
          </span>
        )}
        {layout.placed.some((p) => p.bendCuts.length > 0) && (
          <span className="hint sand-legend" style={{ color: bendColor }}>
            <span className="bend-ticks" aria-hidden /> {t("layers.bendCuts")}
          </span>
        )}
        {show && (
          <button className="link layout-enlarge" onClick={() => setZoomed(true)}>
            ⤢ {t("layout.enlarge")}
          </button>
        )}
      </div>
      {show && (
        <svg
          className="layout-thumb"
          viewBox={`${-M} ${-M} ${layout.width + 2 * M} ${layout.height + 2 * M}`}
          preserveAspectRatio="xMidYMid meet"
          onClick={() => setZoomed(true)}
        >
          <title>{t("layout.enlarge")}</title>
          <LayoutParts layout={layout} />
        </svg>
      )}
      {zoomed && <LayoutZoom layout={layout} onClose={() => setZoomed(false)} />}
    </div>
  );
}

/** The parts of the layout, drawn in sheet millimetres. */
function LayoutParts({ layout }: { layout: Layout }) {
  const selected = useStore((s) => s.selected);
  const hovered = useStore((s) => s.hovered);
  const params = useStore((s) => s.geometry);
  const marks = useStore((s) => s.marks);
  const bendColor = useStore((s) => s.layerColors.bendCuts);
  const { t, num } = useT();

  return (
    <>
      {layout.placed.map((p) => {
        const id = p.part.panel.id;
        const active = id === selected || id === hovered;
        const cx = (p.bounds.x0 + p.bounds.x1) / 2;
        const cy = (p.bounds.y0 + p.bounds.y1) / 2;
        const m = placedMarks(p, partMarks(p.part.panel, marks ?? undefined));
        return (
          <g
            key={id}
            className="layout-part"
            onClick={() => useStore.getState().select(id)}
            onMouseEnter={() => useStore.getState().hover(id)}
            onMouseLeave={() => useStore.getState().hover(null)}
          >
            <path
              d={p.regions.map(regionPath).join(" ")}
              fillRule="evenodd"
              fill={materialColor(p.part.panel.thickness)}
              stroke={id === selected ? "#1d4ed8" : active ? "#3b82f6" : "#7a5a32"}
              strokeWidth={id === selected ? 1.4 : 0.6}
              vectorEffect="non-scaling-stroke"
            />
            {/* Where to sand the long fingers flush. */}
            {p.sand.map((l, i) => (
              <path key={`s${i}`} d={linePath(l)} fill="none" stroke="#f36926" strokeWidth={0.8}
                strokeDasharray="3 1.5" vectorEffect="non-scaling-stroke" pointerEvents="none" />
            ))}
            {/* The cuts that let this part bend: through the material, on a
                layer of their own, so they are drawn like cut lines. */}
            {p.bendCuts.map((l, i) => (
              <path key={`b${i}`} d={linePath(l)} fill="none" stroke={bendColor} strokeWidth={0.5}
                vectorEffect="non-scaling-stroke" pointerEvents="none" />
            ))}
            {p.engraved.length > 0 && (
              <path d={p.engraved.map(linePath).join("")} fill="none" stroke="#3a2414" strokeWidth={0.6} vectorEffect="non-scaling-stroke" pointerEvents="none" />
            )}
            {m.fills.map((d, i) => <path key={`f${i}`} d={d} fill="#3a2414" fillRule="evenodd" opacity={0.85} pointerEvents="none" />)}
            {m.lines.map((d, i) => <path key={`l${i}`} d={d} fill="none" stroke="#3a2414" strokeWidth={0.6} vectorEffect="non-scaling-stroke" pointerEvents="none" />)}
            <text x={cx} y={cy} textAnchor="middle" dominantBaseline="middle"
              fontSize={Math.min(10, (p.bounds.y1 - p.bounds.y0) / 4)} fill="#4a3720">
              {panelLabel(t, params, id)} · {num(p.part.panel.thickness)}
            </text>
          </g>
        );
      })}
    </>
  );
}

type View = { x: number; y: number; w: number; h: number };

const MIN_ZOOM = 0.5;
const MAX_ZOOM = 80;
const STEP = 1.5;

/** The layout near full screen: wheel or buttons zoom, drag pans, Esc or ✕ closes. */
function LayoutZoom({ layout, onClose }: { layout: Layout; onClose: () => void }) {
  const { t } = useT();
  const svgRef = useRef<SVGSVGElement>(null);
  const full = useMemo<View>(
    () => ({ x: -M, y: -M, w: layout.width + 2 * M, h: layout.height + 2 * M }),
    [layout.width, layout.height],
  );
  const [view, setView] = useState<View>(full);
  const drag = useRef<{ x: number; y: number; view: View; moved: boolean } | null>(null);
  /** Set by a drag so the click that ends it does not select a part. */
  const swallowClick = useRef(false);

  // A new layout (the box changed underneath) starts from the whole sheet.
  useEffect(() => setView(full), [full]);

  /** Sheet millimetres under a point on screen. */
  const toSheet = useCallback((clientX: number, clientY: number) => {
    const svg = svgRef.current;
    const ctm = svg?.getScreenCTM();
    if (!svg || !ctm) return null;
    const p = new DOMPoint(clientX, clientY).matrixTransform(ctm.inverse());
    return { x: p.x, y: p.y };
  }, []);

  /** Zoom by k, keeping the sheet point at (cx, cy) on screen where it is. */
  const zoomAt = useCallback((k: number, at?: { x: number; y: number } | null) => {
    setView((v) => {
      const zoom = full.w / v.w;
      const next = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom * k));
      const kk = next / zoom;
      const c = at ?? { x: v.x + v.w / 2, y: v.y + v.h / 2 };
      return { x: c.x - (c.x - v.x) / kk, y: c.y - (c.y - v.y) / kk, w: v.w / kk, h: v.h / kk };
    });
  }, [full.w]);

  // Esc closes; + and − zoom; 0 fits. Captured so nothing behind reacts.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      else if (e.key === "+" || e.key === "=") zoomAt(STEP);
      else if (e.key === "-" || e.key === "_") zoomAt(1 / STEP);
      else if (e.key === "0") setView(full);
      else return;
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose, zoomAt, full]);

  // The wheel listener must not be passive, or the page would zoom too.
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
      zoomAt(Math.exp(-dy * 0.0015), toSheet(e.clientX, e.clientY));
    };
    svg.addEventListener("wheel", onWheel, { passive: false });
    return () => svg.removeEventListener("wheel", onWheel);
  }, [zoomAt, toSheet]);

  // Fingers on the sheet: one pans, two pinch to zoom round their middle.
  const touches = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<{ dist: number } | null>(null);
  const spread = () => {
    const [a, b] = [...touches.current.values()];
    return { dist: Math.hypot(a.x - b.x, a.y - b.y), mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } };
  };

  const onPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.button !== 0) return;
    touches.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (touches.current.size === 2) {
      // A second finger: no more panning, and no click when they lift.
      drag.current = null;
      swallowClick.current = true;
      pinch.current = { dist: spread().dist };
      e.currentTarget.setPointerCapture(e.pointerId);
      return;
    }
    drag.current = { x: e.clientX, y: e.clientY, view, moved: false };
    swallowClick.current = false;
  };
  const onPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (touches.current.has(e.pointerId)) touches.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinch.current && touches.current.size === 2) {
      const { dist, mid } = spread();
      if (pinch.current.dist > 0 && dist > 0) zoomAt(dist / pinch.current.dist, toSheet(mid.x, mid.y));
      pinch.current.dist = dist;
      return;
    }
    const d = drag.current;
    const ctm = svgRef.current?.getScreenCTM();
    if (!d || !ctm) return;
    const dx = e.clientX - d.x;
    const dy = e.clientY - d.y;
    if (!d.moved && Math.hypot(dx, dy) < 4) return;
    if (!d.moved) {
      d.moved = true;
      e.currentTarget.setPointerCapture(e.pointerId);
    }
    // Screen pixels to sheet mm, at the scale the drag started with.
    setView({ ...d.view, x: d.view.x - dx / ctm.a, y: d.view.y - dy / ctm.d });
  };
  const onPointerUp = (e: React.PointerEvent<SVGSVGElement>) => {
    touches.current.delete(e.pointerId);
    if (touches.current.size < 2) pinch.current = null;
    if (drag.current?.moved) swallowClick.current = true;
    drag.current = null;
  };

  const zoomPct = Math.round((full.w / view.w) * 100);

  return createPortal(
    <div className="layout-zoom" role="dialog" aria-modal="true" aria-label={t("layout.title")}
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="layout-zoom-panel">
        <div className="layout-zoom-bar">
          <strong>{t("layout.title")}</strong>
          <span className="hint">{t("layout.zoomHint")}</span>
          <div className="layout-zoom-tools">
            <button onClick={() => zoomAt(1 / STEP)} title={t("layout.zoomOut")} aria-label={t("layout.zoomOut")}>−</button>
            <button className="layout-zoom-pct" onClick={() => setView(full)} title={t("layout.fit")}>{zoomPct}%</button>
            <button onClick={() => zoomAt(STEP)} title={t("layout.zoomIn")} aria-label={t("layout.zoomIn")}>+</button>
            <button onClick={() => setView(full)} title={t("layout.fit")} aria-label={t("layout.fit")}>⤢</button>
          </div>
          <button className="layout-zoom-close" onClick={onClose} title={t("layout.close")} aria-label={t("layout.close")}>✕</button>
        </div>
        <svg
          ref={svgRef}
          className={`layout-zoom-sheet ${drag.current?.moved ? "dragging" : ""}`}
          viewBox={`${view.x} ${view.y} ${view.w} ${view.h}`}
          preserveAspectRatio="xMidYMid meet"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          onClickCapture={(e) => {
            if (swallowClick.current) { e.stopPropagation(); swallowClick.current = false; }
          }}
          onDoubleClick={(e) => zoomAt(STEP, toSheet(e.clientX, e.clientY))}
        >
          <LayoutParts layout={layout} />
        </svg>
      </div>
    </div>,
    document.body,
  );
}
