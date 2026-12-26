import { describe, expect, it } from "vitest";
import { type BoxParams, type Divider, DEFAULT_BOX, buildBox, dividerMeeting, innerRange, runExtent } from "./box.js";
import {
  DIVIDER_PRESETS, addPiece, addRun, dividerPieces, evenOut, movePiece, moveRun, normalizeDividers, pieceGaps, pieceOf,
  presetDividers, removePiece, removeRun,
} from "./compartments.js";

const box = (dividers: Divider[] = []): BoxParams => ({ ...DEFAULT_BOX, dividers });
const withPreset = (name: (typeof DIVIDER_PRESETS)[number]) => box(presetDividers(DEFAULT_BOX, name, 3));
const opts = { fingerWidth: 12, minFingers: 0, fingerOverhang: 0, kerf: 0 };
const [W, D] = [innerRange(DEFAULT_BOX, "x"), innerRange(DEFAULT_BOX, "y")].map(([a, b]) => b - a);
const runs = (p: BoxParams, axis: "x" | "y") => p.dividers.filter((d) => d.axis === axis).sort((a, b) => a.position - b.position);
const extent = (p: BoxParams, d: Divider) => runExtent(p, d);

describe("divider presets", () => {
  it("split the box into even compartments", () => {
    const p = withPreset("grid3x2");
    const xs = runs(p, "x"), ys = runs(p, "y");
    expect(xs).toHaveLength(2);
    expect(ys).toHaveLength(1);
    const room = (W - 2 * 3) / 3;
    expect(xs[0].position).toBeCloseTo(room + 1.5, 6);
    expect(xs[1].position - xs[0].position).toBeCloseTo(room + 3, 6);
    // Full lines cross: slotted into each other halfway.
    for (const x of xs) expect(dividerMeeting(p, x, ys[0])).toBe("halving");
  });
  it("let dividers end on others where the layout says", () => {
    const p = withPreset("threeOverTwo");
    const [y] = runs(p, "y");
    expect(extent(p, y)).toEqual([0, W]);
    const xs = runs(p, "x");
    expect(xs).toHaveLength(3);
    for (const x of xs) expect(dividerMeeting(p, x, y)).toBe("end");
    // One stops at the y divider from the front, two start there and run to the back.
    const front = xs.filter((x) => extent(p, x)[0] === 0), back = xs.filter((x) => extent(p, x)[1] === D);
    expect(front).toHaveLength(1);
    expect(back).toHaveLength(2);
    expect(extent(p, front[0])[1]).toBeCloseTo(y.position, 6);
  });
  it("build into boxes with no warnings, every board one piece", () => {
    for (const name of DIVIDER_PRESETS) {
      const solved = buildBox(withPreset(name), opts);
      expect(solved.warnings, name).toEqual([]);
      for (const part of solved.parts) expect(part.regions, `${name} ${part.panel.name}`).toHaveLength(1);
    }
  });
  it("finger a divider ending on another into it, through slots, as into a wall", () => {
    const p = withPreset("oneTwo");
    const [x] = runs(p, "x"), [y] = runs(p, "y");
    const parts = buildBox(p, opts).parts;
    const through = parts.find((q) => q.panel.id === x.id)!, ending = parts.find((q) => q.panel.id === y.id)!;
    expect(through.regions[0].holes.length).toBeGreaterThan(0);
    // It reaches to the far face of the one it ends on.
    const xc = innerRange(p, "x")[0] + x.position;
    expect(ending.panel.uRange[0]).toBeCloseTo(xc - x.thickness / 2, 6);
  });
});

describe("divider pieces", () => {
  it("are the stretches between where others meet a board", () => {
    expect(dividerPieces(withPreset("grid2x2"))).toHaveLength(4);
    expect(dividerPieces(withPreset("grid3x3"))).toHaveLength(12);
    // The one ending on another is one piece; the one it ends on is two.
    expect(dividerPieces(withPreset("oneTwo"))).toHaveLength(3);
  });
  it("keep old dividers, wall to wall, as they were", () => {
    const old = [{ id: "a", axis: "x", position: 60, thickness: 3 }, { id: "b", axis: "y", position: 40, thickness: 4 }] as Divider[];
    expect(normalizeDividers(box(old))).toEqual(old);
  });
  it("come out, joining the compartments on either side", () => {
    const p = withPreset("grid2x2");
    const [x] = runs(p, "x"), [y] = runs(p, "y");
    const left = dividerPieces(p).find((q) => q.run === y.id && q.from === 0)!;
    const q = box(removePiece(p, left.key));
    const [y2] = runs(q, "y");
    expect(y2.id).toBe(y.id);
    expect(y2.from).toBe(x.id);
    expect(extent(q, y2)).toEqual([x.position, W]);
    expect(dividerMeeting(q, runs(q, "x")[0], y2)).toBe("end");
  });
  it("take what ends only on them out with them", () => {
    const p = withPreset("oneTwo");
    const [x] = runs(p, "x");
    expect(removeRun(p, x.id)).toEqual([]);
    // Its back piece alone: the y divider still ends on the front one, at its end.
    const back = dividerPieces(p).find((q) => q.run === x.id && q.to === D)!;
    const q = box(removePiece(p, back.key));
    expect(q.dividers).toHaveLength(2);
    expect(extent(q, runs(q, "x")[0])[1]).toBeCloseTo(runs(q, "y")[0].position, 6);
  });
  it("move on their own, the rest of the board staying", () => {
    const p = withPreset("grid3x2");
    const [x1] = runs(p, "x"), [y] = runs(p, "y");
    const back = dividerPieces(p).find((q) => q.run === x1.id && q.to === D)!;
    const moved = movePiece(p, back.key, back.position + 8);
    const q = box(moved.dividers);
    // The moved piece keeps the board's id; the front piece stays where it was.
    const mine = q.dividers.find((d) => d.id === x1.id)!;
    expect(mine.position).toBeCloseTo(x1.position + 8, 6);
    expect(extent(q, mine)).toEqual([y.position, D]);
    const front = runs(q, "x").find((d) => d.id !== x1.id && Math.abs(d.position - x1.position) < 1e-6)!;
    expect(extent(q, front)).toEqual([0, y.position]);
    expect(pieceOf(q, moved.key)?.position).toBeCloseTo(x1.position + 8, 6);
    const solved = buildBox(q, opts);
    expect(solved.warnings).toEqual([]);
  });
  it("move back into line, and are one board again", () => {
    const p = withPreset("grid3x2");
    const [x1] = runs(p, "x");
    const back = dividerPieces(p).find((q) => q.run === x1.id && q.to === D)!;
    const there = movePiece(p, back.key, back.position + 8);
    const again = movePiece(box(there.dividers), there.key, back.position + 0.4);
    expect(runs(box(again.dividers), "x")).toHaveLength(2);
    expect(box(again.dividers).dividers.find((d) => d.id === x1.id)).toEqual(x1);
  });
  it("bring the divider they ended on along where it has to reach", () => {
    const p = withPreset("oneTwo");
    const [x] = runs(p, "x"), [y] = runs(p, "y");
    const front = dividerPieces(p).find((q) => q.run === x.id && q.from === 0)!;
    // Left, away from the y divider: it reaches over to the moved piece.
    const left = box(movePiece(p, front.key, front.position - 10).dividers);
    expect(extent(left, left.dividers.find((d) => d.id === y.id)!)[0]).toBeCloseTo(x.position - 10, 6);
    // Right, along it: the back piece still holds it, and the moved piece ends on it.
    const right = box(movePiece(p, front.key, front.position + 10).dividers);
    const y2 = right.dividers.find((d) => d.id === y.id)!;
    expect(extent(right, y2)[0]).toBeCloseTo(x.position, 6);
    const moved = right.dividers.find((d) => d.axis === "x" && Math.abs(d.position - x.position - 10) < 1e-6)!;
    expect(dividerMeeting(right, moved, y2)).toBe("end");
    // Without the back piece, nothing holds the y divider at the old place: it is cut back.
    const alone = box(removePiece(p, dividerPieces(p).find((q) => q.run === x.id && q.to === D)!.key));
    const front2 = dividerPieces(alone).find((q) => q.axis === "x")!;
    const cut = box(movePiece(alone, front2.key, front2.position + 10).dividers);
    expect(extent(cut, cut.dividers.find((d) => d.axis === "y")!)[0]).toBeCloseTo(x.position + 10, 6);
    for (const q of [left, right, cut]) expect(buildBox(q, opts).warnings).toEqual([]);
  });
  it("stop short of the dividers beside them", () => {
    const p = withPreset("across3");
    const [x1, x2] = runs(p, "x");
    const piece = dividerPieces(p).find((q) => q.run === x1.id)!;
    const q = box(movePiece(p, piece.key, x2.position).dividers);
    expect(q.dividers.find((d) => d.id === x1.id)!.position).toBeCloseTo(x2.position - 3 - 2, 6);
    expect(pieceGaps(q, pieceOf(q, dividerPieces(q).find((r) => r.run === x1.id)!.key)!)[1]).toBeCloseTo(2, 6);
  });
  it("split the compartment they are added in, wall or divider to wall or divider", () => {
    const p = withPreset("grid2x2");
    const [x] = runs(p, "x"), [y] = runs(p, "y");
    // Back left: from the y divider to the back wall.
    const added = addPiece(p, "x", [x.position / 2, (y.position + D) / 2], 3);
    const q = box(added.dividers);
    const piece = pieceOf(q, added.key)!;
    expect(piece.position).toBeCloseTo(x.position / 2, 6);
    expect([piece.from, piece.to]).toEqual([y.position, D]);
    expect(buildBox(q, opts).warnings).toEqual([]);
  });
  it("move a whole board with what ends on it", () => {
    const p = withPreset("oneTwo");
    const [x] = runs(p, "x"), [y] = runs(p, "y");
    const q = box(moveRun(p, x.id, x.position + 15));
    expect(extent(q, q.dividers.find((d) => d.id === y.id)!)[0]).toBeCloseTo(x.position + 15, 6);
  });
  it("even out the lines beside a piece", () => {
    const p = box(addRun(box(addRun(box(), "x", 20, 3).dividers), "x", 40, 3).dividers);
    const piece = dividerPieces(p)[0];
    const q = box(evenOut(p, piece));
    const [a, b] = runs(q, "x").map((d) => d.position);
    expect(a).toBeCloseTo((W - 6) / 3 + 1.5, 6);
    expect(b - a).toBeCloseTo((W - 6) / 3 + 3, 6);
  });
});
