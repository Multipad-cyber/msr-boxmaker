// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import {
  type BoxParams, type Engraving, DEFAULT_BOX, boxDesign, faceToWorld, layoutParts, layoutToSvg,
  regionArea, solveAssembly,
} from "../index.js";
import {
  allMarks, apply, artworkPointAt, artworkRoutes, decodePath, engravingMarks, importSvg, outerFaces,
  placeAt, reanchor, sharedEdge,
} from "./index.js";

const solve = (p: BoxParams) => solveAssembly(boxDesign(p), { fingerWidth: p.fingerWidth, minFingers: 1 }).parts;
const box: BoxParams = { ...DEFAULT_BOX, lid: "fixed" }; // 200 x 140 x 90, walls 4 mm
const parts = solve(box);

/** A filled rectangle w x h as artwork. */
const rectArt = (w: number, h: number, extra: Partial<Engraving> = {}): Engraving => ({
  id: "e1", name: "rect", fill: `M${-w / 2} ${-h / 2}L${w / 2} ${-h / 2}L${w / 2} ${h / 2}L${-w / 2} ${h / 2}Z`, lines: "",
  size: [w, h], panel: "front", center: [100, 45], width: w, rotation: 0, mirror: false, wrap: true, ...extra,
});
const area = (marks: Map<string, { fill: { outer: [number, number][]; holes: [number, number][][] }[] }>, id: string) =>
  (marks.get(id)?.fill ?? []).reduce((s, r) => s + regionArea(r), 0);
const close = (a: number[], b: number[], eps = 1e-6) => a.every((v, i) => Math.abs(v - b[i]) < eps);

describe("faces", () => {
  it("face coordinates read naturally from outside (a × b = outward normal)", () => {
    for (const p of solve({ ...box, lid: "liftoff" }).map((x) => x.panel).filter((x) => x.outside)) {
      const o = faceToWorld(p, [0, 0]), a = faceToWorld(p, [1, 0]), b = faceToWorld(p, [0, 1]);
      const da = a.map((v, i) => v - o[i]), db = b.map((v, i) => v - o[i]);
      const cross = [da[1] * db[2] - da[2] * db[1], da[2] * db[0] - da[0] * db[2], da[0] * db[1] - da[1] * db[0]].map((v) => v + 0);
      const outward = [0, 0, 0];
      outward[p.normal] = p.outside!;
      expect(cross, p.id).toEqual(outward);
    }
  });

  it("finds shared edges between neighbouring faces only", () => {
    const f = new Map(outerFaces(parts).map((x) => [x.panel.id, x]));
    expect(sharedEdge(f.get("front")!, f.get("right")!)).not.toBeNull();
    expect(sharedEdge(f.get("front")!, f.get("top")!)).not.toBeNull();
    expect(sharedEdge(f.get("front")!, f.get("back")!)).toBeNull();
    const lid = new Map(outerFaces(solve({ ...box, lid: "liftoff" })).map((x) => [x.panel.id, x]));
    expect(sharedEdge(lid.get("front")!, lid.get("lid-front")!)).toBeNull();
  });
});

describe("wrapping across edges", () => {
  it("artwork over the front-right edge continues on the right wall, same size", () => {
    const e = rectArt(40, 20, { center: [200, 45] }); // centred on the edge
    const marks = engravingMarks(parts, e);
    const front = area(marks, "front"), right = area(marks, "right");
    // Each side gets about half; only the 4 mm corner strip loses finger end grain.
    for (const a of [front, right]) {
      expect(a).toBeGreaterThan(400 - 20 * 4);
      expect(a).toBeLessThanOrEqual(400 + 1e-6);
    }
    // Continuity: the artwork point 5 mm right of centre lies 5 mm around the corner.
    const toRight = artworkRoutes(parts, e).find((r) => r.panelId === "right")!.transform;
    expect(close(apply(toRight, [5, 0]), [5, 45])).toBe(true);
  });

  it("without wrap the artwork stops at the edge", () => {
    const marks = engravingMarks(parts, rectArt(40, 20, { center: [200, 45], wrap: false }));
    expect([...marks.keys()]).toEqual(["front"]);
  });

  it("wraps over the top edge onto the lid of a closed box", () => {
    const marks = engravingMarks(parts, rectArt(20, 20, { center: [100, 90] }));
    expect(area(marks, "top")).toBeGreaterThan(200 - 20 * 4);
  });

  it("a band around all four walls closes on the back, without double engraving", () => {
    const perimeter = 2 * (200 + 140);
    const e = rectArt(perimeter, 10, { center: [100, 45] });
    const marks = engravingMarks(parts, e);
    for (const id of ["front", "right", "back", "left"]) expect(marks.has(id), id).toBe(true);
    const total = ["front", "right", "back", "left"].reduce((s, id) => s + area(marks, id), 0);
    // The whole band lands on the box, minus the four corner strips' end grain.
    expect(total).toBeGreaterThan(perimeter * 10 - 4 * 2 * 4 * 10);
    expect(total).toBeLessThanOrEqual(perimeter * 10 + 1e-6);
    // Too long a band would reach the back from both sides: still engraved once.
    const long = engravingMarks(parts, rectArt(perimeter + 100, 10, { center: [100, 45] }));
    expect(area(long, "back")).toBeLessThanOrEqual(200 * 10 + 1e-6);
  });

  it("re-anchoring keeps the artwork exactly where it is", () => {
    const e = rectArt(40, 20, { center: [190, 50], rotation: 15 });
    const r = reanchor(parts, e, "right");
    expect(r.panel).toBe("right");
    const a = engravingMarks(parts, e), b = engravingMarks(parts, r);
    for (const id of ["front", "right"]) expect(area(b, id)).toBeCloseTo(area(a, id), 3);
  });

  it("dragging: the grabbed artwork point follows the cursor across the edge", () => {
    const e = rectArt(40, 20, { center: [180, 45] });
    const grab = artworkPointAt(parts, e, "front", [185, 45])!; // 5 mm right of centre
    const moved = placeAt(parts, e, "right", [10, 50], grab);
    expect(moved.panel).toBe("right");
    expect(close(artworkPointAt(parts, moved, "right", [10, 50])!, grab)).toBe(true);
  });
});

describe("export", () => {
  it("puts engravings in their own colour, in the part's group, before its outline", () => {
    const marks = allMarks(parts, [rectArt(40, 20)]);
    const svg = layoutToSvg(layoutParts(parts), { marks, colors: { engrave: "#123456" } });
    const group = svg.slice(svg.indexOf('<g id="part-front"'), svg.indexOf("</g>", svg.indexOf('<g id="part-front"')));
    expect(group).toContain('fill="#123456"');
    // Engraved before the part is cut free.
    expect(group.indexOf('fill="#123456"')).toBeLessThan(group.indexOf('id="front"'));
  });
});

describe("SVG import", () => {
  it("reads shapes, transforms, CSS classes, units and strokes", () => {
    const art = importSvg(`<?xml version="1.0"?>
      <svg xmlns="http://www.w3.org/2000/svg" width="100mm" height="50mm" viewBox="0 0 200 100">
        <style>.dark { fill: #000 } .outline { fill: none; stroke: #f00 }</style>
        <g transform="translate(10 10)">
          <rect class="dark" x="0" y="0" width="40" height="20"/>
          <circle class="outline" cx="100" cy="40" r="20"/>
        </g>
        <path d="M150 80 a10 10 0 1 0 20 0 a10 10 0 1 0 -20 0" fill="#333" fill-rule="evenodd"/>
        <text x="0" y="90">hello</text>
        <script>alert(1)</script>
      </svg>`);
    expect(art.warnings).toEqual(["text"]);
    // 2 user units per mm: the rect is 40 x 20 units = 20 x 10 mm.
    const fill = decodePath(art.fill);
    expect(fill.length).toBe(2); // rect + filled circle path
    const lines = decodePath(art.lines);
    expect(lines.length).toBe(1);
    // Bounds from x=10 (rect) to 170 (path circle) and y=10 to 90: 160 x 80 units = 80 x 40 mm.
    expect(art.size[0]).toBeCloseTo(80, 1);
    expect(art.size[1]).toBeCloseTo(40, 1);
  });

  it("rejects non-SVG input", () => {
    expect(() => importSvg("<html><body>nope</body></html>")).toThrow();
  });
});
