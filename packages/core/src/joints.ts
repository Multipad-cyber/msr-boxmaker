// Joint types. A joint is the overlap of two panels. Each joint type decides
// how that overlap is split into cells, and which panel owns each cell. The
// other panel gets the cell cut out of its outline.

import type { Prism, Vec3 } from "./geometry.js";
import { EPS, growPrism, intersectPrisms, prismVolume, slicePrism } from "./geometry.js";
import type { Cell, Panel } from "./assembly.js";

export type JointType = "finger" | "halving" | "none";

export const JOINT_LABELS: Record<JointType, string> = {
  finger: "Finger joint",
  halving: "Cross halving",
  none: "Plain (one panel cut)",
};

/** Overrides the default joint (a finger joint) between two panels. */
export interface JointSpec {
  a: string;
  b: string;
  type: JointType;
  /**
   * finger: owns the end fingers. halving: keeps the lower half.
   * none: keeps the whole overlap. Defaults to the higher-priority panel.
   */
  owner?: string;
  /** Finger length override in mm. */
  fingerWidth?: number;
  /** How far this joint's fingers reach past the panel they go through, mm, in place of the box's own. */
  fingerOverhang?: number;
  /**
   * Stretches of the joint line left unjointed, each given by two world points
   * at its ends (only their positions along the joint line count). Neither
   * panel gives anything up there: one of them is expected to have cut itself
   * away, so the other runs through whole - a lid's top running out over its
   * wall as a latch.
   */
  skip?: { from: Vec3; to: Vec3 }[];
}

export interface JointSettings {
  /** Target finger length along a joint, in mm. */
  fingerWidth: number;
  /**
   * Minimum fingers per finger joint (counted on the panel with fewer).
   * When a joint is too short for its finger width, fingers get narrower
   * instead of disappearing. 0 allows plain joints without fingers.
   */
  minFingers?: number;
  /**
   * Extra finger length in mm beyond the panel a finger goes through, so what
   * sticks out can be sanded flush after gluing. Needed wherever panels meet at
   * an angle other than a right one, where a finger as long as the neighbouring
   * panel is simply too short. 0 keeps every joint flush.
   */
  fingerOverhang?: number;
}

/** Shortest finger that minFingers may produce, in mm. */
export const MIN_FINGER_LENGTH = 2;

export interface JointInput {
  a: Panel;
  b: Panel;
  /**
   * Everything else that stands near this joint: the corner blocks where a
   * third panel joins too, and the panels around them. A finger made long may
   * only grow into empty space - it is there to be sanded off - so it stops
   * where any other panel's material begins. Growing into a corner block would
   * also saw that corner off the panel it belongs to.
   */
  keepOut?: Prism[];
  /** Where the two panels overlap, in world space. */
  overlap: Prism;
  /** Unit direction along the joint line: the cells alternate along it. */
  dir: Vec3;
  /** Parts of the joint line not taken by corners, as [start, end]. */
  domains: [number, number][];
  spec?: JointSpec;
  settings: JointSettings;
  /** Unit vector pointing out of each panel, on the side away from the other. */
  outward: { a: Vec3; b: Vec3 };
}

/**
 * Number of segments for a joint: odd, so both ends share an owner. 1 means
 * no fingers at all (a plain joint). With minFingers, short joints get
 * narrower segments, down to MIN_FINGER_LENGTH.
 */
export function fingerCount(length: number, fingerWidth: number, minFingers = 0): number {
  let n = Math.max(1, Math.floor(length / Math.max(fingerWidth, EPS)));
  if (n % 2 === 0) n -= 1;
  const wanted = 2 * minFingers + 1;
  if (n < wanted) {
    let m = Math.min(wanted, Math.floor(length / MIN_FINGER_LENGTH));
    if (m % 2 === 0) m -= 1;
    n = Math.max(n, m);
  }
  return n;
}

/** Panel that owns by default: the spec owner, else the higher priority. */
function primary(j: JointInput): [Panel, Panel] {
  const first = j.spec?.owner ? (j.spec.owner === j.a.id ? j.a : j.b) : j.a.priority >= j.b.priority ? j.a : j.b;
  return [first, first === j.a ? j.b : j.a];
}

function slice(j: JointInput, s0: number, s1: number): Prism | null {
  return slicePrism(j.overlap, j.dir, s0, s1);
}

export const JOINT_STRATEGIES: Record<JointType, (j: JointInput) => Cell[]> = {
  finger(j) {
    const [ends, other] = primary(j);
    const fw = j.spec?.fingerWidth ?? j.settings.fingerWidth;
    const overhang = Math.max(0, j.spec?.fingerOverhang ?? j.settings.fingerOverhang ?? 0);
    const cells: Cell[] = [];
    for (const [s0, s1] of j.domains) {
      const n = fingerCount(s1 - s0, fw, j.settings.minFingers);
      const w = (s1 - s0) / n;
      for (let f = 0; f < n; f++) {
        const cell = slice(j, s0 + f * w, f === n - 1 ? s1 : s0 + (f + 1) * w);
        if (!cell) continue;
        const owner = f % 2 === 0 ? ends : other;
        const through = owner === j.a ? j.b : j.a;
        // Only panels with a visible outside (walls, bottom, lid) get long
        // fingers: their excess sticks out where you can sand it. Inside the
        // box, e.g. a divider, a finger that pokes through would just be a bump.
        const grow = overhang > 0 && through.outside ? j.outward[through === j.a ? "a" : "b"] : null;
        const grown = grow ? growPrism(cell, grow, overhang) : null;
        // Stay flush rather than grow into somebody else's material.
        cells.push(grown && (j.keepOut ?? []).every((o) => keepsClear(grown, o))
          ? { prism: grown, owner: owner.id, long: true }
          : { prism: cell, owner: owner.id });
      }
    }
    return cells;
  },

  // Two crossing panels each get a slot to the middle: the owner keeps the
  // lower half (slot from above), the other keeps the upper half.
  halving(j) {
    const [lower, upper] = primary(j);
    const lo = Math.min(...j.domains.map((d) => d[0]));
    const hi = Math.max(...j.domains.map((d) => d[1]));
    const mid = (lo + hi) / 2;
    const cells: Cell[] = [];
    for (const [s0, s1] of j.domains) {
      if (mid > s0 + EPS) push(j, cells, s0, Math.min(mid, s1), lower);
      if (mid < s1 - EPS) push(j, cells, Math.max(mid, s0), s1, upper);
    }
    return cells;
  },

  none(j) {
    const [owner] = primary(j);
    const cells: Cell[] = [];
    for (const [s0, s1] of j.domains) push(j, cells, s0, s1, owner);
    return cells;
  },
};

function push(j: JointInput, cells: Cell[], s0: number, s1: number, owner: Panel): void {
  const prism = slice(j, s0, s1);
  if (prism) cells.push({ prism, owner: owner.id });
}

/**
 * Whether a finger grown long leaves a prism alone. It may touch it - panels
 * sit exactly against each other - but not reach inside it.
 */
function keepsClear(grown: Prism, other: Prism): boolean {
  const both = intersectPrisms(grown, other);
  return !both || prismVolume(both) < 1e-4;
}
