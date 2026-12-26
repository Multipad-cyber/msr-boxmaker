import { type Engraving, faceRect, boxDesign } from "@boxmaker/core";
import { useStore } from "../store";
import { NumberField } from "../NumberField";
import { panelLabel, useT, type MessageKey } from "../i18n";

function Editor({ e }: { e: Engraving }) {
  const { t } = useT();
  const params = useStore((s) => s.geometry);
  const update = (patch: Partial<Engraving>) => useStore.getState().updateEngraving(e.id, patch);
  const centre = () => {
    const panel = boxDesign(params).panels.find((p) => p.id === e.panel);
    if (!panel) return;
    const r = faceRect(panel);
    update({ center: [(r.x0 + r.x1) / 2, (r.y0 + r.y1) / 2] });
  };
  return (
    <div className="divider-details">
      <p className="hint engrave-on">{t("engrave.on", { face: panelLabel(t, params, e.panel) })}</p>
      <label className="row">
        <span>{t("engrave.width")}</span>
        <NumberField value={e.width} min={1} step={1} onChange={(v) => update({ width: v })} />
      </label>
      <label className="row">
        <span>{t("engrave.rotation")}</span>
        <input type="range" min={-180} max={180} step={1} value={Math.round(e.rotation)} onChange={(ev) => update({ rotation: +ev.target.value })} />
        <NumberField value={e.rotation} min={-360} step={1} suffix="°" width={76} onChange={(v) => update({ rotation: v })} />
      </label>
      <label className="check">
        <input type="checkbox" checked={e.wrap} onChange={(ev) => update({ wrap: ev.target.checked })} />
        {t("engrave.wrap")}
      </label>
      <label className="check">
        <input type="checkbox" checked={e.mirror} onChange={(ev) => update({ mirror: ev.target.checked })} />
        {t("engrave.mirror")}
      </label>
      <div className="button-row">
        <button className="secondary" onClick={centre}>{t("engrave.center")}</button>
        <button className="danger" onClick={() => useStore.getState().removeEngraving(e.id)}>{t("engrave.remove")}</button>
      </div>
    </div>
  );
}

/** Engraving list and editor (part of the lazily loaded engraving module). */
export function EngraveSection() {
  const { t } = useT();
  const engravings = useStore((s) => s.params.engravings);
  const selected = useStore((s) => s.selected);
  const notices = useStore((s) => s.engraveNotice);
  const current = engravings.find((e) => e.id === selected);
  return (
    <>
      {notices.length > 0 && <ul className="warnings top-gap">{notices.map((k) => <li key={k}>{t(k as MessageKey)}</li>)}</ul>}
      {engravings.length > 0 && (
        <div className="panel-rows top-gap">
          {engravings.map((e) => (
            <div key={e.id} className={`panel-row ${e.id === selected ? "selected" : ""}`} onClick={() => useStore.getState().select(e.id)}>
              <span className="swatch big engrave-swatch" />
              <span className="panel-name">{e.name}</span>
              <button className="icon" title={t("engrave.remove")} onClick={(ev) => { ev.stopPropagation(); useStore.getState().removeEngraving(e.id); }}>×</button>
            </div>
          ))}
        </div>
      )}
      {current && <Editor e={current} />}
    </>
  );
}
