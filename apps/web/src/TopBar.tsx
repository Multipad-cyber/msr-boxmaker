import { useState } from "react";
import { type SvgOptions, isPolygonBox, layoutParts, layoutToLightBurn, layoutToSvg, outerSize } from "@boxmaker/core";
import { shareLink, useStore } from "./store";
import { useSolved } from "./hooks";
import { redo, undo, useHistory } from "./history";
import { LANGS, panelLabel, useLang, useT } from "./i18n";
import { BOX_KINDS, kindOf } from "./boxKinds";
import { saveLightBurn, saveSvg } from "./saveSvg";
import { APP_NAME } from "./version";

/** Lays the parts out and saves them as one file: an SVG, or a LightBurn project. */
export function useDownload(format: "svg" | "lbrn" = "svg") {
  const { parts } = useSolved();
  const { t, lenU, units } = useT();
  return () => {
    const s = useStore.getState();
    const cut = { kerf: s.kerf, innerCorners: s.innerCorners, toolDiameter: s.toolDiameter };
    const layout = layoutParts(parts, cut);
    const opts: SvgOptions = {
      ...cut, labels: s.exportLabels, marks: s.marks ?? undefined, colors: s.layerColors,
      labelFor: (part) => `${panelLabel(t, s.params, part.panel.id)} · ${lenU(part.panel.thickness)}`,
      // A round number of the units the maker measures in: 100 mm, or 4 in.
      scaleBar: s.exportScale && (units === "in" ? { length: 4 * 25.4, label: "4 in" } : { length: 100, label: "100 mm" }),
    };
    const outer = outerSize(s.params);
    const r = (n: number) => Math.round(n * 10) / 10;
    const name = `box-${r(outer.width)}x${r(outer.depth)}x${r(outer.height)}.${format}`;
    if (format === "svg") return saveSvg(layoutToSvg(layout, opts), name);
    const layerNames = {
      cut: t("layers.cut"), engrave: t("layers.engrave"), score: t("layers.score"),
      label: t("layers.label"), bendCuts: t("layers.bendCuts"),
    };
    saveLightBurn(layoutToLightBurn(layout, { ...opts, layerNames }), name);
  };
}

function ShareButton() {
  const { t } = useT();
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    const url = shareLink();
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      window.prompt(t("app.shareManual"), url);
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };
  return <button className="link" title={t("app.shareHint")} onClick={copy}>{copied ? t("app.shareCopied") : t("app.share")}</button>;
}

const MAC = /Mac|iPhone|iPad/.test(navigator.platform);

function UndoButtons() {
  const { t } = useT();
  const canUndo = useHistory((h) => h.past.length > 0);
  const canRedo = useHistory((h) => h.future.length > 0);
  const arrow = <path d="M7.5 4 3.5 8l4 4M4 8h7.5a4.5 4.5 0 0 1 0 9H8" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />;
  return (
    <div className="undo-buttons">
      <button aria-label={t("app.undo")} title={`${t("app.undo")} (${MAC ? "⌘Z" : "Ctrl+Z"})`} disabled={!canUndo} onClick={undo}>
        <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden>{arrow}</svg>
      </button>
      <button aria-label={t("app.redo")} title={`${t("app.redo")} (${MAC ? "⇧⌘Z" : "Ctrl+Shift+Z"})`} disabled={!canRedo} onClick={redo}>
        <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden><g transform="matrix(-1 0 0 1 20 0)">{arrow}</g></svg>
      </button>
    </div>
  );
}

const ISSUES_URL = "https://github.com/Multipad-cyber/msr-boxmaker/issues";

/** Across the top: what the box is, and the things done to the whole design. */
export function TopBar() {
  const params = useStore((s) => s.geometry);
  const { t, lang, len, units } = useT();
  const download = useDownload();
  const def = BOX_KINDS.find((k) => k.id === kindOf(params))!;
  const o = outerSize(params);
  // A polygon is sized across its flats: one number for its width and depth.
  const size = isPolygonBox(params)
    ? `${len(o.width)} × ${len(o.height)} ${units}`
    : `${len(o.width)} × ${len(o.depth)} × ${len(o.height)} ${units}`;
  return (
    <header className="topbar">
      <strong className="topbar-brand">{APP_NAME}</strong>
      <span className="topbar-summary">{t(def.name)}, {size}</span>
      <UndoButtons />
      <span className="grow" />
      <div className="lang-switch" role="radiogroup" aria-label={t("app.language")}>
        {LANGS.map((l) => (
          <button key={l.id} role="radio" aria-checked={lang === l.id} className={lang === l.id ? "on" : ""}
            onClick={() => useLang.getState().setLang(l.id)}>{l.label}</button>
        ))}
      </div>
      <a className="link" href={ISSUES_URL} target="_blank" rel="noreferrer">{t("app.reportIssue")}</a>
      <ShareButton />
      <button className="link" onClick={() => useStore.getState().reset()}>{t("app.reset")}</button>
      <button className="topbar-download" onClick={download}>{t("export.download")}</button>
    </header>
  );
}
