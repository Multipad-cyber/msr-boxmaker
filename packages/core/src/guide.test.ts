// @ts-ignore - the package has no Node types: nothing but this test reads a file.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { BOX_SHAPES, BOX_STYLES, DEFAULT_BOX, OPENING_SHAPES } from "./box.js";
import { CUT_STYLES } from "./flex.js";
import { PATTERNS } from "./patterns/index.js";

// The guide for AI assistants is written by hand: this keeps its names those the app has.
const guide = readFileSync(new URL("../../../apps/web/src/llms.md", import.meta.url), "utf8");

describe("the guide for AI assistants", () => {
  it("names every shape, lid, opening, pattern and cut style", () => {
    for (const { id } of [...BOX_SHAPES, ...BOX_STYLES, ...OPENING_SHAPES]) expect(guide).toContain(`"${id}"`);
    for (const id of [...CUT_STYLES, ...PATTERNS.map((p) => p.id).filter((x) => x !== "artwork")]) expect(guide).toContain(`\`${id}\``);
  });
  it("gives examples that are JSON, with fields the box has", () => {
    const examples = [...guide.matchAll(/```json\n([\s\S]*?)```/g)].map((m) => JSON.parse(m[1]));
    expect(examples.length).toBeGreaterThan(4);
    for (const e of examples) for (const key of Object.keys(e.params)) expect(Object.keys(DEFAULT_BOX)).toContain(key);
  });
});
