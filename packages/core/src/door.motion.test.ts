// The motion check for hinged lids on a door hinge: every layout of the grid is opened step by
// step and must not run into itself. Slow; run with `npm run test:motion`.

import { describe, expect, it } from "vitest";
import { type BoxParams, DEFAULT_BOX, chestFits } from "./index.js";
import { DIVIDERS, boxes, describeHit, grid, lidHits } from "./testing/motion.js";

const SIDES = (["back", "front", "left", "right"] as const).map((s): [string, Partial<BoxParams>] => [`on the ${s}`, { hingeSide: s }]);
const LEAVES: [string, Partial<BoxParams>][] = [["", { twoLeaves: false }], ["in two leaves", { twoLeaves: true }]];

const EXTRA: [string, Partial<BoxParams>][] = [["", {}], ["with latches all round", { latchOnFree: true, latchOnEnds: true }]];

describe("a hinged lid on a door hinge opens without running into anything", () => {
  const base = { ...DEFAULT_BOX, lid: "chest", hingeStyle: "door", lidHeight: 25, minFingers: 2 } as BoxParams;
  const layouts = grid(boxes(base, DEFAULT_BOX.thickness), SIDES, LEAVES, EXTRA, DIVIDERS)
    .map(([n, o]): [string, BoxParams] => [n, { ...base, ...o }])
    .filter(([, p]) => chestFits(p));
  it.each(layouts)("%s", (_, p) => {
    expect(lidHits(p).map((h) => describeHit(p, h))).toEqual([]);
  }, 120_000);
});
