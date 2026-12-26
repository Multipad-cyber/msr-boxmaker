// The app's name and version, shown small, and what each version brought.

import { version } from "../package.json";
import { type MessageKey, useT } from "./i18n";

export const APP_NAME = "msr-boxmaker";
export const VERSION: string = version;
/** The day this build was made, as YYYY-MM-DD: see vite.config.ts. */
declare const __BUILD_DATE__: string;

/** What is new, latest version first. */
const NEWS: { version: string; items: MessageKey[] }[] = [
  { version: "1.2.0", items: ["news.bendByHand", "news.lightburn", "news.thicknessTags", "news.aiAssistant", "news.dividerThickness"] },
  { version: "1.1.0", items: ["news.openings", "news.fans", "news.svgOpenings"] },
  { version: "1.0.2", items: ["news.patterns", "news.test", "news.undo"] },
];

/** The version and build date; a click opens what is new. */
export function VersionNote() {
  const { t, lang } = useT();
  const date = new Date(`${__BUILD_DATE__}T12:00:00`).toLocaleDateString(lang === "de" ? "de-CH" : "en-GB");
  return (
    <details className="version-note">
      <summary title={t("news.title")}>{APP_NAME} {VERSION} · {date}</summary>
      {NEWS.map((n) => (
        <div key={n.version}>
          <p className="mini">{t("news.title")} {n.version}</p>
          <ul>{n.items.map((k) => <li key={k}>{t(k)}</li>)}</ul>
        </div>
      ))}
      <p><a href="./llms.txt" target="_blank" rel="noreferrer">{t("app.aiGuide")}</a></p>
    </details>
  );
}
