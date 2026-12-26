import { describe, expect, it } from "vitest";
import { DEFAULT_BOX, boxDesign, buildBox, designBounds, partsBounds } from "./index.js";

describe("partsBounds", () => {
  // The height arrow stands on max z: a wall's offset along x is no height.
  for (const extra of [{}, { corners: "rounded" as const }, { shape: "stadium" as const }]) {
    it(`stays within the box's height: ${JSON.stringify(extra)}`, () => {
      const g = { ...DEFAULT_BOX, ...extra };
      const cut = partsBounds(buildBox(g, {
        fingerWidth: g.fingerWidth, minFingers: g.minFingers, fingerOverhang: g.fingerOverhang, kerf: 0,
      }).parts);
      const nominal = designBounds(boxDesign(g).panels);
      expect(cut.max[2]).toBeLessThan(nominal.max[2] + 1);
      expect(cut.max[0]).toBeLessThan(nominal.max[0] + 1);
    });
  }
});
