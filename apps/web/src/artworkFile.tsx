// Reading an SVG file into a drawing to cut: tiled as a pattern, or as one opening.

import { useState } from "react";
import { type PatternArtwork, MAX_ARTWORK_POINTS, cleanArtwork } from "@boxmaker/core";
import { useT } from "./i18n";

/** Largest SVG file read, bytes: the file is read here in the page, never sent anywhere. */
const MAX_FILE = 8 * 1024 * 1024;

type ReadResult = { art: PatternArtwork } | { problem: "failed" | "empty" | "tooBig" };

/** Reads an SVG file into a drawing to tile with, checked like any drawing, or says why it cannot. */
export async function readArtwork(file: File): Promise<ReadResult> {
  if (file.size > MAX_FILE) return { problem: "tooBig" };
  try {
    const [{ importSvg }, text] = await Promise.all([import("@boxmaker/core/engrave"), file.text()]);
    const raw = importSvg(text);
    if (!raw.fill && !raw.lines) return { problem: "empty" };
    const art = cleanArtwork({ name: file.name, fill: raw.fill, lines: raw.lines, size: raw.size });
    return art ? { art } : { problem: "tooBig" };
  } catch {
    return { problem: "failed" };
  }
}

export function UploadChip({ label, hint, onArtwork }: { label: string; hint?: string; onArtwork: (a: PatternArtwork) => void }) {
  const { t, num } = useT();
  const [problem, setProblem] = useState<"failed" | "empty" | "tooBig" | null>(null);
  const onFile = async (file: File | undefined) => {
    if (!file) return;
    const r = await readArtwork(file);
    setProblem("problem" in r ? r.problem : null);
    if ("art" in r) onArtwork(r.art);
  };
  return (
    <>
      <label className="chip file-chip" title={hint ?? t("patterns.uploadHint")}>
        <input type="file" accept=".svg,image/svg+xml" onChange={(e) => { void onFile(e.target.files?.[0]); e.target.value = ""; }} />
        <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden>
          <path d="M10 14V4M6 8l4-4 4 4M3 16h14" fill="none" stroke="currentColor" strokeWidth="1.6" />
        </svg>
        {label}
      </label>
      {problem === "empty" && <p className="hint">{t("patterns.importEmpty")}</p>}
      {problem === "failed" && <p className="hint">{t("patterns.importFailed")}</p>}
      {problem === "tooBig" && (
        <p className="hint">{t("patterns.importTooBig", { mb: MAX_FILE / 1024 / 1024, points: num(MAX_ARTWORK_POINTS) })}</p>
      )}
    </>
  );
}
