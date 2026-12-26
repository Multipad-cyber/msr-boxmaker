import { describe, expect, it } from "vitest";
import { DEFAULT_LAYER_COLORS, LIGHTBURN_PALETTE, partsToSvg } from "./svg.js";
import { DEFAULT_BOX, buildBox } from "./box.js";

describe("layer colours", () => {
  it("defaults are exact LightBurn palette colours, one layer each", () => {
    const byHex = new Map(LIGHTBURN_PALETTE.map((c) => [c.hex, c.id]));
    const ids = Object.values(DEFAULT_LAYER_COLORS).map((hex) => byHex.get(hex));
    expect(ids).toEqual(["00", "01", "03", "02", "14"]); // cut, engrave, score, label, bend cuts
  });

  it("palette has 30 layers plus the two tool layers", () => {
    expect(LIGHTBURN_PALETTE).toHaveLength(32);
    expect(LIGHTBURN_PALETTE.filter((c) => c.tool).map((c) => c.id)).toEqual(["T1", "T2"]);
    expect(new Set(LIGHTBURN_PALETTE.map((c) => c.hex)).size).toBe(32);
  });
});

describe("the scale bar", () => {
  const parts = buildBox({ ...DEFAULT_BOX, width: 60, depth: 50, height: 40 }, { fingerWidth: 10, minFingers: 1, fingerOverhang: 0, kerf: 0 }).parts;
  it("is 100 mm by default, on its own layer, and the sheet is wide enough for it", () => {
    const svg = partsToSvg(parts);
    expect(svg).toContain('inkscape:label="Scale bar"');
    expect(svg).toContain(">100 mm</text>");
    expect(svg).toMatch(/M0 [\d.]+ V[\d.]+ M0 [\d.]+ H100 /);
  });
  it("takes another length, or none", () => {
    expect(partsToSvg(parts, { scaleBar: { length: 101.6, label: "4 in" } })).toContain("H101.6 ");
    expect(partsToSvg(parts, { scaleBar: false })).not.toContain("Scale bar");
  });
});

describe("grouping", () => {
  it("puts every line of a part in that part's group, so it moves as one", () => {
    const p = { ...DEFAULT_BOX, corners: "rounded" as const, width: 120, depth: 90, height: 50 };
    const parts = buildBox(p, { fingerWidth: 10, minFingers: 1, fingerOverhang: 0, kerf: 0 }).parts;
    const svg = partsToSvg(parts, { colors: { bendCuts: "#abcdef" } });
    const groups = [...svg.matchAll(/<g id="part-([^"]+)"[^>]*>([\s\S]*?)<\/g>/g)];
    expect(groups.map((g) => g[1]).sort()).toEqual(parts.map((q) => q.panel.id).sort());
    for (const [, id, body] of groups) {
      const part = parts.find((q) => q.panel.id === id)!;
      // Its outline, once, and its bend cuts with it.
      expect(body.match(/stroke="#000000"/g)).toHaveLength(1);
      expect(body.includes('stroke="#abcdef"')).toBe(!!part.panel.bendCuts?.length);
    }
    expect(parts.some((q) => q.panel.bendCuts?.length)).toBe(true);
  });
});

describe("ids in the file", () => {
  it("cannot break out of their attribute", () => {
    const { parts } = buildBox({ ...DEFAULT_BOX, dividers: [{ id: 'x"/><script>alert(1)</script><g x="', axis: "x", position: 50, thickness: 3 }] },
      { fingerWidth: 12, minFingers: 0, fingerOverhang: 0, kerf: 0 });
    const svg = partsToSvg(parts);
    expect(svg).not.toContain("<script");
    expect(svg).toContain('id="part-x&#34;/&#62;&#60;script&#62;');
  });
  it("stay as they are for the box's own parts", () => {
    const { parts } = buildBox(DEFAULT_BOX, { fingerWidth: 12, minFingers: 0, fingerOverhang: 0, kerf: 0 });
    expect(partsToSvg(parts)).toContain('<g id="part-front"');
  });
});
