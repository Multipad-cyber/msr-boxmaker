import { describe, expect, it } from "vitest";
import { type BoxParams, DEFAULT_BOX, newDividerThickness } from "./box.js";

const box = (dividers: number[], patch: Partial<BoxParams> = {}): BoxParams => ({
  ...DEFAULT_BOX, ...patch,
  dividers: dividers.map((thickness, i) => ({ id: `divider-${i + 1}`, axis: "x", position: 20 * (i + 1), thickness })),
});
const walls = (front: number, back: number, left: number, right: number) =>
  ({ thickness: { ...DEFAULT_BOX.thickness, front, back, left, right } });

describe("the thickness of a new divider", () => {
  it("is the walls' for the first one", () => {
    expect(newDividerThickness(box([], walls(5, 5, 5, 5)))).toBe(5);
    expect(newDividerThickness(box([], walls(6, 4, 4, 4)))).toBe(4);
  });
  it("is the many-sided box's wall thickness, whatever the rectangle's walls have", () => {
    const thickness = { ...DEFAULT_BOX.thickness, wall: 6 };
    expect(newDividerThickness(box([], { shape: "polygon", sides: 6, thickness }))).toBe(6);
  });
  it("is that of the dividers there are, not the walls'", () => {
    expect(newDividerThickness(box([3], walls(6, 6, 6, 6)))).toBe(3);
  });
  it("is that of most dividers when they are mixed", () => {
    expect(newDividerThickness(box([3, 5, 5]))).toBe(5);
    expect(newDividerThickness(box([5, 5, 3]))).toBe(5);
  });
  it("is the last one's where as many have one as another", () => {
    expect(newDividerThickness(box([3, 5]))).toBe(5);
    expect(newDividerThickness(box([3, 5, 5, 3]))).toBe(3);
  });
});
