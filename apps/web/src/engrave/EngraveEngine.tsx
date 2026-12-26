import { useEffect } from "react";
import { allMarks } from "@boxmaker/core/engrave";
import { useStore } from "../store";
import { useSolved } from "../hooks";

/**
 * Keeps the engraving marks (for cut layout and export) up to date. Renders
 * nothing. Recomputes shortly after changes stop rather than on every drag
 * step: the 3D view gives live feedback, the cut layout can follow a moment later.
 */
export function EngraveEngine() {
  const { parts } = useSolved();
  const engravings = useStore((s) => s.params.engravings);
  useEffect(() => {
    const timer = setTimeout(() => {
      useStore.getState().setMarks(engravings.length > 0 ? allMarks(parts, engravings) : null);
    }, 150);
    return () => clearTimeout(timer);
  }, [parts, engravings]);
  return null;
}
