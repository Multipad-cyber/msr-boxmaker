// Engraving data (types only). The code that imports artwork and maps it
// onto the box lives in the optional module "@boxmaker/core/engrave".

import type { Region, Vec2 } from "./geometry.js";

/** Vector artwork placed on the outside of the box. */
export interface Engraving {
  id: string;
  /** Display name, usually the file name. */
  name: string;
  /** Filled areas: SVG path data (M/L/Z only), mm, centred on 0,0, y up, even-odd. */
  fill: string;
  /** Engraved lines (from strokes): SVG path data (M/L/Z only), same frame. */
  lines: string;
  /** Natural size of the artwork in mm [width, height]. */
  size: Vec2;
  /** Panel the artwork is anchored on. */
  panel: string;
  /** Centre of the artwork in that panel's face coordinates. */
  center: Vec2;
  /** Width on the box in mm (height follows the aspect ratio). */
  width: number;
  /** Rotation in degrees, counter-clockwise as seen from outside. */
  rotation: number;
  mirror: boolean;
  /** Continue across edges onto neighbouring faces. */
  wrap: boolean;
}

/** What gets engraved on one part, in that panel's face coordinates. */
export interface PartMarks {
  /** Filled areas (engrave layer). */
  fill: Region[];
  /** Lines (score layer). */
  lines: Vec2[][];
}
