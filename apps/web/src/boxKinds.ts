// The box types offered on the start screen and in the sidebar carousel.
// A kind is a UI preset over the core's shape + sides. Polygon boxes come as
// two: an even number of sides, where every wall has one across from it,
// parallel; and an odd number, where every wall faces a corner. The side count
// is dialled in the Shape tool, keeping to the kind's parity.

import { type BoxParams, type BoxShape, type Vec2, MAX_SIDES, MIN_SIDES } from "@boxmaker/core";
import type { MessageKey } from "./i18n";

export type BoxKind = "rectangle" | "even" | "odd" | "stadium" | "round";

interface KindDef {
  id: BoxKind;
  shape: BoxShape;
  /** A polygon kind: the side count it starts with, and the parity it keeps. */
  sides?: number;
  name: MessageKey;
  desc: MessageKey;
}

export const BOX_KINDS: KindDef[] = [
  { id: "rectangle", shape: "rectangle", name: "kind.rectangle", desc: "kind.rectangle.desc" },
  { id: "even", shape: "polygon", sides: 6, name: "kind.even", desc: "kind.even.desc" },
  { id: "odd", shape: "polygon", sides: 5, name: "kind.odd", desc: "kind.odd.desc" },
  { id: "stadium", shape: "stadium", name: "kind.stadium", desc: "kind.stadium.desc" },
  { id: "round", shape: "round", name: "kind.round", desc: "kind.round.desc" },
];

/** Which kind a design is: a polygon by the parity of its side count. */
export function kindOf(p: BoxParams): BoxKind {
  if (p.shape === "rectangle") return "rectangle";
  if (p.shape === "stadium") return "stadium";
  if (p.shape === "round") return "round";
  return p.sides % 2 === 0 ? "even" : "odd";
}

/** The fewest sides a polygon kind can have: a square, or a triangle. */
export const minSidesOf = (kind: BoxKind): number => (kind === "even" ? Math.max(4, MIN_SIDES) : MIN_SIDES);

/** A side count moved to the kind's parity, within its bounds and the cap. */
export function sidesFor(kind: BoxKind, n: number, cap = MAX_SIDES): number {
  const odd = kind === "odd";
  let k = Math.round(n);
  if ((k % 2 === 1) !== odd) k += 1;
  let top = Math.min(cap, MAX_SIDES);
  if ((top % 2 === 1) !== odd) top -= 1;
  return Math.max(minSidesOf(kind), Math.min(top, k));
}

/** The parameter change that turns a design into this kind. */
export function kindPatch(kind: BoxKind, p: BoxParams): Partial<BoxParams> {
  const def = BOX_KINDS.find((k) => k.id === kind)!;
  if (def.sides) {
    const keep = p.shape === "polygon" && kindOf(p) === kind;
    return { shape: "polygon", sides: keep ? p.sides : def.sides };
  }
  return { shape: def.shape };
}

/** Top-view outline of a kind's icon, in units around 0,0; y points away from the viewer. */
export function kindOutline(kind: BoxKind, sides?: number): Vec2[] {
  if (kind === "rectangle") return [[-0.75, -0.5], [0.75, -0.5], [0.75, 0.5], [-0.75, 0.5]];
  if (kind === "round") {
    // Round, or as many staves as it has: the outline is the plates either way.
    return Array.from({ length: 32 }, (_, i) => {
      const a = (i * 2 * Math.PI) / 32;
      return [0.58 * Math.cos(a), 0.58 * Math.sin(a)] as Vec2;
    });
  }
  if (kind === "stadium") {
    const r = 0.45, s = 0.32, out: Vec2[] = [];
    for (let i = 0; i <= 12; i++) {
      const a = -Math.PI / 2 + (i * Math.PI) / 12;
      out.push([s + r * Math.cos(a), r * Math.sin(a)]);
    }
    for (let i = 0; i <= 12; i++) {
      const a = Math.PI / 2 + (i * Math.PI) / 12;
      out.push([-s + r * Math.cos(a), r * Math.sin(a)]);
    }
    return out;
  }
  const n = sides ?? BOX_KINDS.find((k) => k.id === kind)?.sides ?? 6;
  const r = 0.62;
  // Wall 1 faces the front, as in the core.
  return Array.from({ length: n }, (_, i) => {
    const a = -Math.PI / 2 - Math.PI / n + (i * 2 * Math.PI) / n;
    return [r * Math.cos(a), r * Math.sin(a)] as Vec2;
  });
}
