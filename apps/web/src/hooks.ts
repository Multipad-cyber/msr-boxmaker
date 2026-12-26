import { useMemo } from "react";
import { boxDesign, buildBox, designBounds, outerSize, partsBounds } from "@boxmaker/core";
import { useStore } from "./store";

/** The solved box. Stays the same object while only engravings change. */
export function useSolved() {
  const g = useStore((s) => s.geometry);
  return useMemo(() => {
    const design = boxDesign(g);
    const solved = buildBox(g, {
      fingerWidth: g.fingerWidth,
      minFingers: g.minFingers,
      fingerOverhang: g.fingerOverhang,
      kerf: useStore.getState().kerf,
    });
    // Long fingers reach past the box, so the handles step back that much too.
    const nominal = designBounds(design.panels);
    const cut = partsBounds(solved.parts);
    const bounds = {
      min: nominal.min.map((m, i) => Math.min(m, cut.min[i])) as [number, number, number],
      max: nominal.max.map((m, i) => Math.max(m, cut.max[i])) as [number, number, number],
    };
    return { ...solved, design, size: outerSize(g), bounds };
  }, [g]);
}
