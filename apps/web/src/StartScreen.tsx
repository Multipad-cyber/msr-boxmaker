import { BOX_KINDS } from "./boxKinds";
import { BoxGlyph } from "./BoxGlyph";
import { LANGS, useLang, useT } from "./i18n";
import { useStore } from "./store";
import { APP_NAME, VersionNote } from "./version";

/** First thing a fresh design shows: which kind of box to make. */
export function StartScreen() {
  const { t, lang } = useT();
  return (
    <div className="start">
      <header className="start-head">
        <strong>{APP_NAME}</strong>
        <div className="lang-switch" role="radiogroup" aria-label={t("app.language")}>
          {LANGS.map((l) => (
            <button key={l.id} role="radio" aria-checked={lang === l.id} className={lang === l.id ? "on" : ""}
              onClick={() => useLang.getState().setLang(l.id)}>{l.label}</button>
          ))}
        </div>
      </header>
      <h1>{t("start.title")}</h1>
      <p className="start-sub">{t("start.sub")}</p>
      <div className="start-grid">
        {BOX_KINDS.map((k) => (
          <button key={k.id} className="start-card" onClick={() => useStore.getState().chooseKind(k.id)}>
            <BoxGlyph kind={k.id} size={120} />
            <strong>{t(k.name)}</strong>
            <span>{t(k.desc)}</span>
          </button>
        ))}
      </div>
      <VersionNote />
    </div>
  );
}
