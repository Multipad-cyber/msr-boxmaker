// window.boxmaker: the box, for an AI assistant (or anyone) driving the page
// with JavaScript. What it can do is described in llms.md, which is also in
// the page itself.

import {
  type SvgOptions, DEFAULT_BOX, buildBox, innerSize, layoutParts, layoutToLightBurn, layoutToSvg, openingSafeRect, outerSize, withFaces,
} from "@boxmaker/core";
import { openDesign, parseSaved, savedState, shareLink, useStore } from "./store";
import { panelLabel, translate, warningText } from "./i18n";
import { VERSION } from "./version";
import guide from "./llms.md?raw";

type Given = Record<string, any>;
const r1 = (n: number) => Math.round(n * 10) / 10;
const en = (key: Parameters<typeof translate>[1], vars?: Record<string, string | number>) => translate("en", key, vars);

/** The parts and how they are cut, from the design as it is now. */
function solve() {
  const s = useStore.getState(), p = s.params;
  const cut = { kerf: s.kerf, innerCorners: s.innerCorners, toolDiameter: s.toolDiameter };
  const solved = buildBox(p, { fingerWidth: p.fingerWidth, minFingers: p.minFingers, fingerOverhang: p.fingerOverhang, kerf: s.kerf });
  return { s, p, cut, solved, layout: layoutParts(solved.parts, cut) };
}

function report(ignored: string[] = []) {
  const { p, solved, layout } = solve();
  const size = ({ width, depth, height }: { width: number; depth: number; height: number }) => ({ width: r1(width), depth: r1(depth), height: r1(height) });
  return {
    outer: size(outerSize(p)),
    inner: size(innerSize(p)),
    warnings: [...new Set(solved.warnings.map((w) => warningText(en, p, w)))],
    ignored,
    // A bent wall's flat stretches are named on their own: openings go on those.
    boards: withFaces(solved.parts).map(({ panel }) => {
      const area = openingSafeRect(p, panel.id);
      return {
        id: panel.id, name: panelLabel(en, p, panel.id), thickness: panel.thickness,
        ...(area && area.x1 > area.x0 && area.y1 > area.y0 ? { openingArea: [area.x0, area.y0, area.x1, area.y1].map(r1) } : {}),
      };
    }),
    sheet: { width: r1(layout.width), height: r1(layout.height) },
  };
}

const ENVELOPE = ["params", "kerf", "innerCorners", "toolDiameter"];

/** A design with its envelope, whether it came with one or not. */
const wrapped = (d: Given): Given => (d && typeof d === "object" && !("params" in d) && !ENVELOPE.some((k) => k in d) ? { params: d } : d ?? {});

/** Names in a design that the app does not know. */
const unknown = (d: Given): string[] => [
  ...Object.keys(d).filter((k) => !ENVELOPE.includes(k)),
  ...Object.keys(d.params ?? {}).filter((k) => !(k in DEFAULT_BOX)),
  ...Object.keys(d.params?.thickness ?? {}).filter((k) => !(k in DEFAULT_BOX.thickness)).map((k) => `thickness.${k}`),
];

const exportOptions = (): SvgOptions => {
  const s = useStore.getState();
  return { labels: s.exportLabels, marks: s.marks ?? undefined, colors: s.layerColors, scaleBar: s.exportScale && { length: 100, label: "100 mm" } };
};

const api = {
  version: VERSION,
  guide,
  get: () => structuredClone(savedState(useStore.getState())),
  set(design: Given) {
    const d = wrapped(design);
    openDesign(parseSaved(d));
    return report(unknown(d));
  },
  change(patch: Given) {
    const d = wrapped(patch), now = savedState(useStore.getState());
    openDesign(parseSaved({
      ...now, ...d,
      params: {
        ...now.params, ...d.params,
        thickness: { ...now.params.thickness, ...d.params?.thickness },
        flex: { ...now.params.flex, ...d.params?.flex },
      },
    }));
    return report(unknown(d));
  },
  check: () => report(),
  link: shareLink,
  svg() {
    const { cut, layout } = solve();
    return layoutToSvg(layout, { ...cut, ...exportOptions() });
  },
  lightburn() {
    const { cut, layout } = solve();
    return layoutToLightBurn(layout, { ...cut, ...exportOptions() });
  },
};

declare global { interface Window { boxmaker: typeof api } }
window.boxmaker = api;
