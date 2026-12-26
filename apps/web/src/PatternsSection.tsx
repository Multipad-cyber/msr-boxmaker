// The patterns tool: fills walls with holes, from a pattern drawn here or a
// drawing of one's own, and the settings of each.

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  type BoxParams, type PatternArtwork, type PatternFill, type PatternId, type Vec2, PATTERNS,
  boxPanelGroups, canHavePattern, patternDef, patternSettings, patternWallIds, rng,
} from "@boxmaker/core";
import { useStore } from "./store";
import { useSolved } from "./hooks";
import { NumberField } from "./NumberField";
import { UploadChip } from "./artworkFile";
import { type MessageKey, panelLabel, useT } from "./i18n";

/** Half the width of the square of a pattern its thumbnail shows, mm. */
const THUMB = 30;
const ENGRAVED_TINT = "#a9c8ea";
/** The lattice weave from further off: close up, four of its bars round a square look like a swastika. */
const thumbHalf = (id: PatternId) => (id === "lattice" ? 3 * THUMB : THUMB);

/** Thumbnails drawn so far: each is drawn once, in its default settings, and kept. */
interface Thumb { holes: string; lines: string }
const THUMBS = new Map<PatternId, Thumb>();
const ART_THUMBS = new WeakMap<PatternArtwork, Thumb>();

function thumbPath(id: PatternId, artwork?: PatternArtwork): Thumb {
  const kept = artwork ? ART_THUMBS.get(artwork) : THUMBS.get(id);
  if (kept !== undefined) return kept;
  // Turned as a new fill of it starts out: drawn wider, so the turn leaves no bare corners.
  const turn = ((patternDef(id).rotation ?? 0) * Math.PI) / 180;
  const [c, sn] = [Math.cos(turn), Math.sin(turn)];
  const def = patternDef(id), context = () => ({ r: thumbHalf(id) * (def.fit ? 0.93 : turn ? 1.47 : 1.14), settings: patternSettings(id), random: rng(7), artwork });
  const path = (l: Vec2[]) => "M" + l.map(([x, y]) => `${(c * x - sn * y).toFixed(2)} ${(-(sn * x + c * y)).toFixed(2)}`).join("L");
  const d = {
    holes: def.draw(context()).flatMap((s) => [s.outer, ...s.holes]).map((l) => path(l) + "Z").join(""),
    lines: (def.engrave?.(context()) ?? []).map(path).join(""),
  };
  if (artwork) ART_THUMBS.set(artwork, d);
  else THUMBS.set(id, d);
  return d;
}

/**
 * A pattern's thumbnail, in its default settings: it does not follow the
 * sliders, which the box itself shows, so it is drawn only once.
 */
function PatternThumb({ id, artwork }: { id: PatternId; artwork?: PatternArtwork }) {
  const d = thumbPath(id, artwork);
  const h = thumbHalf(id);
  return (
    <svg viewBox={`${-h} ${-h} ${2 * h} ${2 * h}`} width="52" height="52" aria-hidden>
      {/* On blue: a pattern that is engraved as well as cut. */}
      <rect x={-h} y={-h} width={2 * h} height={2 * h} fill={d.lines ? ENGRAVED_TINT : "#e9cf9f"} />
      <path d={d.holes} fill="#fff" fillRule="evenodd" />
      {d.lines && <path d={d.lines} fill="none" stroke="#1e3a5f" strokeWidth={h / 25} />}
    </svg>
  );
}

/**
 * A setting's slider. It moves as dragged, but the box is only rebuilt once
 * the hand pauses: a fine pattern takes a moment to draw on every wall.
 */
function Slider({ label, value, min, max, step, unit, onChange, title }: {
  label: string; value: number; min: number; max: number; step: number; unit: string; onChange: (v: number) => void; title?: string;
}) {
  const [shown, setShown] = useState(value);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => { if (!timer.current) setShown(value); }, [value]);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  const drag = (v: number) => {
    setShown(v);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => { timer.current = null; onChange(v); }, 120);
  };
  return (
    <label className="row" title={title}>
      <span>{label}</span>
      <input type="range" min={min} max={max} step={step} value={shown} onChange={(e) => drag(+e.target.value)} />
      <NumberField value={shown} min={min} step={step} suffix={unit} width={80} onChange={(v) => onChange(Math.min(max, Math.max(min, v)))} />
    </label>
  );
}

/** The panels a pattern can go on, as the box has them: walls first, then lid, bottom and dividers. */
function usePatternPanels(params: BoxParams): string[] {
  const { parts } = useSolved();
  return useMemo(() => {
    // A bent strip takes a pattern on its flat faces, each a wall of its own.
    const can = new Set(parts.flatMap((q) => canHavePattern(q.panel) ? [q.panel.id] : (q.panel.faces ?? []).map((f) => f.panel.id)));
    const g = boxPanelGroups(params);
    const walls = patternWallIds(params);
    const order = [...walls, ...g.body.filter((id) => !walls.includes(id)), ...g.lid, ...g.dividers];
    return [...new Set(order)].filter((id) => can.has(id));
  }, [parts, params]);
}

function PatternEditor({ params, f }: { params: BoxParams; f: PatternFill }) {
  const { t } = useT();
  const { updatePattern, removePattern } = useStore.getState();
  const panels = usePatternPanels(params);
  const walls = patternWallIds(params);
  const def = patternDef(f.pattern);
  const s = patternSettings(f.pattern, f.settings[f.pattern]);
  const toggle = (id: string) =>
    updatePattern(f.id, { panels: f.panels.includes(id) ? f.panels.filter((x) => x !== id) : [...f.panels, id] });
  const allWalls = walls.every((w) => f.panels.includes(w));
  return (
    <div className="editor top-gap">
      <p className="mini">{t("patterns.panels")}</p>
      <div className="chips">
        <button className={`chip toggle${allWalls ? " on" : ""}`}
          onClick={() => updatePattern(f.id, { panels: allWalls ? f.panels.filter((x) => !walls.includes(x)) : [...new Set([...f.panels, ...walls])] })}>
          {t("patterns.allWalls")}
        </button>
        {panels.map((id) => {
          // A panel under another pattern says which: switching it on here moves it.
          const other = params.patterns.find((g) => g.id !== f.id && g.panels.includes(id));
          return (
            <button key={id} className={`chip toggle${f.panels.includes(id) ? " on" : ""}${other ? " taken" : ""}`} onClick={() => toggle(id)}
              title={other ? t("patterns.takenBy", { name: t(`patterns.name.${other.pattern}` as MessageKey) }) : undefined}>
              {panelLabel(t, params, id)}
            </button>
          );
        })}
      </div>

      {f.pattern === "artwork" && (
        <div className="top-gap">
          {f.artwork ? <p className="hint">{f.artwork.name}</p> : <p className="hint">{t("patterns.noArtwork")}</p>}
          <UploadChip label={t(f.artwork ? "patterns.replaceArtwork" : "patterns.upload")} onArtwork={(artwork) => updatePattern(f.id, { artwork })} />
        </div>
      )}

      <div className="top-gap">
        {def.settings.map((d) => d.options ? (
          <div key={d.key} className="row">
            <span>{t(`patterns.set.${d.key}` as MessageKey)}</span>
            <div className="segmented full">
              {d.options.map((o, i) => (
                <button key={o} className={s[d.key] === i ? "on" : ""} onClick={() => updatePattern(f.id, { settings: { [d.key]: i } })}>
                  {t(`patterns.opt.${d.key}.${o}` as MessageKey)}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <Slider key={d.key} label={t(`patterns.set.${d.key}` as MessageKey)} value={s[d.key]} min={d.min} max={d.max} step={d.step}
            unit={d.unit} onChange={(v) => updatePattern(f.id, { settings: { [d.key]: v } })} />
        ))}
        {!def.fit && <Slider label={t("patterns.rotation")} value={f.rotation} min={-180} max={180} step={1} unit="°"
          onChange={(rotation) => updatePattern(f.id, { rotation })} />}
        <Slider label={t("patterns.margin")} title={t("patterns.marginHint")} value={f.margin} min={1} max={30} step={0.5} unit="mm"
          onChange={(margin) => updatePattern(f.id, { margin })} />
        {!def.fit && <Slider label={t("patterns.corner")} title={t("patterns.cornerHint")} value={f.corner ?? 0} min={0} max={100} step={1} unit="mm"
          onChange={(corner) => updatePattern(f.id, { corner })} />}
        <Slider label={t("patterns.minHole")} value={f.minHole} min={0} max={10} step={0.5} unit="mm"
          onChange={(minHole) => updatePattern(f.id, { minHole })} />
      </div>

      {def.fit ? <p className="hint">{t("patterns.fitHint")}</p> : (
        <>
          <p className="mini">{t("patterns.edge")}</p>
          <div className="segmented full">
            {(["clip", "whole"] as const).map((e) => (
              <button key={e} className={f.edge === e ? "on" : ""} onClick={() => updatePattern(f.id, { edge: e })}>{t(`patterns.edge.${e}`)}</button>
            ))}
          </div>
        </>
      )}
      <div className="top-gap button-row">
        {!def.fit && <button className="secondary" onClick={() => updatePattern(f.id, { seed: f.seed + 1 })}>{t("patterns.shuffle")}</button>}
        <button className="danger" onClick={() => removePattern(f.id)}>{t("patterns.remove")}</button>
      </div>
    </div>
  );
}

export function PatternsSection({ params, Section }: { params: BoxParams; Section: (p: { hint?: string; children: ReactNode }) => ReactNode }) {
  const { t } = useT();
  const selected = useStore((s) => s.selected);
  const { addPattern, updatePattern, select } = useStore.getState();
  const f = params.patterns.find((x) => x.id === selected);
  // A wall picked (in the 3D view or the layout): the gallery puts a pattern on it alone.
  const fillable = usePatternPanels(params);
  const wall = !f && selected && fillable.includes(selected) ? selected : null;
  const only = wall ? [wall] : undefined;
  // With a pattern picked, the gallery changes it; without, it adds one.
  // Patterns already on the box are marked in the gallery; the one being changed stands out.
  const used = new Set(params.patterns.map((x) => x.pattern));
  const choose = (id: PatternId) => (f ? updatePattern(f.id, { pattern: id }) : addPattern(id, undefined, only));
  return (
    <Section hint={t("patterns.hint")}>
      <p className="mini">{f ? t("patterns.pattern") : wall ? t("patterns.addTo", { panel: panelLabel(t, params, wall) }) : t("patterns.add")}</p>
      <div className="pattern-grid">
        {PATTERNS.filter((d) => d.id !== "artwork").map((d) => (
          <button key={d.id} className={`pattern-tile${f?.pattern === d.id ? " on" : used.has(d.id) ? " used" : ""}`} onClick={() => choose(d.id)}
            title={t(`patterns.name.${d.id}` as MessageKey)}>
            <PatternThumb id={d.id} />
            <span>{t(`patterns.name.${d.id}` as MessageKey)}</span>
          </button>
        ))}
        {f?.artwork && (
          <button className={`pattern-tile${f.pattern === "artwork" ? " on" : ""}`} onClick={() => choose("artwork")}>
            <PatternThumb id="artwork" artwork={f.artwork} />
            <span>{t("patterns.name.artwork")}</span>
          </button>
        )}
      </div>
      <p className="hint pattern-key"><span style={{ background: ENGRAVED_TINT }} />{t("patterns.engravedKey")}</p>
      <div className="chips top-gap">
        <UploadChip label={t("patterns.upload")}
          onArtwork={(artwork) => (f ? updatePattern(f.id, { pattern: "artwork", artwork }) : addPattern("artwork", artwork, only))} />
      </div>

      {params.patterns.length > 0 && (
        <div className="panel-rows pattern-rows top-gap">
          {params.patterns.map((x) => (
            <div key={x.id} className={`panel-row ${selected === x.id ? "selected" : ""}`} onClick={() => select(x.id)}>
              <span className="panel-name">{t(`patterns.name.${x.pattern}` as MessageKey)}</span>
              <span className="hint">{x.panels.map((id) => panelLabel(t, params, id)).join(", ")}</span>
              <button className="icon" title={t("patterns.remove")}
                onClick={(e) => { e.stopPropagation(); useStore.getState().removePattern(x.id); }}>×</button>
            </div>
          ))}
        </div>
      )}
      {f && <PatternEditor params={params} f={f} />}
      {f && <button className="secondary top-gap" onClick={() => select(null)}>{t("patterns.add")}</button>}
    </Section>
  );
}
