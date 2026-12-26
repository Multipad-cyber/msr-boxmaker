import { useState } from "react";
import { useStore } from "./store";
import { useSolved } from "./hooks";
import { useT, warningText } from "./i18n";

/** Banner over the 3D view when finger joints lost their fingers, with a one-click fix. */
export function FingerWarning() {
  const { warnings } = useSolved();
  const params = useStore((s) => s.geometry);
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const missing = warnings.filter((w) => w.code === "noFingers");
  if (missing.length === 0) return null;
  return (
    <div className="finger-warning" role="alert">
      <div className="finger-warning-row">
        <span className="finger-warning-icon" aria-hidden>⚠</span>
        <span className="finger-warning-text">
          {missing.length === 1 ? t("fingers.bannerOne") : t("fingers.bannerMany", { n: missing.length })}
        </span>
        <button
          className="finger-warning-fix"
          title={t("fingers.resolveHint")}
          disabled={params.minFingers > 0}
          onClick={() => useStore.getState().set({ minFingers: 1 })}
        >
          {t("fingers.resolve")}
        </button>
      </div>
      <button className="link small" onClick={() => setOpen(!open)}>{open ? "▾" : "▸"} {t("fingers.details")}</button>
      {open && <ul>{missing.map((w) => warningText(t, params, w)).map((txt) => <li key={txt}>{txt}</li>)}</ul>}
    </div>
  );
}
