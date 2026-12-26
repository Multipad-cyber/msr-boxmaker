import { describe, expect, it } from "vitest";
import { loopBounds, pointInLoop, type Vec2 } from "./geometry.js";
import {
  DISC_RADIUS, FORM_RADII, KERF_STEPS, KEY_WIDTH, bendForms, bendTest, fitWood, flatReading, kerfTest, stripSpacings, testSheetSvg, type TestSheet,
} from "./testCuts.js";

const sheets: [string, TestSheet][] = [1, 3, 4, 6, 8, 12].flatMap((t): [string, TestSheet][] => [[`kerf ${t}`, kerfTest(t)], [`bend ${t}`, bendTest(t, 0.15)]]);
sheets.push(["forms", bendForms()]);

describe("test sheets", () => {
  it.each(sheets)("%s: pieces on the sheet, apart, their marks on them", (_, sheet) => {
    const boxes = sheet.pieces.map((p) => loopBounds(p.cut.flat()));
    boxes.forEach((b, i) => {
      expect(Math.min(b.x0, b.y0)).toBeGreaterThan(-1e-6);
      expect(b.x1).toBeLessThan(sheet.width + 1e-6);
      expect(b.y1).toBeLessThan(sheet.height + 1e-6);
      for (const o of boxes.slice(i + 1)) expect(b.x1 < o.x0 || o.x1 < b.x0 || b.y1 < o.y0 || o.y1 < b.y0).toBe(true);
      const p = sheet.pieces[i], outline = p.cut.at(-1)!;
      expect(outline[0]).toEqual(outline.at(-1));
      // Scale ticks start on the rim itself.
      const inside = ([x, y]: Vec2) => pointInLoop([x, y], outline) || outline.some((q, k) => k > 0 && near([x, y], outline[k - 1], q));
      for (const q of p.score.flat()) expect(inside(q)).toBe(true);
    });
  });

  it("writes every line, on the layers' colours", () => {
    const sheet = bendTest(4, 0.1), svg = testSheetSvg(sheet, { cut: "#ff0000" });
    expect(svg.match(/<path/g)).toHaveLength(sheet.pieces.reduce((n, p) => n + p.cut.length + p.bend.length + p.score.length, 0));
    expect(svg).toContain('stroke="#ff0000"');
    expect(svg).not.toContain("NaN");
  });
});

function near(p: Vec2, a: Vec2, b: Vec2): boolean {
  const d: Vec2 = [b[0] - a[0], b[1] - a[1]], l = d[0] ** 2 + d[1] ** 2 || 1;
  const s = Math.max(0, Math.min(1, ((p[0] - a[0]) * d[0] + (p[1] - a[1]) * d[1]) / l));
  return Math.hypot(p[0] - a[0] - s * d[0], p[1] - a[1] - s * d[1]) < 0.05;
}

describe("kerf card", () => {
  it("notch k grips as a box drawn for kerf k, whatever the beam", () => {
    const [card, key] = kerfTest(4).pieces;
    const xs = card.cut[0].slice(1, 1 + 4 * KERF_STEPS.length);
    const body = loopBounds(key.cut[0]);
    expect(body.x1 - body.x0).toBeCloseTo(KEY_WIDTH, 9);
    const finger = key.cut[0][3][0] - key.cut[0][2][0], beam = 0.17;
    KERF_STEPS.forEach((k, i) => {
      const notch = xs[4 * i + 2][0] - xs[4 * i][0];
      // In a box: finger + k, less the beam, in a notch - k, plus the beam.
      expect(finger - beam - (notch + beam)).toBeCloseTo(2 * (k - beam), 9);
    });
  });
});

describe("what the strips say", () => {
  it("poplar's own readings (tools/flex-test) come out as poplar", () => {
    // Held to, by board and spacing; the plates went on past R35 then.
    const read: Record<number, [number, number][]> = { 4: [[3, 12], [4, 20]], 6: [[1.5, 8], [2, 12], [3, 25], [4, 30]], 8: [[2, 16], [3, 25]] };
    const found = Object.entries(read).map(([t, l]) => fitWood(+t, l.map(([spacing, held]) => ({ spacing, held }))).stiffness!);
    for (const s of found) { expect(s).toBeGreaterThan(0.8); expect(s).toBeLessThan(1.25); }
    expect(found.reduce((a, b) => a + b) / found.length).toBeCloseTo(1, 0);
  });

  it("poplar's disc readings at R25 give about its K-factor", () => {
    // 6 mm: S1.5 at 73, S2 at 75, S3 at 72. 8 mm: 72 and 72.
    const k6 = fitWood(6, [{ spacing: 1.5, scale: 73 }, { spacing: 2, scale: 75 }, { spacing: 3, scale: 72 }]).k!;
    const k8 = fitWood(8, [{ spacing: 2, scale: 72 }, { spacing: 3, scale: 72 }]).k!;
    for (const k of [k6, k8]) { expect(k).toBeGreaterThan(0.17); expect(k).toBeLessThan(0.37); }
  });

  it.each([1, 3, 4, 6, 8, 10])("on %s mm board the forms can tell a soft wood from a hard one", (t) => {
    const s = stripSpacings(t);
    expect(new Set(s).size).toBe(3);
    for (const stiffness of [0.7, 1, 1.5]) {
      const readings = s.map((spacing) => {
        const holds = (6.1 * stiffness * t ** 1.25 * spacing ** 1.85) / 23.5;
        return { spacing, held: FORM_RADII.find((r) => r >= holds) };
      });
      const got = fitWood(t, readings).stiffness;
      if (t <= 8 && t >= 3) expect(Math.abs(Math.log(got! / stiffness))).toBeLessThan(0.25);
    }
  });

  it("gives back the K-factor a strip was bent with", () => {
    for (const k of [0.1, 0.27, 0.5]) {
      const spacing = 2, flat = flatReading(spacing), first = 80 - flat, angle = (flat - first) / (DISC_RADIUS + k * 4);
      expect(fitWood(4, [{ spacing, scale: first + angle * DISC_RADIUS }]).k).toBeCloseTo(k, 2);
    }
  });

  it("says nothing without readings, or from ones no wood gives", () => {
    expect(fitWood(4, [{ spacing: 2 }])).toEqual({ stiffness: null, k: null });
    expect(fitWood(4, [{ spacing: 2, scale: 20 }, { spacing: 3, scale: 95 }]).k).toBeNull();
  });
});
