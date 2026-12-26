import { type Engraving, type Vec3, boxDesign, faceRect, placeablePanel, worldToFace } from "@boxmaker/core";
import { importSvg } from "@boxmaker/core/engrave";
import { useStore } from "../store";

const NOTICE: Record<string, string> = {
  text: "engrave.warnText", image: "engrave.warnImage", use: "engrave.warnUse", empty: "engrave.warnEmpty",
};

/**
 * Imports an SVG file as an engraving. Placed where it was dropped (panel +
 * model-space point), else on the selected panel, else on the front.
 */
export function addSvgEngraving(text: string, name: string, at?: { panelId: string; model: Vec3 }) {
  const st = useStore.getState();
  let art: ReturnType<typeof importSvg>;
  try {
    art = importSvg(text);
  } catch {
    st.setEngraveNotice(["engrave.invalid"]);
    return;
  }
  st.setEngraveNotice(art.warnings.map((w) => NOTICE[w]));
  if (art.size[0] <= 0 || art.size[1] <= 0) return;

  const panels = boxDesign(st.params).panels;
  // Artwork goes on flat outsides; dropped on a bent wall it lands on the flat
  // stretch of it underneath, if there is one.
  const outside = panels.filter((p) => p.outside && !p.bend?.length);
  const find = (id?: string | null) => outside.find((p) => p.id === id);
  const dropped = at ? panels.find((p) => p.id === at.panelId) : undefined;
  const under = dropped && at ? placeablePanel(dropped, at.model) : null;
  const landed = under && at ? { ...at, panelId: under.id } : at;
  const panel = find(landed?.panelId) ?? find(st.selected) ?? find("front") ?? outside[0];
  if (!panel) return;
  const r = faceRect(panel);
  const center = landed && landed.panelId === panel.id ? worldToFace(panel, landed.model) : ([(r.x0 + r.x1) / 2, (r.y0 + r.y1) / 2] as const);
  const aspect = art.size[1] / art.size[0];
  // Natural size, but no bigger than 60 % of the face width / 70 % of its height.
  const width = Math.round(Math.min(art.size[0], (r.x1 - r.x0) * 0.6, ((r.y1 - r.y0) * 0.7) / aspect) * 10) / 10;

  let n = 1;
  while (st.params.engravings.some((e) => e.id === `engraving-${n}`)) n++;
  const e: Engraving = {
    id: `engraving-${n}`, name: name.replace(/\.svg$/i, ""), fill: art.fill, lines: art.lines, size: art.size,
    panel: panel.id, center: [center[0], center[1]], width, rotation: 0, mirror: false, wrap: true,
  };
  st.addEngraving(e);
}
