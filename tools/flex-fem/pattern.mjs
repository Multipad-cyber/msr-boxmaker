// The cut lines of one stretch of bend pattern, from the app's own flexLines,
// as JSON: node pattern.mjs <spacing> <gap> <piece> <height> <lines> <overhang>
import { fileURLToPath, pathToFileURL } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const { flexLines } = await import(pathToFileURL(join(here, "../../packages/core/src/flex.ts")).href);
const [S, gap, piece, height, lines, overhang] = process.argv.slice(2).map(Number);
// Exactly `lines` lines, centred: the first half a spacing in from u = 0.
const span = S * lines;
const cuts = flexLines(0, span + 1e-9, 0, height, { distance: S, connection: gap, width: piece }, overhang);
console.log(JSON.stringify({ span, cuts }));
