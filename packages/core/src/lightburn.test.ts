import { describe, expect, it } from "vitest";
import { DEFAULT_BOX, buildBox } from "./box.js";
import { type LightBurnOptions, layoutToLightBurn } from "./lightburn.js";
import { layoutParts } from "./svg.js";

const fingers = { fingerWidth: 10, minFingers: 1, fingerOverhang: 0, kerf: 0 };
const { parts } = buildBox({ ...DEFAULT_BOX, width: 60, depth: 50, height: 40 }, fingers);
const layout = layoutParts(parts, { kerf: 0.2 });
const file = (opts: LightBurnOptions = {}) => layoutToLightBurn(layout, { scaleBar: false, ...opts });
const paths = (xml: string, layer: number) =>
  [...xml.matchAll(new RegExp(`<Shape Type="Path" CutIndex="${layer}">([\\s\\S]*?)</Shape>`, "g"))].map((m) => ({
    v: [...m[1].matchAll(/<V vx="([^"]+)" vy="([^"]+)"\/>/g)].map((q) => [Number(q[1]), Number(q[2])]),
    p: [...m[1].matchAll(/<P T="L" p0="(\d+)" p1="(\d+)"\/>/g)].map((q) => [Number(q[1]), Number(q[2])]),
  }));

describe("LightBurn export", () => {
  it("has every outline and hole as a closed path, one group a part, y up", () => {
    const xml = file();
    const loops = layout.placed.flatMap((p) => p.regions.flatMap((r) => [r.outer, ...r.holes]));
    const cut = paths(xml, 0);
    expect(xml.match(/Type="Group"/g)).toHaveLength(layout.placed.length);
    expect(cut).toHaveLength(loops.length);
    cut.forEach(({ v, p }, i) => {
      expect(v).toHaveLength(loops[i].length);
      expect(p).toHaveLength(v.length);
      expect(p[p.length - 1]).toEqual([v.length - 1, 0]);
      v.forEach(([x, y], j) => {
        expect(x).toBeCloseTo(loops[i][j][0], 2);
        expect(y).toBeCloseTo(layout.height - loops[i][j][1], 2);
      });
    });
  });

  it("leaves bend cuts open, and runs them before the outline", () => {
    const round = buildBox({ ...DEFAULT_BOX, corners: "rounded", width: 120, depth: 90, height: 50 }, fingers).parts;
    const xml = layoutToLightBurn(layoutParts(round), { scaleBar: false });
    const bends = paths(xml, 14);
    expect(bends.length).toBeGreaterThan(0);
    expect(bends.some(({ v, p }) => p.length === v.length - 1)).toBe(true);
    expect(xml.indexOf('<index Value="14"/>')).toBeLessThan(xml.indexOf('<index Value="0"/>'));
  });

  it("fills engraving, but never a layer that something else is on too", () => {
    const square: [number, number][] = [[0, 0], [5, 0], [5, 5], [0, 5]];
    const marks = { [parts[0].panel.id]: [{ fill: [{ outer: square, holes: [] }], lines: [] }] };
    expect(file({ marks })).toMatch(/<CutSetting type="Scan">\n<index Value="1"\/>/);
    const shared = file({ marks, colors: { engrave: "#000000" } });
    expect(shared).not.toContain('type="Scan"');
    expect(shared).toMatch(/<CutSetting type="Cut">\n<index Value="0"\/>\n<name Value="Engrave \/ Cut"\/>/);
  });

  it("puts labels on their layer, or on a tool layer, and escapes them", () => {
    expect(file({ labels: true, labelFor: () => 'a"/><b' })).toContain('CutIndex="2" Font="Arial,-1,100,5,50,0,0,0,0,0" Str="a&#34;/&#62;&#60;b"');
    expect(file({ labels: true, colors: { label: "#f36926" } })).toMatch(/<CutSetting type="Tool">\n<index Value="30"\/>/);
  });

  it("draws the scale bar to length", () => {
    const xml = file({ scaleBar: { length: 100, label: "100 mm" } });
    expect(paths(xml, 2).map(({ v }) => v[1][0] - v[0][0])).toEqual([0, 100, 0]);
    expect(xml).toContain('Str="100 mm"');
  });
});
