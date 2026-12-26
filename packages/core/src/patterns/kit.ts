// What every pattern is made of: its settings, what it is drawn with, and the
// helpers the patterns share.

import { type Region, type Vec2, offsetRegions, offsetRegionsRound, orientLoop } from "../geometry.js";

export type PatternId =
  | "cells" | "bars" | "triangles" | "honeycomb" | "dots" | "weave"
  | "stars" | "cubes" | "bursts" | "grain" | "arcs" | "lattice" | "mixed" | "flames"
  | "waves" | "triweave" | "braid"
  | "artwork";

/** One setting of a pattern: a number, its range, and what it starts at. */
export interface PatternSetting {
  key: string;
  min: number;
  max: number;
  step: number;
  value: number;
  unit: "mm" | "%" | "°" | "";
  /** A choice rather than a number: the value is the index of the option chosen. */
  options?: string[];
}

/** An uploaded drawing, as the artwork pattern tiles it: see generators.ts. */
export interface PatternArtwork {
  name: string;
  fill: string;
  lines: string;
  size: Vec2;
}

export interface PatternContext {
  /** Half the side of the square to fill, mm. */
  r: number;
  settings: Record<string, number>;
  random: () => number;
  artwork?: PatternArtwork;
}

/** A rectangle to fill, centred on the origin, mm. */
export interface FitContext { w: number; h: number; settings: Record<string, number> }
export interface Fitted { holes: Region[]; lines: Vec2[][] }

export interface PatternDef {
  id: PatternId;
  settings: PatternSetting[];
  draw: (c: PatternContext) => Region[];
  /**
   * Lines engraved between the holes, in the same frame, for a pattern that is
   * both cut and engraved. Each runs from a corner of one hole to a corner of
   * another. Such a pattern has a `frame` setting: 0 engraves the outline of
   * the patterned area too.
   */
  engrave?: (c: PatternContext) => Vec2[][];
  /**
   * For a pattern with an edge of its own, made to measure: it is not drawn
   * over the area and cut off, but fitted into the largest upright rectangle
   * in each part of it. The fill's turn, edge and corner radius do not apply.
   */
  fit?: (c: FitContext) => Fitted;
  /** The turn a new fill of it starts with, degrees; 0 if not given. */
  rotation?: number;
  /** About how many points it draws in the square: what drawing it costs, known before drawing it. */
  cost: (c: PatternContext) => number;
}

/** Most points a pattern may draw on one panel: past that it is too fine to cut, and too slow to draw. */
export const MAX_PATTERN_POINTS = 400_000;

export const mm = (key: string, value: number, min: number, max: number, step = 0.5): PatternSetting => ({ key, value, min, max, step, unit: "mm" });
export const pct = (key: string, value: number, min: number, max: number, step = 5): PatternSetting => ({ key, value, min, max, step, unit: "%" });
export const count = (key: string, value: number, min: number, max: number, step = 1): PatternSetting => ({ key, value, min, max, step, unit: "" });

/**
 * Holes from the tiles of a tiling: each tile shrunk by half a bar, so a bar
 * of material stands between neighbours, and its corners rounded.
 */
export function holesOf(tiles: Vec2[][], bar: number, round: number): Region[] {
  const shrunk = offsetRegions(tiles.map((t) => ({ outer: orientLoop(t, true), holes: [] })), -(bar / 2 + round));
  return round > 0 ? offsetRegionsRound(shrunk, round, roundStep(round)) : shrunk;
}

/** Every index from a to b, for laying a tiling over the square. */
export const span = (a: number, b: number) => Array.from({ length: Math.max(0, b - a + 1) }, (_, i) => a + i);

/**
 * How far a corner rounded to `radius` may stray from the true arc, mm. Tied
 * to the radius, so a small corner gets as many even steps as a big one:
 * about one every 10°, smooth even zoomed right in. Fixed instead, a 1 mm
 * corner got two or three lopsided chords.
 */
export function roundStep(radius: number): number {
  return Math.min(0.05, Math.max(0.002, radius * 0.004));
}

export const deg = (key: string, value: number, min: number, max: number, step = 1): PatternSetting => ({ key, value, min, max, step, unit: "°" });
export const choice = (key: string, options: string[], value = 0): PatternSetting => ({ key, value, min: 0, max: options.length - 1, step: 1, unit: "", options });

/** Rounds the corners of holes already apart, by `round`, without moving their sides. */
export function softened(holes: Region[], round: number): Region[] {
  if (!(round > 0)) return holes;
  return offsetRegionsRound(offsetRegions(holes, -round), round, roundStep(round));
}

/** The square [-r, r]² as a loop. */
export const square = (r: number): Vec2[] => [[-r, -r], [r, -r], [r, r], [-r, r]];
