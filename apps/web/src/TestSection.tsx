// The test tool: sheets to cut on one's own machine and wood, and what was read
// off them turned into the kerf and the wood the box is made with.

import { type ReactNode, useMemo, useState } from "react";
import {
  FORM_RADII, KERF_STEPS, KEY_WIDTH, POPLAR_PLYWOOD, type TestSheet,
  bendForms, bendTest, fitWood, kerfTest, linePath, stripSpacings, testSheetSvg, woodOf,
} from "@boxmaker/core";
import { loadCustomWood, saveCustomWood, useStore } from "./store";
import { NumberField } from "./NumberField";
import { saveSvg } from "./saveSvg";
import { type Lang, useT } from "./i18n";

interface Readings { thickness: number; held: (number | null)[]; scale: (number | null)[] }

/** Readings stay in the browser: between downloading a sheet and reading it off lies a trip to the laser. */
const KEY = "boxmaker.tests";
const none = (): (number | null)[] => [null, null, null];

function load(): Readings | null {
  try {
    const r = JSON.parse(localStorage.getItem(KEY) ?? "null");
    if (!(r?.thickness > 0)) return null;
    const list = (l: unknown) => none().map((_, i) => (Array.isArray(l) && Number.isFinite(l[i]) ? (l[i] as number) : null));
    return { thickness: r.thickness, held: list(r.held), scale: list(r.scale) };
  } catch {
    return null;
  }
}

/** Numbers as they are engraved on the pieces, to the hundredth. */
const fine = (lang: Lang, n: number) => n.toLocaleString(lang, { maximumFractionDigits: 2 });

function SheetPicture({ sheet }: { sheet: TestSheet }) {
  return (
    <svg className="test-sheet" viewBox={`-2 -2 ${sheet.width + 4} ${sheet.height + 4}`} aria-hidden>
      {sheet.pieces.map((p) => (
        <g key={p.name}>
          <path className="cut" d={p.cut.map(linePath).join("")} />
          <path className="bend" d={p.bend.map(linePath).join("")} />
          <path className="score" d={p.score.map(linePath).join("")} />
        </g>
      ))}
    </svg>
  );
}

function Download({ sheet, file, children }: { sheet: TestSheet; file: string; children: ReactNode }) {
  return <button className="secondary" onClick={() => saveSvg(testSheetSvg(sheet, useStore.getState().layerColors), file)}>{children}</button>;
}

export function TestSection() {
  const kerf = useStore((s) => s.kerf);
  const params = useStore((s) => s.geometry);
  const { t, lang } = useT();
  const { set, setKerf } = useStore.getState();
  const [readings, setReadings] = useState<Readings>(() => load() ?? { thickness: params.thickness.wall, held: none(), scale: none() });
  const { thickness, held, scale } = readings;
  const update = (patch: Partial<Readings>) => {
    const next = { ...readings, ...patch };
    setReadings(next);
    try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* storage disabled */ }
  };
  const put = (list: (number | null)[], i: number, v: number | null) => list.map((x, j) => (j === i ? v : x));

  const card = useMemo(() => kerfTest(thickness), [thickness]);
  const strips = useMemo(() => bendTest(thickness, kerf), [thickness, kerf]);
  const forms = useMemo(bendForms, []);
  const spacings = stripSpacings(thickness);
  const fit = fitWood(thickness, spacings.map((spacing, i) => ({ spacing, held: held[i] ?? undefined, scale: scale[i] ?? undefined })));
  const now = woodOf(params);
  const wood = fit.stiffness === null && fit.k === null ? null
    // What was not measured stays as the custom wood has it.
    : { stiffness: fit.stiffness ?? (params.wood.preset === "custom" ? now : loadCustomWood()).stiffness, k: fit.k ?? (params.wood.preset === "custom" ? now : loadCustomWood()).k };
  const used = wood !== null && params.wood.preset === "custom" && now.k === wood.k && now.stiffness === wood.stiffness;

  return (
    <>
      <section className="section">
        <p className="hint">{t("test.hint")}</p>
        <label className="row">
          <span>{t("test.thickness")}</span>
          <span className="grow" />
          {/* Other strips come with another board: readings of the old ones would not fit them. */}
          <NumberField value={thickness} min={0.5} step={0.1} width={92}
            onChange={(v) => v !== thickness && update({ thickness: v, held: none(), scale: none() })} />
        </label>
      </section>

      <section className="section">
        <h2>{t("test.kerf")}</h2>
        <p className="hint">{t("test.kerfHow")}</p>
        <SheetPicture sheet={card} />
        <div className="button-row"><Download sheet={card} file={`test-kerf-${thickness}mm.svg`}>{t("test.kerfFile")}</Download></div>
        <p className="mini">{t("test.kerfPick")}</p>
        <div className="chips">
          {KERF_STEPS.map((k) => {
            const on = Math.abs(k - kerf) < 1e-9;
            return <button key={k} type="button" aria-pressed={on} className={`chip toggle ${on ? "on" : ""}`} onClick={() => setKerf(k)}>{fine(lang, k)}</button>;
          })}
        </div>
        <p className="hint">{t("test.kerfNow", { k: fine(lang, kerf) })}</p>
        <label className="row test-caliper">
          <span>{t("test.caliper", { w: KEY_WIDTH })}</span>
          <span className="grow" />
          <Reading value={null} label={t("test.caliper", { w: KEY_WIDTH })} step={0.01}
            onChange={(v) => { if (v !== null && v <= KEY_WIDTH && v >= KEY_WIDTH - 1) setKerf(Math.round((KEY_WIDTH - v) * 100) / 100); }} />
        </label>
      </section>

      <section className="section">
        <h2>{t("test.bend")}</h2>
        <p className="hint">{t("test.bendHow")}</p>
        <SheetPicture sheet={strips} />
        <div className="button-row">
          <Download sheet={strips} file={`test-bend-${thickness}mm.svg`}>{t("test.stripsFile")}</Download>
          <Download sheet={forms} file="test-bend-forms.svg">{t("test.formsFile")}</Download>
        </div>
        <ol className="test-steps">
          <li>{t("test.step1")}</li>
          <li>{t("test.step2")}</li>
        </ol>
        <table className="test-readings">
          <thead><tr><th>{t("test.strip")}</th><th>{t("test.held")}</th><th>{t("test.scale")}</th></tr></thead>
          <tbody>
            {spacings.map((s, i) => (
              <tr key={i}>
                <th>S{s}</th>
                <td>
                  <select aria-label={`S${s}: ${t("test.held")}`} value={held[i] ?? ""} onChange={(e) => update({ held: put(held, i, e.target.value ? +e.target.value : null) })}>
                    <option value="">–</option>
                    {FORM_RADII.map((r) => <option key={r} value={r}>R{r}</option>)}
                  </select>
                </td>
                <td><Reading value={scale[i]} label={`S${s}: ${t("test.scale")}`} step={0.5} onChange={(v) => update({ scale: put(scale, i, v) })} /></td>
              </tr>
            ))}
          </tbody>
        </table>
        {fit.k === null && scale.some((v) => v !== null) && <p className="hint warn">{t("test.scaleOff")}</p>}
        {wood && (
          <>
            <p className="hint">
              {fit.stiffness !== null && t("test.stiffness", { s: fine(lang, fit.stiffness) }) + " "}
              {fit.k !== null && t("test.k", { k: fine(lang, fit.k), p: fine(lang, POPLAR_PLYWOOD.k) })}
            </p>
            <button className="primary" disabled={used} onClick={() => { saveCustomWood(wood); set({ wood: { preset: "custom", ...wood } }); }}>
              {t(used ? "test.used" : "test.use")}
            </button>
          </>
        )}
        <p className="hint">{t("test.bendNote")}</p>
      </section>
    </>
  );
}

/** A number read off a piece, in mm as engraved whatever the units shown; empty until there is one. */
function Reading({ value, label, step, onChange }: { value: number | null; label: string; step: number; onChange: (v: number | null) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <span className="num" style={{ width: 106, flex: "none" }}>
      <input type="number" min={0} step={step} aria-label={label} value={draft ?? value ?? ""}
        onChange={(e) => {
          setDraft(e.target.value);
          const v = parseFloat(e.target.value);
          onChange(Number.isFinite(v) && v >= 0 ? v : null);
        }} />
      <span className="suffix">mm</span>
    </span>
  );
}
