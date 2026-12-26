// The motion check for sliding lids: every layout of the grid is drawn out
// step by step and must not run into anything. Slow; run with `npm run test:motion`.

import { describe, expect, it } from "vitest";
import { type BoxParams, DEFAULT_BOX, slideFits, slideRailsFit } from "./index.js";
import { DIVIDERS, boxes, describeHit, grid, lidHits } from "./testing/motion.js";

const STYLES: [string, Partial<BoxParams>][] = [
  ["in a groove", { slideStyle: "groove", groovePegs: false }],
  ["in a groove, pegged", { slideStyle: "groove", groovePegs: true }],
  ["between rails", { slideStyle: "rails" }],
];
const PULLS = (["slot", "notch", "tab", "none"] as const).map((pull): [string, Partial<BoxParams>] => [`pulled by a ${pull}`, { pull }]);

describe("a sliding lid comes out without running into anything", () => {
  const base = { ...DEFAULT_BOX, lid: "slide", minFingers: 2 } as BoxParams;
  const layouts = grid(boxes(base, DEFAULT_BOX.thickness), STYLES, PULLS, DIVIDERS)
    .map(([n, o]): [string, BoxParams] => [n, { ...base, ...o }])
    .filter(([, p]) => (p.slideStyle === "groove" ? slideFits(p) : slideRailsFit(p)));
  it.each(layouts)("%s", (_, p) => {
    expect(lidHits(p).map((h) => describeHit(p, h))).toEqual([]);
  }, 120_000);
});
