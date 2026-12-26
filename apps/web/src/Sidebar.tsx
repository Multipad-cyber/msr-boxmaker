import { Suspense, useEffect, useMemo, useRef, useState, type DragEvent, type ReactNode } from "react";
import {
  type BoxParams, type BoxPanelId, type Divider, type LidStyle, type Opening, type OpeningShape,
  BOX_STYLES, LIGHTBURN_PALETTE, MAX_SIDES, MIN_SIDES, OPENING_SHAPES,
  boxPanelGroups, dividerGaps, innerSize, isBendId, isPolygonBox, isStadiumBox, isWallId,
  isBentBox, isRoundedBox, cornerRadiusOf, minTopRing, maxTopRing, topRingOf, maxCornerRadius, minCornerRadius, roundedWallLengthOf, panelThicknessKey,
  MAX_STAVES, MIN_STAVES, bendLength, isRoundBox, roundLayout, staveCount, woodOf, type Wood,
  BONE, CUT_STYLES, SLOT_STYLES, STYLE_INFO, type BendCuts, type CutShape, type CutStyle, type FlexPattern,
  bendCutLines, bendLinePositions, cutLength, cutShape, linePath, planFlex, spacingForLines, widthForCut,
  chestDoor, chestFits, chestLatches, chestLidZ, chestRing, isDoorLid, type HingeSide, type HingeStyle, lidWallIds, isGluedLid, isInsideLid, lidZ, rimLayers, isRailSlide, isSlidingLid,
  sandOverhang, slideFits, slideRails, slideRailsFit,
  slideGroove, stadiumStraight, stadiumWallLength, type SlideStyle,
  FANS, artworkLoops, clampOpening, openingFaceRect, openingRatio, oppositeWall,
  maxDividerHeight, maxOpeningWidthFor, maxSidesFor, MIN_DIVIDER_HEIGHT, MIN_OPENING_SIZE, openingSafeRect,
  outerApothem, outerSize, thicknessKey, wallIds, boxDividers, hasDividers, sameRun,
  bottomRaiseOf, brimOf, groovePegs, stackEdge, stackMinRaise, stacksBelow,
  DIVIDER_PRESETS, type DividerPreset, type Piece, innerRange, isPieceKey, pieceGaps, pieceOf, presetLines,
} from "@boxmaker/core";
import { type Tool, MATERIALS, TOOLS, loadCustomWood, materialColor, saveCustomWood, useStore } from "./store";
import { VersionNote } from "./version";
import { DIVIDER_MIME, MATERIAL_MIME, OPENING_MIME } from "./Viewport3D";
import { useSolved } from "./hooks";
import { NumberField } from "./NumberField";
import { UploadChip } from "./artworkFile";
import { type MessageKey, panelLabel, useT, useUnits, warningText } from "./i18n";
import { useDownload } from "./TopBar";
import { LazyEngraveSection } from "./engraveLazy";
import { loadEngrave } from "./engraveLoader";
import { type LayerColors, DEFAULT_LAYER_COLORS } from "@boxmaker/core";
import { BOX_KINDS, kindOf, minSidesOf, sidesFor } from "./boxKinds";
import { BoxGlyph } from "./BoxGlyph";
import { PatternsSection } from "./PatternsSection";
import { TestSection } from "./TestSection";

function Section({ title, children, hint, aside }: { title?: string; children: ReactNode; hint?: string; aside?: ReactNode }) {
  return (
    <section className="section">
      {title && <h2>{title}{aside && <span className="aside">{aside}</span>}</h2>}
      {hint && <p className="hint">{hint}</p>}
      {children}
    </section>
  );
}

/** Makes an element accept dropped materials. */
function useDropZone(ids: string[]) {
  const [over, setOver] = useState(false);
  return {
    over,
    props: {
      onDragOver: (e: DragEvent) => {
        if (!e.dataTransfer.types.includes(MATERIAL_MIME)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "copy";
        setOver(true);
      },
      onDragLeave: () => setOver(false),
      onDrop: (e: DragEvent) => {
        setOver(false);
        const t = parseFloat(e.dataTransfer.getData(MATERIAL_MIME));
        if (t > 0) { e.preventDefault(); useStore.getState().setThickness(ids, t); }
      },
    },
  };
}

// ---------------------------------------------------------------- box type

/** The box type on top, with arrows and a strip to click through the others. */
function KindCarousel() {
  const params = useStore((s) => s.geometry);
  const { t } = useT();
  const kind = kindOf(params);
  const i = BOX_KINDS.findIndex((k) => k.id === kind);
  const def = BOX_KINDS[i];
  const go = (step: number) => useStore.getState().chooseKind(BOX_KINDS[(i + step + BOX_KINDS.length) % BOX_KINDS.length].id);
  return (
    <section className="section carousel" aria-label={t("kind.title")}>
      <div className="carousel-main">
        <button className="carousel-arrow" aria-label={t("kind.prev")} onClick={() => go(-1)}>‹</button>
        <div className="carousel-current">
          <BoxGlyph kind={kind} sides={params.sides} lid={params.lid} slideStyle={params.slideStyle} size={120} />
          <strong>{t(def.name)}</strong>
          <span>{t(def.desc)}</span>
        </div>
        <button className="carousel-arrow" aria-label={t("kind.next")} onClick={() => go(1)}>›</button>
      </div>
      <div className="carousel-strip" role="radiogroup" aria-label={t("kind.title")}>
        {BOX_KINDS.map((k) => (
          <button key={k.id} role="radio" aria-checked={k.id === kind} title={t(k.name)}
            className={k.id === kind ? "on" : ""} onClick={() => useStore.getState().chooseKind(k.id)}>
            <BoxGlyph kind={k.id} sides={k.id === kind ? params.sides : undefined} size={36} />
          </button>
        ))}
      </div>
    </section>
  );
}

/**
 * Square corners, or the walls bent round them: the radius, and whether the
 * wall comes as one piece per corner or as one strip all round.
 */
function RoundedCornersSection() {
  const params = useStore((s) => s.geometry);
  const { set } = useStore.getState();
  const { t, num } = useT();
  const rounded = isRoundedBox(params);
  const radius = cornerRadiusOf(params);
  const most = maxCornerRadius(params);
  return (
    <Section>
      <p className="mini">{t("rounded.corners")}</p>
      <div className="segmented full">
        {(["sharp", "rounded"] as const).map((q) => (
          <button key={q} className={params.corners === q ? "on" : ""} onClick={() => set(
            // A hinge or a groove needs square corners: rounding them leaves the box open.
            q === "rounded" && (params.lid === "chest" || params.lid === "slide") ? { corners: q, lid: "none" } : { corners: q },
          )}>
            {t(q === "sharp" ? "rounded.sharp" : "rounded.rounded")}
          </button>
        ))}
      </div>
      {rounded && (
        <>
          <label className="row">
            <span>{t("rounded.radius")}</span>
            <NumberField value={radius} min={minCornerRadius(params)} step={1}
              onChange={(v) => set({ cornerRadius: Math.min(most, Math.max(minCornerRadius(params), v)) })} />
          </label>
          {params.cornerRadius > most + 1e-6 && <p className="hint">{t("rounded.radiusCap", { n: num(Math.round(most * 10) / 10) })}</p>}
          <p className="mini">{t("rounded.wall")}</p>
          <div className="segmented full">
            {(["corners", "strip"] as const).map((q) => (
              <button key={q} className={params.wallPieces === q ? "on" : ""} onClick={() => set({ wallPieces: q })}>
                {t(q === "corners" ? "rounded.pieces" : "rounded.strip")}
              </button>
            ))}
          </div>
          <p className="hint">
            {t(params.wallPieces === "strip" ? "rounded.stripHint" : "rounded.piecesHint", { n: num(Math.round(roundedWallLengthOf(params))) })}
          </p>
          <p className="hint">{t("rounded.limits")}</p>
        </>
      )}
    </Section>
  );
}

/** How the box is closed, in the same carousel as the shape: each option drawn
 * in the box's own shape, so you see the lid standing on the walls you have. */
function LidCarousel() {
  const params = useStore((s) => s.geometry);
  const { t } = useT();
  const kind = kindOf(params);
  // Not every top suits every shape: a groove needs straight walls to run
  // between, so a polygon or a box with bent ends is not offered one. A design
  // from an old link naming a top not on offer starts on the first one.
  // Rounded corners bend the walls, which leaves no straight corner for a
  // hinge or a groove: those tops go with them.
  const options = BOX_STYLES.filter((o) => !o.shapes || (o.shapes.includes(params.shape) && !isRoundedBox(params)));
  const i = Math.max(0, options.findIndex((o) => o.id === params.lid));
  const def = options[i];
  const go = (step: number) => useStore.getState().setLid(options[(i + step + options.length) % options.length].id);
  return (
    <section className="section carousel" aria-label={t("lid.title")}>
      <div className="carousel-main">
        <button className="carousel-arrow" aria-label={t("lid.prev")} onClick={() => go(-1)}>‹</button>
        <div className="carousel-current">
          <BoxGlyph kind={kind} sides={params.sides} lid={params.lid} slideStyle={params.slideStyle} size={120} />
          <strong>{t(`type.${def.id}.name`)}</strong>
          <span>{t(`type.${def.id}.desc`)}</span>
        </div>
        <button className="carousel-arrow" aria-label={t("lid.next")} onClick={() => go(1)}>›</button>
      </div>
      <div className="carousel-strip" role="radiogroup" aria-label={t("lid.title")}>
        {options.map((s) => (
          <button key={s.id} role="radio" aria-checked={s.id === params.lid} title={t(`type.${s.id}.name`)}
            className={s.id === params.lid ? "on" : ""} onClick={() => useStore.getState().setLid(s.id)}>
            <BoxGlyph kind={kind} sides={params.sides} lid={s.id} slideStyle={params.slideStyle} size={36} />
          </button>
        ))}
      </div>
    </section>
  );
}

// ---------------------------------------------------------------- panels

function MaterialChip({ thickness, label }: { thickness: number; label: string }) {
  const selected = useStore((s) => s.selected);
  const { t } = useT();
  return (
    <button
      className="chip"
      draggable
      title={selected ? t("material.chipSelected") : t("material.chip")}
      onDragStart={(e) => {
        e.dataTransfer.setData(MATERIAL_MIME, String(thickness));
        e.dataTransfer.effectAllowed = "copy";
      }}
      onClick={() => selected && useStore.getState().setThickness([selected], thickness)}
    >
      <span className="swatch" style={{ background: materialColor(thickness) }} />
      {label}
    </button>
  );
}


/** Whether the box has a wall cut flat and bent, so it carries bend cuts. */
const hasBendCuts = (p: BoxParams) => isBentBox(p) || (isRoundBox(p) && p.roundWall !== "staves");

/**
 * The bend cuts: worked out from the bend, the board and the wood, with one
 * knob for how much margin they keep; or set by hand, in mm. Under it, what
 * is cut and how tight a bend that holds.
 */
function BendCutsSection() {
  const params = useStore((s) => s.geometry);
  const { set } = useStore.getState();
  const { t, num } = useT();
  const { parts } = useSolved();
  const cuts = params.flex;
  const part = parts.find((q) => q.panel.flexPlan && q.panel.bend?.length);
  const plan = part?.panel.flexPlan;
  const r1 = (n: number) => Math.round(n * 10) / 10;
  const style = cuts.style, info = STYLE_INFO[style];
  const pattern = plan?.pattern;
  // The lines in one bend, as they are cut.
  const lines = plan?.stretch && part?.panel.bendCuts?.length ? bendLinePositions(...plan.stretch, plan.pattern).length : 0;
  // A pattern as the fields by hand take it; what a style does not use stays as it was.
  const asHand = (p: FlexPattern): Partial<BendCuts> => ({
    distance: r1(p.distance),
    ...(STYLE_INFO[p.style ?? "straight"].pieces ? { connection: r1(p.connection), width: p.width } : {}),
    ...(p.amount !== undefined ? { amount: r1(p.amount) } : {}),
    ...(p.hole !== undefined ? { hole: Math.round(p.hole * 20) / 20 } : {}),
  });
  // The shape goes back to the style's own proportions: whatever was set by hand was for another pattern.
  const ownShape: Record<keyof CutShape, undefined> = {
    exact: undefined, repeat: undefined, open: undefined, neck: undefined, count: undefined,
    long: undefined, reach: undefined, across: undefined, arm: undefined,
  };
  // By hand starts from what auto worked out, so switching changes nothing yet.
  const byHand = () => {
    if (cuts.mode !== "manual") set({ flex: { ...cuts, ...ownShape, mode: "manual", ...(plan ? asHand(plan.pattern) : {}) } });
  };
  // Another style, or holes, by hand starts from what auto would cut.
  const choose = (patch: Partial<BendCuts>) => {
    const next = { ...cuts, ...patch };
    if (cuts.mode === "auto" || !plan) return set({ flex: next });
    const auto = planFlex({ ...next, mode: "auto" }, woodOf(params), plan.radius, plan.thickness, plan.height);
    set({ flex: { ...next, ...(patch.style ? ownShape : {}), ...asHand(auto.pattern) } });
  };
  // Everything the style is drawn with, as it is cut now: what was not set by
  // hand shows the style's own proportions, what was set too far shows how far it went.
  const fields: { label: MessageKey; value: number; min: number; step: number; suffix?: string; title?: MessageKey; onChange: (v: number) => void }[] = [];
  if (cuts.mode === "manual" && plan && pattern) {
    const H = plan.height, shape = cutShape(pattern, H);
    const put = (patch: Partial<BendCuts>) => set({ flex: { ...cuts, ...patch } });
    const field = (label: MessageKey, value: number | undefined, min: number, step: number, onChange: (v: number) => void, suffix?: string, title?: MessageKey) => {
      if (value !== undefined) fields.push({ label, value, min, step, suffix, title, onChange });
    };
    const percent = (label: MessageKey, value: number | undefined, key: "open" | "neck") =>
      field(label, value && Math.round(value * 100), 10, 5, (v) => put({ [key]: v / 100 }), "%");
    if (plan.stretch) {
      const stretch = plan.stretch;
      const cutAt = (distance: number) => planFlex({ ...cuts, distance }, woodOf(params), plan.radius, plan.thickness, H).pattern;
      const spaced = (n: number) => spacingForLines(...stretch, cutAt, n);
      field("flex.lines", lines, 2, 1, (v) => {
        const want = Math.round(v), n = Math.max(2, want);
        // Lines that sway far come in even numbers only: one fewer means two fewer.
        const got = bendLinePositions(...stretch, cutAt(spaced(n))).length;
        put({ distance: spaced(want < lines && got >= lines ? Math.max(2, n - 1) : n) });
      }, "");
    }
    field("flex.distance", pattern.distance, style === "spiral" || style === "hex" ? 1 : 0.3, 0.1, (v) => put({ distance: v }));
    if (info.pieces) {
      const conn = pattern.connection, long = cutLength(pattern, H);
      field("flex.rows", plan.pieces, 1, 1, (v) => put({ exact: undefined, width: (H - conn) / Math.max(1, Math.min(Math.round(v), Math.floor((H - conn) / (2 * conn)))) }), "", "flex.rowsHint");
      field("flex.width", long, 1, 0.5, (v) => put({ exact: true, connection: conn, width: widthForCut(v, conn, H) }));
      // The cuts keep their length when the gap changes.
      field("flex.connection", conn, 0.3, 0.1, (v) => put({ exact: true, connection: v, width: widthForCut(long, v, H) }));
    }
    if (info.amount > 0)
      field(SLOT_STYLES.includes(style) ? "flex.amount.slot" : style === "arc" ? "flex.amount.arc" : "flex.amount.wave", pattern.amount, 0.1, 0.1, (v) => put({ amount: v }));
    field("flex.repeat", shape.repeat, 2, 0.5, (v) => put({ repeat: v }));
    percent("flex.open", shape.open, "open");
    if (style === "bone") field("flex.bulb", pattern.hole, 0.3, 0.05, (v) => put({ hole: v }));
    percent("flex.neck", shape.neck, "neck");
    field(style === "spiral" ? "flex.count.spiral" : "flex.count.hex", shape.count, style === "spiral" ? 2 : 1, 1, (v) => put({ count: Math.round(v) }), "");
    field("flex.long", shape.long, 1, 0.5, (v) => put({ long: v }));
    field("flex.reach", shape.reach, 0.1, 0.1, (v) => put({ reach: v }));
    field("flex.across", shape.across, 1, 0.1, (v) => put({ across: v }));
    field("flex.arm", shape.arm, 0.3, 0.05, (v) => put({ arm: v }));
    if (cuts.holes && info.holes) field("flex.hole", pattern.hole, 0.1, 0.05, (v) => put({ hole: v }));
  }
  const reshaped = cuts.mode === "manual" && (["count", "long", "reach", "across", "arm"] as const).some((k) => cuts[k] !== undefined);
  const amount = plan?.pattern.amount;
  const tight = plan ? plan.holds > plan.radius + 0.05 : false;
  const outer = outerSize(params);
  const k = woodOf(params).k;
  const wallLength = isRoundedBox(params) ? roundedWallLengthOf(params)
    : isStadiumBox(params) ? stadiumWallLength(outer, params.thickness.wall, k) : null;
  return (
    <Section>
      <p className="mini">{t("bend.title")}</p>
      <div className="cut-styles" role="radiogroup" aria-label={t("bend.title")}>
        {CUT_STYLES.map((s) => (
          <button key={s} role="radio" aria-checked={style === s} className={style === s ? "on" : ""} onClick={() => choose({ style: s })}>
            <CutStylePreview style={s} holes={cuts.holes} />
            <span>{t(`bend.style.${s}`)}</span>
          </button>
        ))}
      </div>
      {info.holes && (
        <label className="check">
          <input type="checkbox" checked={cuts.holes} onChange={(e) => choose({ holes: e.target.checked })} />
          <span>{t("bend.holes")}</span>
        </label>
      )}
      <div className="segmented full">
        <button className={cuts.mode === "auto" ? "on" : ""} onClick={() => set({ flex: { ...cuts, mode: "auto" } })}>{t("bend.auto")}</button>
        <button className={cuts.mode === "manual" ? "on" : ""} onClick={byHand}>{t("bend.manual")}</button>
      </div>
      {cuts.mode === "auto" ? (
        <>
          <input className="full-range" type="range" min={1} max={3} step={0.1} value={cuts.margin} aria-label={t("bend.title")}
            onChange={(e) => set({ flex: { ...cuts, margin: +e.target.value } })} />
          <div className="range-ends"><span>{t("bend.stiffer")}</span><span>{t("bend.easier")}</span></div>
        </>
      ) : (
        <>
          {fields.map((f) => (
            <label key={f.label} className="row" title={f.title && t(f.title)}>
              <span>{t(f.label)}</span>
              <span className="grow" />
              <NumberField value={f.value} min={f.min} step={f.step} suffix={f.suffix} width={104} onChange={f.onChange} />
            </label>
          ))}
          <button className="link" onClick={() => choose({ style })}>{t("flex.fromAuto")}</button>
        </>
      )}
      {plan && (
        <>
          <p className="hint">
            {style === "spiral"
              ? t("bend.pattern.spiral", { n: lines, s: num(r1(plan.pattern.distance)), d: num(r1(cutShape(plan.pattern, plan.height).across!)), m: plan.pieces })
              : style === "hex"
                ? t("bend.pattern.hex", { n: lines, s: num(r1(plan.pattern.distance)), w: num(r1(plan.pattern.width)) })
                : t("bend.pattern", { n: lines, s: num(r1(plan.pattern.distance)), w: num(r1(cutLength(plan.pattern, plan.height))) })}
            {amount !== undefined && " " + t(SLOT_STYLES.includes(style) ? "bend.pattern.slot" : style === "arc" ? "bend.pattern.bow" : "bend.pattern.sway", { a: num(r1(amount)) })}
            {plan.pattern.hole !== undefined && " " + t(style === "bone" ? "bend.pattern.bulbs" : "bend.pattern.holes", { d: num(Math.round(plan.pattern.hole * 100) / 100) })}
          </p>
          <p className={tight ? "hint warn" : "hint"}>
            {t(tight ? "bend.tight" : "bend.holds", { h: num(Math.ceil(plan.holds)), r: num(r1(plan.radius)) })}
          </p>
        </>
      )}
      {reshaped && <p className="hint">{t("flex.reshaped")}</p>}
      {info.rated === "simulated" && <p className="hint">{t("bend.style.spiral.hint")}</p>}
      {info.rated === "estimate" && <p className="hint">{t("bend.rated.estimate")}</p>}
      {cuts.holes && info.holes && <p className="hint">{t("bend.holes.hint")}</p>}
      <p className="hint">{t(cuts.mode === "auto" ? "bend.autoHint" : style === "spiral" ? "flex.hint.spiral" : "flex.hint")}</p>
      {wallLength !== null && <p className="hint">{t("flex.wallLength", { n: num(Math.round(wallLength)) })}</p>}
    </Section>
  );
}

/**
 * A small picture of a cut style, drawn by the same code that cuts it: a
 * square of strip 28 mm across with lines 4 mm apart, its edges faint.
 */
function CutStylePreview({ style, holes }: { style: CutStyle; holes: boolean }) {
  const paths = useMemo(() => {
    const S = 4, info = STYLE_INFO[style];
    const pattern: FlexPattern = {
      distance: S, connection: 2.5, width: 12, style,
      ...(info.amount > 0 ? { amount: info.amount * S } : {}),
      ...(style === "bone" ? { hole: BONE.bulb * S } : holes && info.holes ? { hole: 1.1 } : {}),
    };
    return bendCutLines(0, PREVIEW, 0, PREVIEW, pattern).map(linePath);
  }, [style, holes]);
  return (
    <svg viewBox={`-1 -1 ${PREVIEW + 2} ${PREVIEW + 2}`} aria-hidden>
      <rect className="edge" x={0} y={0} width={PREVIEW} height={PREVIEW} />
      {paths.map((d, i) => <path key={i} d={d} />)}
    </svg>
  );
}
const PREVIEW = 28;

/**
 * The wood the box is cut from, for how its walls bend: one measured with the
 * test strips, or one described by its stiffness and K-factor. A custom wood
 * is remembered in the browser for the next design.
 */
function WoodSection() {
  const params = useStore((s) => s.geometry);
  const { set } = useStore.getState();
  const { t } = useT();
  const w = params.wood;
  const custom = w.preset === "custom" ? w : null;
  const setCustom = (patch: Partial<Wood>) => {
    const next: Wood = { ...(custom ? { k: custom.k, stiffness: custom.stiffness } : loadCustomWood()), ...patch };
    saveCustomWood(next);
    set({ wood: { preset: "custom", k: next.k, stiffness: next.stiffness } });
  };
  return (
    <Section title={t("wood.title")}>
      <div className="segmented full">
        <button className={w.preset === "poplar" ? "on" : ""} onClick={() => set({ wood: { preset: "poplar" } })}>{t("wood.poplar")}</button>
        <button className={custom ? "on" : ""} onClick={() => setCustom({})}>{t("wood.custom")}</button>
      </div>
      {custom && (
        <>
          <label className="row">
            <span>{t("wood.stiffness")}</span>
            <input type="range" min={0.5} max={3} step={0.05} value={custom.stiffness}
              onChange={(e) => setCustom({ stiffness: +e.target.value })} />
            <NumberField value={custom.stiffness} min={0.1} step={0.05} suffix="" width={70}
              onChange={(v) => setCustom({ stiffness: Math.min(10, Math.max(0.1, v)) })} />
          </label>
          <label className="row">
            <span>{t("flex.k")}</span>
            <span className="grow" />
            <NumberField value={custom.k} min={0} step={0.01} suffix="" width={92}
              onChange={(v) => setCustom({ k: Math.min(1, Math.max(0, v)) })} />
          </label>
        </>
      )}
      <p className="hint">{t(custom ? "wood.customHint" : "wood.poplarHint")}</p>
    </Section>
  );
}

/** One click to cut the whole box from one board. */
function AllThicknessSection() {
  const params = useStore((s) => s.params);
  const { t, num } = useT();
  const { setAllThickness } = useStore.getState();
  // What every part of the box as it stands is in, if they are all the same.
  const groups = boxPanelGroups(params);
  const ids = [...groups.body, ...groups.lid, ...groups.trim];
  const used = [
    ...ids.map((id) => params.thickness[panelThicknessKey(params, id)]),
    ...boxDividers(params).map((d) => d.thickness),
  ];
  const same = used.length > 0 && used.every((v) => Math.abs(v - used[0]) < 1e-9) ? used[0] : null;
  return (
    <Section title={t("material.allTitle")}>
      <div className="segmented full">
        {MATERIALS.map((m) => (
          <button key={m.thickness} className={same !== null && Math.abs(same - m.thickness) < 1e-9 ? "on" : ""}
            onClick={() => setAllThickness(m.thickness)}>
            {m.label}
          </button>
        ))}
      </div>
      <label className="row">
        <span>{t("material.allOther")}</span>
        <NumberField value={same ?? params.thickness.wall} min={0.5} step={0.5} onChange={(v) => setAllThickness(Math.max(0.5, v))} />
      </label>
      <p className="hint">{same !== null ? t("material.allSame", { n: num(same) }) : t("material.allMixed")}</p>
    </Section>
  );
}

function PanelRow({ id, name, thickness, children }: { id: string; name: string; thickness: number; children?: ReactNode }) {
  const selected = useStore((s) => s.selected === id);
  const hovered = useStore((s) => s.hovered === id);
  const { over, props } = useDropZone([id]);
  return (
    <div
      className={`panel-row ${selected ? "selected" : ""} ${hovered ? "hovered" : ""} ${over ? "drop" : ""}`}
      onClick={() => useStore.getState().select(id)}
      onMouseEnter={() => useStore.getState().hover(id)}
      onMouseLeave={() => useStore.getState().hover(null)}
      {...props}
    >
      <span className="swatch big" style={{ background: materialColor(thickness) }} />
      <span className="panel-name">{name}</span>
      {children}
      <NumberField value={thickness} min={0.5} step={0.5} width={84} onChange={(v) => useStore.getState().setThickness([id], v)} />
    </div>
  );
}

function GroupDrop({ ids, label }: { ids: string[]; label: string }) {
  const { over, props } = useDropZone(ids);
  return <div className={`group-drop ${over ? "drop" : ""}`} {...props}>{label}</div>;
}

// ---------------------------------------------------------------- openings

/** What a finger gets hold of to pull a sliding lid out. */
const PULLS = ["slot", "notch", "tab", "none"] as const;
// A groove a laser can cut is built up out of boards: two rails jointed into the
// walls, or liners glued inside them.
const SLIDE_STYLES: SlideStyle[] = ["rails", "groove"];

/** One decimal place: enough to nudge a bend cut with, not more. */
const round1 = (n: number) => Math.round(n * 10) / 10;

/** The panels an opening can go in, as the box has them: walls first. */
const openingPanels = (p: BoxParams): string[] => {
  const g = boxPanelGroups(p), walls: string[] = wallIds(p);
  return [...new Set([...walls, ...g.body, ...g.lid, ...g.dividers])].filter((id) => openingSafeRect(p, id));
};

/** Where an opening goes when no place is given: the panel picked, or the first wall. */
const openingHome = () => {
  const { params, selected } = useStore.getState();
  const all = openingPanels(params);
  return selected && all.includes(selected) ? selected : all[0];
};

/** A shape chip dropped onto a panel cuts that shape out of it. */
function OpeningChip({ shape }: { shape: OpeningShape }) {
  const { t } = useT();
  return (
    <button
      className="chip"
      draggable
      title={t("openings.chip")}
      onDragStart={(e) => {
        e.dataTransfer.setData(OPENING_MIME, shape);
        e.dataTransfer.effectAllowed = "copy";
      }}
      onClick={() => useStore.getState().addOpening(shape, openingHome())}
    >
      <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden>
        {shape === "slot" && <rect x="2" y="7" width="16" height="6" rx="3" fill="currentColor" />}
        {shape === "oval" && <ellipse cx="10" cy="10" rx="8" ry="5" fill="currentColor" />}
        {shape === "round" && <circle cx="10" cy="10" r="6.5" fill="currentColor" />}
        {shape === "square" && <rect x="2" y="4.5" width="16" height="11" fill="currentColor" />}
        {shape === "fan" && (
          <g fill="none" stroke="currentColor" strokeWidth="1.6">
            <rect x="2" y="2" width="16" height="16" rx="2" />
            <circle cx="10" cy="10" r="5.6" strokeDasharray="6.8 2" /><circle cx="10" cy="10" r="2.4" />
          </g>
        )}
      </svg>
      {t(`openings.shape.${shape}` as MessageKey)}
    </button>
  );
}

/** Size and pairing of the selected opening. */
function OpeningEditor({ params, o }: { params: BoxParams; o: Opening }) {
  const { updateOpening, removeOpening } = useStore.getState();
  const { t, num } = useT();
  const ratio = openingRatio(o);
  const max = maxOpeningWidthFor(params, o);
  // Where it sits, from the wall's own corner: the face's left and bottom edge.
  const face = openingFaceRect(params, o.panel);
  const room = openingSafeRect(params, o.panel);
  // As cut: a fan the box has become too small for gives way to a smaller one.
  const cut = clampOpening(params, o);
  /** Puts the opening back in the middle of its panel, side to side. */
  const centre = () => {
    if (room) updateOpening(o.id, { center: [(room.x0 + room.x1) / 2, o.center[1]] });
  };
  const moveTo = (panel: string) => {
    const r = openingSafeRect(params, panel);
    if (r) updateOpening(o.id, { panel, center: [(r.x0 + r.x1) / 2, (r.y0 + r.y1) / 2] });
  };
  return (
    <div className="divider-details">
      <label className="row">
        <span>{t("openings.panel")}</span>
        <select value={o.panel} onChange={(e) => moveTo(e.target.value)}>
          {openingPanels(params).map((id) => <option key={id} value={id}>{panelLabel(t, params, id)}</option>)}
        </select>
      </label>
      {o.shape === "fan" ? (
        <>
          <div className="row">
            <span>{t("openings.fanSize")}</span>
            <select value={o.width} onChange={(e) => updateOpening(o.id, { width: +e.target.value })}>
              {FANS.map((f) => (
                <option key={f.size} value={f.size} disabled={!room || f.size > Math.min(room.x1 - room.x0, room.y1 - room.y0)}>{f.size} mm</option>
              ))}
            </select>
          </div>
          {cut?.width !== o.width && <p className="hint warn">{t("openings.fanRoom", { size: cut?.width ?? 0 })}</p>}
          <div className="segmented full">
            {[false, true].map((open) => (
              <button key={String(open)} className={!!o.fanOpen === open ? "on" : ""} onClick={() => updateOpening(o.id, { fanOpen: open })}>
                {t(open ? "openings.fanOpen" : "openings.fanGrille")}
              </button>
            ))}
          </div>
          <p className="hint">{t("openings.fanHint", { d: num(FANS.find((f) => f.size === o.width)?.screws ?? 0), h: num(FANS.find((f) => f.size === o.width)?.hole ?? 0) })}</p>
        </>
      ) : (
        <>
          {o.artwork && <p className="hint">{o.artwork.name}</p>}
          <label className="row">
            <span>{t(o.shape === "round" ? "openings.diameter" : "openings.width")}</span>
            <NumberField value={round1(o.width)} min={o.artwork ? 2 : MIN_OPENING_SIZE} onChange={(v) => updateOpening(o.id, { width: v })} />
          </label>
          {o.shape !== "round" && (
            <label className="row">
              <span>{t("openings.height")}</span>
              <NumberField value={round1(o.height)} min={o.artwork ? 2 : MIN_OPENING_SIZE}
                onChange={(v) => updateOpening(o.id, ratio === null ? { height: v } : { width: v / ratio })} />
            </label>
          )}
        </>
      )}
      {o.shape === "slot" && (
        <label className="row">
          <span>{t("openings.radius")}</span>
          <NumberField value={o.radius} min={0} onChange={(v) => updateOpening(o.id, { radius: v })} />
        </label>
      )}
      {face && (
        <>
          <label className="row">
            <span>{t("openings.fromLeft")}</span>
            <NumberField value={round1(o.center[0] - face.x0)} min={0} step={0.5}
              onChange={(v) => updateOpening(o.id, { center: [face.x0 + v, o.center[1]] })} />
          </label>
          <label className="row">
            <span>{t("openings.fromBottom")}</span>
            <NumberField value={round1(o.center[1] - face.y0)} min={0} step={0.5}
              onChange={(v) => updateOpening(o.id, { center: [o.center[0], face.y0 + v] })} />
          </label>
          <p className="hint">{t("openings.positionHint")}</p>
        </>
      )}
      {oppositeWall(params, o.panel) && (
        <label className="check inline">
          <input type="checkbox" checked={o.pair} onChange={(e) => updateOpening(o.id, { pair: e.target.checked })} />
          {t("openings.pair")}
        </label>
      )}
      <p className="hint">{t("openings.maxWidth", { max: num(Math.floor(max)) })}</p>
      <button className="secondary" onClick={centre}>{t("openings.centre")}</button>
      <button className="danger" onClick={() => removeOpening(o.id)}>{t("openings.remove")}</button>
    </div>
  );
}

function OpeningsSection({ params }: { params: BoxParams }) {
  const selected = useStore((s) => s.selected);
  const { t } = useT();
  const [noHoles, setNoHoles] = useState(false);
  // One in a divider that has since gone is not shown.
  const there = params.openings.filter((x) => openingSafeRect(params, x.panel));
  const o = there.find((x) => x.id === selected);
  return (
    <Section hint={t("openings.hint")}>
      <div className="chips">
        {OPENING_SHAPES.map((s) => <OpeningChip key={s.id} shape={s.id} />)}
        <UploadChip label={t("patterns.upload")} hint={t("openings.uploadHint")} onArtwork={(art) => {
          const holes = artworkLoops(art).length > 0;
          setNoHoles(!holes);
          if (holes) useStore.getState().addOpening("artwork", openingHome(), undefined, art);
        }} />
      </div>
      {noHoles && <p className="hint warn">{t("openings.noHoles")}</p>}
      {there.length > 0 && (
        <div className="panel-rows top-gap">
          {there.map((x) => (
            <div
              key={x.id}
              className={`panel-row ${selected === x.id ? "selected" : ""}`}
              onClick={() => useStore.getState().select(x.id)}
            >
              <span className="panel-name">{t(`openings.shape.${x.shape}` as MessageKey)}</span>
              <span className="hint">{panelLabel(t, params, x.panel)}{x.pair && oppositeWall(params, x.panel) ? ` + ${t("openings.mate")}` : ""}</span>
              <button className="icon" title={t("openings.remove")} onClick={(e) => { e.stopPropagation(); useStore.getState().removeOpening(x.id); }}>×</button>
            </div>
          ))}
        </div>
      )}
      {o && <OpeningEditor params={params} o={o} />}
    </Section>
  );
}

// ---------------------------------------------------------------- dividers

function DividerChip({ axis, polygon }: { axis: "x" | "y"; polygon?: number }) {
  const { t } = useT();
  // A polygon's divider is one chip: where it is dropped says which walls it
  // runs between. Drawn as the polygon split down the middle.
  if (polygon) {
    const pts = Array.from({ length: polygon }, (_, k) => {
      const a = -Math.PI / 2 + Math.PI / polygon + (2 * Math.PI * k) / polygon;
      return `${10 + 8 * Math.cos(a)},${10 + 8 * Math.sin(a)}`;
    }).join(" ");
    return (
      <button
        className="chip divider-chip"
        draggable
        title={t("dividers.chipPolygon")}
        onDragStart={(e) => {
          e.dataTransfer.setData(DIVIDER_MIME.x, "x");
          e.dataTransfer.effectAllowed = "copy";
        }}
        onClick={() => useStore.getState().addDivider("x")}
      >
        <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden>
          <polygon points={pts} fill="none" stroke="currentColor" strokeWidth="1.6" />
          <rect x="9" y="2" width="2" height="16" fill="currentColor" />
        </svg>
        {t("dividers.add")}
      </button>
    );
  }
  return (
    <button
      className="chip divider-chip"
      draggable
      title={t("dividers.chip")}
      onDragStart={(e) => {
        e.dataTransfer.setData(DIVIDER_MIME[axis], axis);
        e.dataTransfer.effectAllowed = "copy";
      }}
      onClick={() => useStore.getState().addDivider(axis)}
    >
      <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden>
        <rect x="2" y="2" width="16" height="16" rx="2" fill="none" stroke="currentColor" strokeWidth="1.6" />
        {axis === "x" ? <rect x="9" y="2" width="2" height="16" fill="currentColor" /> : <rect x="2" y="9" width="16" height="2" fill="currentColor" />}
      </svg>
      {t(axis === "x" ? "dividers.splitWidth" : "dividers.splitDepth")}
    </button>
  );
}

/** Per divider: where it stands. The height is shared, so it lives below. */
function DividerDetails({ params, d }: { params: BoxParams; d: Divider }) {
  const { updateDivider, removeDivider } = useStore.getState();
  const { t, num } = useT();
  const [a, b] = dividerGaps(params, d);
  const polygon = params.shape === "polygon" && d.pair != null;
  const pairs = params.sides / 2;
  const wall = (d.pair ?? 0) % pairs + 1;
  return (
    <div className="divider-details">
      {polygon && (
        <div className="row">
          <span>{t("dividers.runs", { a: wall, b: wall + pairs })}</span>
          <button className="secondary" onClick={() => updateDivider(d.id, { pair: wall % pairs })}>{t("dividers.turn")}</button>
        </div>
      )}
      <label className="row">
        <span>{t("dividers.position")}</span>
        <NumberField value={d.position} min={0} onChange={(v) => updateDivider(d.id, { position: v })} />
      </label>
      <p className="hint">{polygon
        ? t("dividers.positionHintPolygon", { w: wall, a: num(a), b: num(b) })
        : t(d.axis === "x" ? "dividers.positionHintX" : "dividers.positionHintY", { a: num(a), b: num(b) })}</p>
      <button className="danger" onClick={() => removeDivider(d.id)}>{t("dividers.removeDivider")}</button>
    </div>
  );
}

/**
 * The preset layouts, each drawn as it would split this box: the inside to
 * scale, its dividers as lines.
 */
function DividerPresets({ params }: { params: BoxParams }) {
  const { t } = useT();
  const [W, D] = (["x", "y"] as const).map((a) => { const [s, e] = innerRange(params, a); return e - s; });
  // The longer side fills the picture; the box is seen from above, front at the bottom.
  const k = 26 / Math.max(W, D, 1), w = W * k, h = D * k;
  const x0 = (28 - w) / 2, y0 = (28 - h) / 2;
  const pictures = useMemo(() => DIVIDER_PRESETS.map((preset) => presetLines(params, preset).map((l) => {
    const [a, b] = [l.from, l.to];
    return l.axis === "x"
      ? `M${x0 + l.at * w} ${y0 + h - a * h}V${y0 + h - b * h}`
      : `M${x0 + a * w} ${y0 + h - l.at * h}H${x0 + b * w}`;
  })), [params, w, h, x0, y0]);
  return (
    <>
      <p className="mini">{t("dividers.layouts")}</p>
      <div className="cut-styles divider-presets">
        {DIVIDER_PRESETS.map((preset, i) => (
          <button key={preset} type="button" onClick={() => useStore.getState().applyDividerPreset(preset)}>
            <svg viewBox="-1 -1 30 30" aria-hidden>
              <rect className="edge box" x={x0} y={y0} width={w} height={h} />
              {pictures[i].map((d, j) => <path key={j} d={d} />)}
            </svg>
            {t(`dividers.preset.${preset}` as MessageKey)}
          </button>
        ))}
      </div>
    </>
  );
}

/** The selected piece of a divider: where it stands, what is beside it, and taking it out. */
function PieceDetails({ params, piece }: { params: BoxParams; piece: Piece }) {
  const { movePiece, removePiece, removeDivider, evenOutPiece } = useStore.getState();
  const { t, num } = useT();
  const [a, b] = pieceGaps(params, piece);
  const round = (v: number) => Math.round(v * 10) / 10;
  return (
    <div className="divider-details">
      <p className="mini">{t("dividers.piece", { name: panelLabel(t, params, piece.run) })}</p>
      <label className="row">
        <span>{t("dividers.position")}</span>
        <NumberField value={round(piece.position)} min={0} onChange={(v) => movePiece(piece.key, v)} />
      </label>
      <p className="hint">{t(piece.axis === "x" ? "dividers.positionHintX" : "dividers.positionHintY", { a: num(round(a)), b: num(round(b)) })}</p>
      <div className="button-row">
        <button className="secondary" onClick={() => evenOutPiece(piece.key)}>{t(piece.axis === "x" ? "dividers.evenRow" : "dividers.evenColumn")}</button>
      </div>
      <div className="button-row">
        <button className="danger" onClick={() => removePiece(piece.key)}>{t("dividers.removePiece")}</button>
        <button className="danger" onClick={() => removeDivider(piece.run)}>{t("dividers.removeBoard")}</button>
      </div>
    </div>
  );
}

/** Every divider has the same height, so one field sets them all. */
function DividerHeight({ params }: { params: BoxParams }) {
  const { setDividerHeight } = useStore.getState();
  const { t } = useT();
  const full = params.dividerHeight == null;
  return (
    <label className="row top-gap">
      <span>{t("dividers.heightAll")}</span>
      <label className="check inline">
        <input
          type="checkbox" checked={full}
          onChange={(e) => setDividerHeight(e.target.checked ? null : Math.round(maxDividerHeight(params) * 0.6))}
        />
        {t("dividers.full")}
      </label>
      {!full && <NumberField value={params.dividerHeight!} min={MIN_DIVIDER_HEIGHT} onChange={setDividerHeight} />}
    </label>
  );
}

// ---------------------------------------------------------------- engravings

/** Always-present part of the engravings section; the rest loads on demand. */
function EngravingsSection() {
  const { t } = useT();
  const active = useStore((s) => s.engraveActive);
  const onFile = async (file: File | undefined) => {
    if (!file) return;
    useStore.getState().setEngraveActive(true);
    const [text, m] = await Promise.all([file.text(), loadEngrave()]);
    m.addSvgEngraving(text, file.name);
  };
  return (
    <Section hint={t("engrave.hint")}>
      <label className="chip file-chip">
        <input type="file" accept=".svg,image/svg+xml" onChange={(e) => { void onFile(e.target.files?.[0]); e.target.value = ""; }} />
        <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden>
          <path d="M4 15 L8 8 L11 12 L13 9 L16 15 Z" fill="currentColor" />
          <rect x="2" y="2" width="16" height="16" rx="2" fill="none" stroke="currentColor" strokeWidth="1.6" />
        </svg>
        {t("engrave.add")}
      </label>
      {active && (
        <Suspense fallback={<p className="hint">{t("engrave.loading")}</p>}>
          <LazyEngraveSection />
        </Suspense>
      )}
    </Section>
  );
}

function LayerColorRow({ layer }: { layer: keyof LayerColors }) {
  const { t } = useT();
  const color = useStore((s) => s.layerColors[layer]);
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("pointerdown", close); document.removeEventListener("keydown", esc); };
  }, [open]);
  const current = LIGHTBURN_PALETTE.find((c) => c.hex === color);
  const tip = (c: (typeof LIGHTBURN_PALETTE)[number]) => (c.tool ? `${c.id} · ${t("layers.tool")}` : c.id);
  return (
    <div className="color-row" ref={ref}>
      <button type="button" className="swatch-button" aria-expanded={open} title={current ? tip(current) : color} onClick={() => setOpen(!open)}>
        <span className="swatch" style={{ background: color }} />
        <span className="swatch-id">{current?.id ?? "?"}</span>
      </button>
      <span>{t(`layers.${layer}`)}</span>
      {open && (
        <div className="palette-pop" role="listbox">
          {LIGHTBURN_PALETTE.map((c) => (
            <button key={c.id} type="button" role="option" aria-selected={c.hex === color} title={tip(c)}
              className={`palette-cell${c.tool ? " tool" : ""}${c.hex === color ? " on" : ""}`}
              style={{ background: c.hex }}
              onClick={() => { useStore.getState().setLayerColor(layer, c.hex); setOpen(false); }}>
              {c.tool ? c.id : null}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** How far the fingers reach past the next board when sanded off, mm: enough to take the burn marks away. */
const DEFAULT_SAND = 1;

// ---------------------------------------------------------------- bottom

type BottomFit = "flush" | "brim" | "raised";

/** Default reach past the walls, and default rise into them, mm. */
const DEFAULT_BRIM = 3;
const DEFAULT_RAISE = 15;

/**
 * How the bottom meets the walls: flush with their lower edge, reaching past
 * them all round, or raised up inside them, the walls standing below it.
 */
function BottomSection() {
  const params = useStore((s) => s.geometry);
  const { set } = useStore.getState();
  const { t, num } = useT();
  const fit: BottomFit = bottomRaiseOf(params) > 0 || params.bottomRaise > 0 ? "raised" : brimOf(params) > 0 ? "brim" : "flush";
  // A recess for stacking needs the bottom up over it: flush or reaching
  // past, the box stands flat, and the recess goes.
  const choose = (q: BottomFit) => set(
    q === "flush" ? { brim: 0, bottomRaise: 0, stackBelow: false }
      : q === "brim" ? { brim: params.brim > 0 ? params.brim : DEFAULT_BRIM, bottomRaise: 0, stackBelow: false }
        : { brim: 0, bottomRaise: params.bottomRaise > 0 ? params.bottomRaise : DEFAULT_RAISE },
  );
  const raise = bottomRaiseOf(params);
  const bent = isBentBox(params);
  const least = stacksBelow(params) ? stackMinRaise(params) : 1;
  // A round box's wall always stands on its bottom disc.
  if (isRoundBox(params)) return <Section><p className="hint first">{t(params.roundWall === "staves" ? "round.bottomStaves" : "round.bottomFlex")}</p></Section>;
  return (
    <Section>
      <div className="segmented full">
        {(["flush", "brim", "raised"] as const).map((q) => (
          <button key={q} className={fit === q ? "on" : ""} onClick={() => choose(q)}>{t(`bottom.${q}`)}</button>
        ))}
      </div>
      {fit === "brim" && (
        <label className="row">
          <span>{t("box.brimWidth")}</span>
          <NumberField value={params.brim} min={0.5} step={0.5} onChange={(v) => set({ brim: Math.max(0.5, v) })} />
        </label>
      )}
      {fit === "raised" && (
        <label className="row">
          <span>{t("bottom.raise")}</span>
          <NumberField value={Math.max(params.bottomRaise, least)} min={least} step={1} onChange={(v) => set({ bottomRaise: Math.max(least, v) })} />
        </label>
      )}
      {fit === "raised" && raise < Math.max(params.bottomRaise, least) - 1e-6 && <p className="hint">{t("bottom.raiseCap", { n: num(raise) })}</p>}
      <p className="hint">
        {fit === "flush" ? t("bottom.flushHint")
          : fit === "brim" ? t("bottom.brimHint")
            : t("bottom.raisedHint", { n: num(raise), h: num(innerSize(params).height) })}
      </p>
      {fit === "raised" && raise < 2 * params.thickness.bottom && <p className="hint">{t("bottom.raiseThin")}</p>}
      {!bent && (
        <>
          <label className="check">
            <input type="checkbox" checked={params.stackBelow} onChange={(e) => set({ stackBelow: e.target.checked })} />
            <span>{t("stack.below")}</span>
          </label>
          {params.stackBelow && (
            <>
              <p className="hint">{t("stack.belowHint", { n: num(stackMinRaise(params)) })}</p>
              <StackSettings />
            </>
          )}
        </>
      )}
    </Section>
  );
}

/**
 * The bump's sizes, shared by the recess under a box and the bump on its rim,
 * so boxes made from one design always fit on each other.
 */
function StackSettings() {
  const params = useStore((s) => s.geometry);
  const { set } = useStore.getState();
  const { t } = useT();
  const e = stackEdge(params);
  return (
    <>
      <label className="row">
        <span>{t("stack.height")}</span>
        <NumberField value={e.height} min={1} step={0.5} onChange={(v) => set({ stackHeight: Math.max(1, v) })} />
      </label>
      <label className="row">
        <span>{t("stack.length")}</span>
        <NumberField value={Math.round(e.length * 100)} min={20} step={5} suffix="%" onChange={(v) => set({ stackLength: Math.min(0.8, Math.max(0.2, v / 100)) })} />
      </label>
      <label className="row">
        <span>{t("stack.play")}</span>
        <NumberField value={e.play} min={0} step={0.1} onChange={(v) => set({ stackPlay: Math.max(0, v) })} />
      </label>
      <p className="hint">{t("stack.sharedHint")}</p>
    </>
  );
}

// ---------------------------------------------------------------- rail

/** Line icons for the rail, drawn on a 24 px grid. */
const TOOL_ICONS: Record<Tool, string> = {
  shape: "M12 3l8 4.5v9L12 21l-8-4.5v-9zM4 7.5l8 4.5 8-4.5M12 12v9",
  lid: "M3 6h18v3H3zM9 6V4.5h6V6M5 9v10h14V9",
  bottom: "M5 4v16M19 4v16M5 14h14M3 20h4M17 20h4",
  size: "M3 8h18v8H3zM7 8v4M11 8v3M15 8v4M19 8v3",
  material: "M12 4l9 4.5-9 4.5-9-4.5zM3 12.5l9 4.5 9-4.5M3 16.5l9 4.5 9-4.5",
  openings: "M3 5h18v14H3zM9 9h6a2 2 0 010 4H9a2 2 0 010-4z",
  patterns: "M3 4h18v16H3zM7 8l2 3-2 3M12 8l2 3-2 3M17 8l-2 3 2 3",
  dividers: "M3 5h18v14H3zM12 5v14M12 12h9",
  engrave: "M4 20l1-4L16 5l3 3L8 19zM13 8l3 3M13 20h7",
  joints: "M3 5h18v7h-3v4h-4v-4h-4v4H6v-4H3zM3 20h18",
  test: "M4 7h16v11H4zM8 7v4M12 7v6M16 7v4M4 21h16",
  export: "M12 4v11M7 10l5 5 5-5M4 20h16",
};

const TOOL_TITLES: Record<Tool, MessageKey> = {
  shape: "kind.title", lid: "tool.lid", bottom: "bottom.title", size: "size.title", material: "material.title", openings: "openings.title", patterns: "patterns.title",
  dividers: "dividers.title", engrave: "engrave.title", joints: "joints.title", test: "test.title", export: "export.title",
};


/** The tool open now: one the box has no use for falls back to the shape. */
function useTool(): Tool {
  const tool = useStore((s) => s.tool);
  const params = useStore((s) => s.geometry);
  return tool === "dividers" && !hasDividers(params) ? "shape" : tool;
}

export function ToolRail() {
  const current = useTool();
  const params = useStore((s) => s.geometry);
  const { warnings } = useSolved();
  const { t } = useT();
  const problems = warnings.filter((w) => w.code !== "noFingers").length;
  const tools = TOOLS.filter((x) => x !== "dividers" || hasDividers(params));
  return (
    <nav className="rail" aria-label={t("tool.rail")}>
      {tools.map((x) => (
        <button key={x} type="button" aria-pressed={x === current} className={x === current ? "on" : ""}
          onClick={() => useStore.getState().setTool(x)}>
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7"
            strokeLinejoin="round" strokeLinecap="round" aria-hidden><path d={TOOL_ICONS[x]} /></svg>
          <span>{t(`tool.${x}` as MessageKey)}</span>
          {x === "export" && problems > 0 && (
            <span className="rail-badge" title={t("tool.warnings", { n: problems })}>{problems}</span>
          )}
        </button>
      ))}
    </nav>
  );
}

// ---------------------------------------------------------------- settings

export function Sidebar() {
  const tool = useTool();
  const params = useStore((s) => s.geometry);
  const kerf = useStore((s) => s.kerf);
  const innerCorners = useStore((s) => s.innerCorners);
  const toolDiameter = useStore((s) => s.toolDiameter);
  const explode = useStore((s) => s.explode);
  const selected = useStore((s) => s.selected);
  const labels = useStore((s) => s.exportLabels);
  const scaleBar = useStore((s) => s.exportScale);
  const { set, setDim, setKerf, setExplode, distribute } = useStore.getState();
  const { parts, warnings } = useSolved();
  const download = useDownload();
  const downloadLightBurn = useDownload("lbrn");
  const { t, num, len, units } = useT();
  const name = (id: string) => panelLabel(t, params, id);
  const otherWarnings = warnings.filter((w) => w.code !== "noFingers");

  const outer = outerSize(params);
  const inner = innerSize(params);
  const other = params.dimensions === "outer" ? inner : outer;
  const groups = boxPanelGroups(params);
  const dividers = boxDividers(params);
  const selectedDivider = dividers.find((d) => d.id === selected);
  const selectedPiece = isPieceKey(selected) ? pieceOf(params, selected) : null;
  const th = params.thickness;
  const slide = isSlidingLid(params);
  const rails = isRailSlide(params);
  const totalHeight = params.lid === "liftoff" ? outer.height + th["lid-top"]
    : params.lid === "chest" ? chestLidZ(params)[1] : outer.height;
  const polygon = isPolygonBox(params);
  const kind = kindOf(params);
  const stadium = isStadiumBox(params);
  const round = isRoundBox(params);
  const rounded = isRoundedBox(params);
  // Walls cut flat and bent: a stadium's, or any box's with rounded corners.
  const bent = isBentBox(params);
  const glued = isGluedLid(params);
  // A polygon box and a stadium box are each cut from one board per group, so
  // all their walls share one thickness row: that row stands for every wall.
  const oneWallThickness = polygon || bent || round;
  const standIns = oneWallThickness ? new Set<string>([wallIds(params)[0], lidWallIds(params)[0]]) : null;
  const wallGroup = (ids: string[]) => ids.filter((id) => !standIns || !isWallId(id) || standIns.has(id));
  const rowName = (id: string) =>
    oneWallThickness && (isWallId(id) || id.startsWith("stave-"))
      ? t(id.startsWith("lid-") ? "panels.lidWalls" : "panels.walls")
      : name(id);
  const acrossCorners = polygon ? 2 * outerApothem(params) / Math.cos(Math.PI / params.sides) : 0;
  // More sides means blunter corners, and a blunt corner reaches far along its
  // neighbour: at some point the boards have nothing left between the corners.
  const sidesCap = Math.max(MIN_SIDES, Math.min(MAX_SIDES, maxSidesFor(params)));
  // A stadium box needs a straight stretch between its ends for the fingers.
  const widthFloor = stadium ? Math.max(20, outer.depth + 2 * params.fingerWidth) : 20;

  return (
    <aside className="sidebar" aria-labelledby="tool-heading">
      <h1 id="tool-heading" className="tool-heading">{t(TOOL_TITLES[tool])}</h1>

      {tool === "shape" && (
        <>
          <KindCarousel />
          {round && (
            <Section>
              <p className="mini">{t("round.wall")}</p>
              <div className="segmented full">
                {(["flex", "staves"] as const).map((q) => (
                  // The stave count shares the polygon's side count; a hexagon of staves is not much of a round box.
                  <button key={q} className={params.roundWall === q ? "on" : ""}
                    onClick={() => set(q === "staves" && params.sides < 12 ? { roundWall: q, sides: 16 } : { roundWall: q })}>
                    {t(q === "flex" ? "round.flex" : "round.staves")}
                  </button>
                ))}
              </div>
              {params.roundWall === "staves" && (
                <label className="row">
                  <span>{t("round.staveCount")}</span>
                  <NumberField
                    value={staveCount(params)} min={MIN_STAVES} step={1} suffix=""
                    onChange={(v) => set({ sides: Math.max(MIN_STAVES, Math.min(MAX_STAVES, Math.round(v))) })}
                  />
                </label>
              )}
              <p className="hint">
                {params.roundWall === "staves"
                  ? t("round.stavesHint", { w: num(Math.round(roundLayout(params, outer).staves.width * 10) / 10) })
                  : t("round.flexHint", { n: num(Math.round(bendLength(outer.width / 2, 2 * Math.PI, params.thickness.wall, woodOf(params).k))) })}
              </p>
            </Section>
          )}
          {(kind === "even" || kind === "odd") && (
            <Section>
              <label className="row">
                <span>{t("box.sides")}</span>
                <NumberField
                  value={params.sides}
                  min={minSidesOf(kind)}
                  step={2}
                  suffix=""
                  onChange={(v) => set({ sides: sidesFor(kind, v, sidesCap) })}
                />
              </label>
              {params.sides >= sidesCap && <p className="hint">{t("box.sidesCap", { n: sidesCap })}</p>}
              {!rounded && (
                <>
                  <p className="mini">{t("wallCorners.title")}</p>
                  <div className="segmented full">
                    <button className={!params.cornerSand ? "on" : ""} onClick={() => set({ cornerSand: false })}>{t("wallCorners.flush")}</button>
                    <button className={params.cornerSand ? "on" : ""} onClick={() => set({ cornerSand: true })}>
                      {sandOverhang(params) > 0.05 ? t("wallCorners.sandN", { n: num(Math.round(sandOverhang(params) * 10) / 10) }) : t("wallCorners.sand")}
                    </button>
                  </div>
                  <p className="hint">{t(params.cornerSand ? "wallCorners.sandHint" : "wallCorners.flushHint")}</p>
                </>
              )}
            </Section>
          )}
          {(kind === "rectangle" || kind === "even" || kind === "odd") && <RoundedCornersSection />}
          {hasBendCuts(params) && <BendCutsSection />}
        </>
      )}

      {tool === "lid" && (
        <>
          <LidCarousel />
          {(params.lid === "liftoff" || params.lid === "chest") && (
            <Section>
              {params.lid === "chest" && !isDoorLid(params) && (
                <label className="row">
                  <span>{t("lid.height")}</span>
                  <NumberField value={params.lidHeight} min={5} onChange={(v) => set({ lidHeight: v })} />
                </label>
              )}
              {params.lid === "liftoff" && (
                <>
                  {/* A stadium's jointed lid is a bent band, which only goes over. */}
                  {/* A round box's lid always drops a guide into its top ring. */}
                  {(!bent || glued) && !round && (
                    <div className="segmented full">
                      {(["over", "inside"] as const).map((q) => (
                        <button key={q} className={(isInsideLid(params) ? "inside" : "over") === q ? "on" : ""} onClick={() => set({ lidFit: q })}>
                          {t(q === "over" ? "lid.fitOver" : "lid.fitInside")}
                        </button>
                      ))}
                    </div>
                  )}
                  {!bent && !round && <div className="segmented full">
                    {(["jointed", "glued"] as const).map((q) => (
                      <button key={q} className={(glued ? "glued" : "jointed") === q ? "on" : ""} onClick={() => set({ lidRim: q })}>
                        {t(q === "glued" ? "lid.rimGlued" : "lid.rimJointed")}
                      </button>
                    ))}
                  </div>}
                  {glued ? (
                    <>
                      <label className="row">
                        <span>{t("lid.rimLayers")}</span>
                        <NumberField value={rimLayers(params)} min={1} step={1} suffix="" onChange={(v) => set({ rimLayers: Math.max(1, Math.round(v)) })} />
                      </label>
                      <label className="row">
                        <span>{t("lid.rimBoard")}</span>
                        <NumberField value={th["lid-rim"]} min={0.5} step={0.5} onChange={(v) => useStore.getState().setThickness(["lid-rim-1"], v)} />
                      </label>
                      <label className="row">
                        <span>{t("lid.rimWidth")}</span>
                        <NumberField value={params.rimWidth} min={1} step={1} onChange={(v) => set({ rimWidth: Math.max(1, v) })} />
                      </label>
                      {isInsideLid(params) && (
                        <label className="check">
                          <input type="checkbox" checked={params.rimSolid} onChange={(e) => set({ rimSolid: e.target.checked })} />
                          <span>{t("lid.rimSolid")}</span>
                        </label>
                      )}
                      <label className="check">
                        <input type="checkbox" checked={params.rimPins} onChange={(e) => set({ rimPins: e.target.checked })} />
                        <span>{t("lid.rimPins")}</span>
                      </label>
                      {params.rimPins && params.rimWidth < th["lid-top"] + 2 && <p className="hint">{t("lid.rimPinsNarrow", { n: num(th["lid-top"] + 2) })}</p>}
                    </>
                  ) : isInsideLid(params) ? (
                    <label className="row">
                      <span>{t("lid.lip")}</span>
                      <NumberField value={params.lipHeight} min={1} step={0.5} onChange={(v) => set({ lipHeight: Math.max(1, v) })} />
                    </label>
                  ) : (
                    <label className="row">
                      <span>{t("lid.height")}</span>
                      <NumberField value={params.lidHeight} min={5} onChange={(v) => set({ lidHeight: v })} />
                    </label>
                  )}
                  <label className="row">
                    <span>{t("lid.play")}</span>
                    <NumberField value={params.lidClearance} min={0} step={0.1} onChange={(v) => set({ lidClearance: Math.max(0, v) })} />
                  </label>
                  <p className="hint">{t("lid.playHint")}</p>
                  {glued && <p className="hint">{t(isInsideLid(params) ? "lid.gluedInsideHint" : "lid.gluedOverHint", { n: num(rimLayers(params) * th["lid-rim"]), w: num(params.rimWidth) })}</p>}
                  {glued && params.rimPins && <p className="hint">{t("lid.rimPinsHint")}</p>}
                  {isInsideLid(params) && !glued && <p className="hint">{t("lid.insideHint", { n: num(lidZ(params)[1] - th["lid-top"] - lidZ(params)[0]) })}</p>}
                </>
              )}
              {params.lid === "chest" && (
                <>
                  <p className="mini">{t("hinge.style")}</p>
                  <div className="segmented full">
                    {(["ring", "door"] as HingeStyle[]).map((q) => (
                      <button key={q} className={(isDoorLid(params) ? "door" : "ring") === q ? "on" : ""} onClick={() => set({ hingeStyle: q })}>
                        {t(q === "ring" ? "hinge.ring" : "hinge.door")}
                      </button>
                    ))}
                  </div>
                  <p className="mini">{t("hinge.side")}</p>
                  <div className="segmented full">
                    {(["back", "front", "left", "right"] as HingeSide[]).map((q) => (
                      <button key={q} className={params.hingeSide === q ? "on" : ""} onClick={() => set({ hingeSide: q })}>
                        {t(`hinge.side.${q}`)}
                      </button>
                    ))}
                  </div>
                  <label className="check">
                    <input type="checkbox" checked={params.twoLeaves} onChange={(e) => set({ twoLeaves: e.target.checked })} />
                    <span>{t("hinge.twoLeaves")}</span>
                  </label>
                  {!isDoorLid(params) && (
                    <label className="row">
                      <span>{t("hinge.radius")}</span>
                      <NumberField value={params.hingeRadius} min={1.5} step={0.5} onChange={(v) => set({ hingeRadius: Math.max(1.5, v) })} />
                    </label>
                  )}
                  <label className="row">
                    <span>{t("hinge.play")}</span>
                    <NumberField value={params.hingePlay} min={0.05} step={0.05} onChange={(v) => set({ hingePlay: Math.max(0.05, v) })} />
                  </label>
                  {!isDoorLid(params) && (
                    <label className="check">
                      <input type="checkbox" checked={params.ringLatch} onChange={(e) => set({ ringLatch: e.target.checked })} />
                      <span>{t("latch.ring")}</span>
                    </label>
                  )}
                  {(isDoorLid(params) || params.ringLatch) && (
                    <>
                      {params.twoLeaves && <p className="hint first">{t("latch.twoLeaves")}</p>}
                      {!params.twoLeaves && <p className="mini">{t("latch.where")}</p>}
                      {!params.twoLeaves && <div className="segmented full">
                        {([["latchOnFree", "latch.free"], ["latchOnEnds", "latch.ends"]] as const).map(([key, label]) => {
                          // A door rests on its latches: the last one stays.
                          const on = chestLatches(params).some((l) => (key === "latchOnFree") === (l.edge === "free"));
                          const other = key === "latchOnFree" ? params.latchOnEnds : params.latchOnFree;
                          return (
                            <button key={key} className={on ? "on" : ""}
                              onClick={() => { if (!(on && !other && isDoorLid(params))) set({ [key]: !on }); }}>
                              {t(label)}
                            </button>
                          );
                        })}
                      </div>}
                      {chestLatches(params).length > 0 && (
                        <>
                          <label className="row">
                            <span>{t("latch.width")}</span>
                            <NumberField value={round1(chestLatches(params)[0].width)} min={1} step={1}
                              onChange={(v) => set({ latchWidth: Math.max(1, v) })} />
                          </label>
                          <label className="row">
                            <span>{t("latch.length")}</span>
                            <NumberField value={round1(chestLatches(params)[0].out)} min={0} step={0.5}
                              onChange={(v) => set({ latchLength: Math.max(0, v) })} />
                          </label>
                        </>
                      )}
                      {(params.latchWidth != null || params.latchLength != null) && (
                        <button className="link" onClick={() => set({ latchWidth: null, latchLength: null })}>{t("latch.reset")}</button>
                      )}
                    </>
                  )}
                  {isDoorLid(params) ? (
                    <p className="hint">
                      {t(chestFits(params) ? "hinge.doorHint" : "hinge.doorNoRoom", {
                        r: num(2 * chestDoor(params).hole), b: num(th["lid-top"]),
                      })}
                      {params.twoLeaves && chestFits(params) && <> {t("hinge.twoDoorsHint")}</>}
                    </p>
                  ) : (
                    <p className="hint">
                      {t(chestFits(params) ? "hinge.ringHint" : "hinge.ringNoRoom", {
                        r: num(2 * chestRing(params).hole), o: num(2 * chestRing(params).ring),
                        n: num(chestRing(params).ring + chestRing(params).play + th["lid-top"]),
                      })}
                      {params.twoLeaves && <> {t(chestFits(params) ? "hinge.twoRingsHint" : "hinge.twoRingsNoRoom")}</>}
                    </p>
                  )}
                </>
              )}
            </Section>
          )}
          {slide && (
            <Section>
              <p className="mini">{t("slide.style")}</p>
              <div className="segmented full">
                {SLIDE_STYLES.map((q) => (
                  <button key={q} className={params.slideStyle === q ? "on" : ""} onClick={() => set({ slideStyle: q })}>
                    {t(q === "groove" ? "slide.grooveStyle" : "slide.railsStyle")}
                  </button>
                ))}
              </div>
              {!rails && (
                <label className="row">
                  <span>{t("slide.rail")}</span>
                  <NumberField value={params.railHeight} min={2} onChange={(v) => set({ railHeight: Math.max(2, v) })} />
                </label>
              )}
              <label className="row">
                <span>{t("slide.play")}</span>
                <NumberField value={params.groovePlay} min={0.1} step={0.1} onChange={(v) => set({ groovePlay: Math.max(0.1, v) })} />
              </label>
              <div className="segmented full">
                {PULLS.map((q) => (
                  <button key={q} className={params.pull === q ? "on" : ""} onClick={() => set({ pull: q })}>{t(`pull.${q}`)}</button>
                ))}
              </div>
              {rails ? (
                <>
                  <p className="hint">
                    {t(slideRailsFit(params) ? "slide.railsHint" : "slide.railsNoRoom", {
                      n: num(slideRails(params).play), r: num(slideRails(params).reach),
                    })}
                  </p>
                  <p className="hint">{t("slide.railsAssembly")}</p>
                </>
              ) : (
                <>
                  <p className="hint">{t(slideFits(params) ? "slide.hint" : "slide.noRoom", { n: num(slideGroove(params).liner) })}</p>
                  <label className="check">
                    <input type="checkbox" checked={params.groovePegs} onChange={(e) => set({ groovePegs: e.target.checked })} />
                    <span>{t("slide.pegs")}</span>
                  </label>
                  {params.groovePegs && <p className="hint">{t("slide.pegsHint")}</p>}
                  {params.groovePegs && !groovePegs(params).some((q) => q.strip.startsWith("rail-")) && (
                    <p className="hint">{t("slide.pegsNone", { n: num(2 * slideGroove(params).strip) })}</p>
                  )}
                  <p className="hint">{t("slide.assembly")}</p>
                </>
              )}
            </Section>
          )}
          {params.lid === "none" && !bent && (
            <Section>
              <label className="check">
                <input type="checkbox" checked={params.stackAbove} onChange={(e) => set({ stackAbove: e.target.checked })} />
                <span>{t("stack.above")}</span>
              </label>
              {params.stackAbove && (
                <>
                  <p className="hint">{t("stack.aboveHint")}</p>
                  <StackSettings />
                </>
              )}
            </Section>
          )}
          {(params.lid === "fixed" || params.lid === "liftoff") && (
            <Section>
              <label className="check">
                <input type="checkbox" checked={params.topBrim > 0} onChange={(e) => set({ topBrim: e.target.checked ? 3 : 0 })} />
                <span>{t(params.lid === "fixed" ? "top.brim" : "top.brimLid")}</span>
              </label>
              {params.topBrim > 0 && (
                <label className="row">
                  <span>{t("box.brimWidth")}</span>
                  <NumberField value={params.topBrim} min={0.5} step={0.5} onChange={(v) => set({ topBrim: Math.max(0.5, v) })} />
                </label>
              )}
              <p className="hint">{t(params.topBrim > 0 ? "top.brimHint" : "top.flushHint")}</p>
              {params.lid === "fixed" && rounded && (
                <>
                  <label className="check">
                    <input type="checkbox" checked={params.topOpen} onChange={(e) => set({ topOpen: e.target.checked })} />
                    <span>{t("top.open")}</span>
                  </label>
                  {params.topOpen && (
                    <label className="row">
                      <span>{t("top.openWidth")}</span>
                      <input type="range" min={minTopRing(params)} max={maxTopRing(params)} step={1} value={topRingOf(params)}
                        onChange={(e) => set({ topRing: +e.target.value })} />
                      <NumberField value={topRingOf(params)} min={minTopRing(params)} width={80}
                        onChange={(v) => set({ topRing: Math.min(maxTopRing(params), Math.max(minTopRing(params), v)) })} />
                    </label>
                  )}
                  <p className="hint">{t(params.topOpen ? "top.openHint" : "top.closedHint")}</p>
                </>
              )}
            </Section>
          )}
        </>
      )}

      {tool === "bottom" && <BottomSection />}

      {tool === "size" && (
        <Section>
          <div className="segmented">
            {(["outer", "inner"] as const).map((m) => (
              <button key={m} className={params.dimensions === m ? "on" : ""} onClick={() => {
                if (m === params.dimensions) return;
                // Keep the physical box the same when switching how it is measured.
                const src = m === "outer" ? outer : inner;
                set({ dimensions: m, width: src.width, depth: src.depth, height: src.height });
              }}>
                {t(m === "outer" ? "size.outside" : "size.inside")}
              </button>
            ))}
          </div>
          {(polygon || stadium) && <p className="hint first">{t(polygon ? "box.sidesPolygonHint" : "shape.stadiumHint")}</p>}
          {round && <p className="hint first">{t("round.sizeHint")}</p>}
          {stadium && stadiumStraight(outer) < 2 * params.fingerWidth && (
            <p className="hint">{t("shape.stadiumCap", { n: num(2 * params.fingerWidth) })}</p>
          )}
          <div className="segmented top-gap" aria-label={t("size.units")}>
            {(["mm", "in"] as const).map((u) => (
              <button key={u} className={units === u ? "on" : ""} onClick={() => useUnits.getState().setUnits(u)}>{u}</button>
            ))}
          </div>
          <div className="dims">
            <label>
              <span className="axis x">{t(polygon ? "dim.acrossFlats" : round ? "dim.diameter" : "dim.width")}</span>
              <NumberField value={params.width} min={widthFloor} onChange={(v) => setDim("width", v)} />
            </label>
            {!polygon && !round && (
              <label>
                <span className="axis y">{t(stadium ? "dim.diameter" : "dim.depth")}</span>
                <NumberField value={params.depth} min={20} onChange={(v) => setDim("depth", v)} />
              </label>
            )}
            <label><span className="axis z">{t("dim.height")}</span><NumberField value={params.height} min={20} onChange={(v) => setDim("height", v)} /></label>
          </div>
          <p className="hint">
            {t(params.dimensions === "outer" ? "size.otherInside" : "size.otherOutside", { w: len(other.width), d: len(other.depth), h: len(other.height), u: units })}
            {polygon && <> · {t("size.acrossCorners", { d: len(acrossCorners), u: units })}</>}
            {(params.lid === "liftoff" || params.lid === "chest")
              && <> · {t("size.withLid", { h: len(totalHeight), u: units })}</>}
          </p>
          <BananaRow />
        </Section>
      )}

      {tool === "material" && (
        <>
          <AllThicknessSection />
          {hasBendCuts(params) && <WoodSection />}
          <Section hint={t("material.hint")}>
            <div className="chips">
              {MATERIALS.map((m) => <MaterialChip key={m.thickness} {...m} />)}
            </div>
          </Section>
          <Section title={t("panels.title")}>
            <div className="panel-rows">
              {wallGroup(groups.body).map((id) => <PanelRow key={id} id={id} name={rowName(id)} thickness={th[panelThicknessKey(params, id)]} />)}
            </div>
            {groups.lid.length > 0 && (
              <>
                <h3>{t("panels.lid")}</h3>
                <div className="panel-rows">
                  {wallGroup(groups.lid).map((id) => <PanelRow key={id} id={id} name={rowName(id)} thickness={th[panelThicknessKey(params, id)]} />)}
                </div>
              </>
            )}
            {groups.trim.length > 0 && (
              <>
                <h3>{t("panels.trim")}</h3>
                <div className="panel-rows">
                  {groups.trim.map((id) => <PanelRow key={id} id={id} name={name(id)} thickness={th[thicknessKey(id)]} />)}
                </div>
              </>
            )}
            <div className="group-drops">
              <GroupDrop ids={wallIds(params)} label={t("panels.dropWalls")} />
              {groups.lid.length > 0 && <GroupDrop ids={lidWallIds(params)} label={t("panels.dropLidWalls")} />}
              {groups.trim.length > 0 && <GroupDrop ids={groups.trim} label={t("panels.dropTrim")} />}
              <GroupDrop ids={[...groups.body, ...groups.lid, ...groups.dividers]} label={t("panels.dropAll")} />
            </div>
          </Section>
        </>
      )}

      {tool === "openings" && <OpeningsSection params={params} />}
      {tool === "patterns" && <PatternsSection params={params} Section={Section} />}

      {tool === "dividers" && (
        <Section hint={t(polygon ? "dividers.hint" : "dividers.hintPieces")}>
          {!polygon && <DividerPresets params={params} />}
          <div className="chips">
            {polygon ? <DividerChip axis="x" polygon={params.sides} /> : <><DividerChip axis="x" /><DividerChip axis="y" /></>}
          </div>
          {dividers.length > 0 && (
            <div className="panel-rows top-gap">
              {dividers.map((d) => (
                <PanelRow key={d.id} id={d.id} name={name(d.id)} thickness={d.thickness}>
                  <button className="icon" title={t("dividers.remove")} onClick={(e) => { e.stopPropagation(); useStore.getState().removeDivider(d.id); }}>×</button>
                </PanelRow>
              ))}
            </div>
          )}
          {dividers.length > 0 && <DividerHeight params={params} />}
          {selectedDivider && <DividerDetails params={params} d={selectedDivider} />}
          {selectedPiece && <PieceDetails params={params} piece={selectedPiece} />}
          {dividers.length > 0 && (
            <div className="button-row">
              {/* One button per way they run: the first divider of each stands for its run. */}
              {dividers.filter((d, k) => dividers.findIndex((o) => sameRun(o, d)) === k).map((d) => (
                <button key={d.id} className="secondary" onClick={() => distribute(d)}>
                  {polygon
                    ? t("dividers.evenRun", { a: (d.pair ?? 0) + 1, b: (d.pair ?? 0) + 1 + params.sides / 2 })
                    : t(d.axis === "x" ? "dividers.evenWidth" : "dividers.evenDepth")}
                </button>
              ))}
            </div>
          )}
        </Section>
      )}

      {tool === "engrave" && <EngravingsSection />}

      {tool === "joints" && (
        <Section>
          <label className="row">
            <span>{t("joints.fingerWidth")}</span>
            <input type="range" min={4} max={40} step={1} value={params.fingerWidth}
              onChange={(e) => set({ fingerWidth: +e.target.value })} />
            <NumberField value={params.fingerWidth} min={2} width={80} onChange={(v) => set({ fingerWidth: v })} />
          </label>
          <label className="check" title={t("fingers.resolveHint")}>
            <input type="checkbox" checked={params.minFingers > 0} onChange={(e) => set({ minFingers: e.target.checked ? 1 : 0 })} />
            {t("joints.minFingers")}
          </label>
          <p className="mini">{t("joints.fingerLength")}</p>
          <div className="segmented full">
            <button className={params.fingerOverhang === 0 ? "on" : ""} onClick={() => set({ fingerOverhang: 0 })}>{t("joints.fingersFlush")}</button>
            <button className={params.fingerOverhang > 0 ? "on" : ""}
              onClick={() => params.fingerOverhang > 0 || set({ fingerOverhang: DEFAULT_SAND })}>
              {t("joints.fingersSand", { n: num(params.fingerOverhang > 0 ? params.fingerOverhang : DEFAULT_SAND) })}
            </button>
          </div>
          <p className="hint">{t(params.fingerOverhang > 0 ? "joints.fingersSandHint" : "joints.fingersFlushHint")}</p>
          <label className="row" title={t("joints.longFingersHint")}>
            <span>{t("joints.longFingers")}</span>
            <input type="range" min={0} max={10} step={0.5} value={params.fingerOverhang}
              onChange={(e) => set({ fingerOverhang: +e.target.value })} />
            <NumberField value={params.fingerOverhang} min={0} step={0.5} width={80} onChange={(v) => set({ fingerOverhang: v })} />
          </label>
          {polygon && <p className="hint">{t("joints.cornersElsewhere")}</p>}
          <label className="row">
            <span>{t("joints.kerf")}</span>
            <span className="grow" />
            <NumberField value={kerf} min={0} step={0.01} width={92} onChange={setKerf} />
          </label>
          <p className="hint">{t("joints.kerfHint")}</p>
          <div className="row corners-row">
            <span>{t("corners.title")}</span>
          </div>
          <div className="segmented full">
            {(["sharp", "relief", "dogbone"] as const).map((m) => (
              <button key={m} className={innerCorners === m ? "on" : ""} onClick={() => useStore.getState().setInnerCorners(m)}>
                {t(`corners.${m}`)}
              </button>
            ))}
          </div>
          {innerCorners === "dogbone" && (
            <label className="row">
              <span>{t("corners.tool")}</span>
              <span className="grow" />
              <NumberField value={toolDiameter} min={0} step={0.5} width={92} onChange={(v) => useStore.getState().setToolDiameter(v)} />
            </label>
          )}
          <p className="hint">{t(innerCorners === "sharp" ? "corners.hintSharp" : innerCorners === "relief" ? "corners.hintRelief" : "corners.hintDogbone")}</p>
          <label className="row">
            <span>{t("joints.explode")}</span>
            <input type="range" min={0} max={1} step={0.01} value={explode} onChange={(e) => setExplode(+e.target.value)} />
          </label>
        </Section>
      )}

      {tool === "test" && <TestSection />}

      {tool === "export" && (
        <Section>
          {otherWarnings.length > 0 && <ul className="warnings">{otherWarnings.map((w) => warningText(t, params, w)).map((w) => <li key={w}>{w}</li>)}</ul>}
          <label className="check">
            <input type="checkbox" checked={labels} onChange={(e) => useStore.getState().setExportLabels(e.target.checked)} />
            {t("export.labels")}
          </label>
          <label className="check">
            <input type="checkbox" checked={scaleBar} onChange={(e) => useStore.getState().setExportScale(e.target.checked)} />
            {t("export.scaleBar", { len: units === "in" ? "4 in" : "100 mm" })}
          </label>
          <div className="layer-colors">
            <p className="hint">{t("layers.title")}: {t("layers.hint")}</p>
            <div className="color-grid">
              {(Object.keys(DEFAULT_LAYER_COLORS) as (keyof LayerColors)[]).map((l) => <LayerColorRow key={l} layer={l} />)}
            </div>
          </div>
          <button className="primary" onClick={download}>{t("export.download")}</button>
          <div className="button-row">
            <button className="secondary" onClick={downloadLightBurn}>{t("export.lightburn")}</button>
          </div>
          <p className="hint">{t("export.lightburnHint")}</p>
          <p className="hint">{t("export.summary", { n: parts.length })}</p>
          <VersionNote />
        </Section>
      )}
    </aside>
  );
}

/** The banana for scale in the 3D view, and as many more as anyone asks for. */
function BananaRow() {
  const { t } = useT();
  const on = useStore((s) => s.showBanana);
  return (
    <div className="banana-row">
      <label className="check" title={t("view.bananaHint")}>
        <input type="checkbox" checked={on} onChange={(e) => useStore.getState().setShowBanana(e.target.checked)} />
        {t("view.banana")}
      </label>
      {on && <button type="button" className="link" onClick={() => useStore.getState().addBananas()}>{t("view.moreBananas")}</button>}
    </div>
  );
}
