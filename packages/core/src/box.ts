// The box family: open box, closed box and box with lift-off lid, all with
// optional dividers. Coordinates: x = width, y = depth (front at y = 0),
// z = height (up). The body occupies [0, W] x [0, D] x [0, H].

import type { Design, Panel, Part, SolvedAssembly } from "./assembly.js";
import { baseOutline, panelFrame, solveAssembly } from "./assembly.js";
import type { JointSettings, JointSpec } from "./joints.js";
import type { Engraving } from "./engraving.js";
import { type PatternArtwork, type PatternFill, applyPatterns, cutLoops } from "./patterns/index.js";
import { artworkLoops, fanLoops, fanWithin } from "./openingShapes.js";
import { faceFlip, faceRect, faceToUv, faceUvToPart } from "./faces.js";
import type { BendCuts, Wood } from "./flex.js";
import { DEFAULT_BEND_CUTS, POPLAR_PLYWOOD } from "./flex.js";
import type { StadiumSettings } from "./stadium.js";
import {
  type DoorHinge, type Latch, type RingHinge, doorHingeOf, doorOutline, doorSweep, doorWallCuts, doorWallOutline,
  latchTab, latchWallCut, latchesOf,
  ringBodyBackCuts, ringDisc, ringHingeOf, ringLidBackCuts, ringLidSideCuts, ringSideCuts, ringSideOutline,
} from "./hinge.js";
import { type GluedRim, gluedRimPanels } from "./rim.js";
import { seamDepth, seamSetBack, stadiumPanels, stadiumParts } from "./stadium.js";
import { roundPanels, roundParts, staveCount, staveSetBack } from "./round.js";
import { type RoundedSide, type RoundedSpec, roundedGeometry, roundedPanels, roundedParts, roundedWallLength, roundedWallPieceIds } from "./rounded.js";
import {
  type Rect, type Region, type Vec2, type Vec3, circleLoop, convexHull, ellipseLoop, intersectLoops, orientLoop, rectLoop,
  regionArea, roundedRectLoop, signedArea, subtractLoops, subtractRegions, unionLoops,
} from "./geometry.js";

export type LidStyle = "none" | "fixed" | "liftoff" | "slide" | "chest";

export const BOX_STYLES: {
  id: LidStyle; name: string; description: string;
  /** Shapes this top can be built on; absent means every shape. */
  shapes?: BoxShape[];
}[] = [
  { id: "none", name: "Open box", description: "Bottom and four walls, open at the top." },
  { id: "fixed", name: "Closed box", description: "Top panel joined like the bottom. Glued shut." },
  { id: "liftoff", name: "Box with lid", description: "Lift-off lid that slips over the walls." },
  {
    id: "chest", name: "Box with hinged lid", shapes: ["rectangle"],
    description: "The lid turns on a hinge cut from the boards themselves: rings at two corners, or pins through two walls, on any side.",
  },
  {
    id: "slide", name: "Box with sliding lid", shapes: ["rectangle"],
    description: "Lid runs between two U-shaped rails jointed into the walls, or in a groove of liners glued inside them.",
  },
];

/**
 * How a sliding lid's groove is made. A laser cannot cut a channel in the
 * middle of a board's thickness, so the groove is always built up out of
 * boards: two U-shaped rails jointed into the walls, the upper one the box's
 * top board, or liners and rails glued inside the walls.
 */
export type SlideStyle = "rails" | "groove";
/**
 * How a hinged lid turns. "ring": a lid with walls of its own, turning at the
 * back on a ring at each top-back corner of the box, with a disc on the lid's
 * corner turning in it. "door": one flat board lying in the top opening,
 * turning on square pins through the front and back walls near one side.
 */
export type HingeStyle = "ring" | "door";
/** Which side of the box a hinged lid turns on. */
export type HingeSide = "back" | "front" | "left" | "right";

/**
 * The keys a design can hold a thickness for. A polygon box has one wall
 * thickness for all its walls, so "wall" stands for every wall of it.
 */
export type BoxPanelId =
  | "bottom" | "front" | "back" | "left" | "right" | "top"
  | "lid-top" | "lid-front" | "lid-back" | "lid-left" | "lid-right" | "lid-rim"
  | "wall" | "lid-wall";

export const BOX_PANEL_NAMES: Record<string, string> = {
  bottom: "Bottom", front: "Front", back: "Back", left: "Left", right: "Right", top: "Top",
  "lid-top": "Lid top", "lid-front": "Lid front", "lid-back": "Lid back", "lid-left": "Lid left", "lid-right": "Lid right",
  wall: "Wall", "lid-wall": "Lid wall",
  "lid-slide": "Sliding lid",
  "liner-left": "Left liner", "liner-right": "Right liner",
  "rail-left": "Left rail", "rail-right": "Right rail",
  "hinge-left": "Hinge disc left", "hinge-right": "Hinge disc right",
  "hinge-front": "Hinge disc front", "hinge-back": "Hinge disc back",
  "lid2-top": "Second lid top", "lid2-front": "Second lid front", "lid2-back": "Second lid back",
  "lid2-left": "Second lid left", "lid2-right": "Second lid right",
  "hinge2-left": "Second hinge disc left", "hinge2-right": "Second hinge disc right",
  "hinge2-front": "Second hinge disc front", "hinge2-back": "Second hinge disc back",
  "rail-upper": "Upper rail", "rail-lower": "Lower rail",
};

export const WALL_IDS: BoxPanelId[] = ["front", "back", "left", "right"];
export const LID_WALL_IDS: BoxPanelId[] = ["lid-front", "lid-back", "lid-left", "lid-right"];

/**
 * A stadium box's walls: one strip, bent round at the ends. What things are
 * placed on are its two straight stretches, the front and the back.
 */
export const STADIUM_WALL_IDS: WallRef[] = ["front", "back"];
export const STADIUM_LID_WALL_IDS: WallRef[] = ["lid-front", "lid-back"];

/**
 * Which ids are walls that get bent: the stadium's wall strip, and the bent
 * ends it was made of before it was one strip.
 */
export const isBendId = (id: string): boolean =>
  id === "band" || id === "lid-band" || id.endsWith("band-left") || id.endsWith("band-right") || /^band-\d+$/.test(id);

/** How the walls of a box are made. */
export type BoxShape = "rectangle" | "polygon" | "stadium" | "round";

export const BOX_SHAPES: { id: BoxShape; name: string; description: string }[] = [
  { id: "rectangle", name: "Box", description: "Four walls, width and depth of their own." },
  { id: "polygon", name: "Many-sided", description: "Regular polygon, sized across the flats." },
  { id: "stadium", name: "Rounded ends", description: "Two straight walls, two ends bent round." },
  { id: "round", name: "Round", description: "A bottom disc, a round wall, and a ring on top." },
];

/** How a round box's wall is made: one strip bent all the way round, or a ring of staves. */
export type RoundWall = "flex" | "staves";

/** The woods the app knows how they bend, measured with the test strips. */
export const WOOD_PRESETS = { poplar: POPLAR_PLYWOOD } as const satisfies Record<string, Wood>;
export type WoodPreset = keyof typeof WOOD_PRESETS;

/** A wood the app knows, or one described by its own K-factor and stiffness. */
export type WoodChoice = { preset: WoodPreset } | { preset: "custom"; k: number; stiffness: number };

/** How the box's wood bends. */
export function woodOf(p: BoxParams): Wood {
  const w = p.wood;
  return w?.preset === "custom" ? { k: w.k, stiffness: w.stiffness } : WOOD_PRESETS[w?.preset ?? "poplar"] ?? POPLAR_PLYWOOD;
}

// ------------------------------------------------------- regular polygon box

/**
 * Sides of a regular polygon box. Four stays the familiar rectangle with its
 * own width and depth; from 3 to 20 the box is a regular polygon and its width
 * means the distance across the flats.
 */
export const MIN_SIDES = 3;
export const MAX_SIDES = 20;

/** A wall an opening can live on, including wall k of a polygon box. */
export type WallRef =
  | BoxPanelId
  | `wall-${number}`
  | `lid-wall-${number}`
  | "band" | "lid-band" | "band-left" | "band-right" | "lid-band-left" | "lid-band-right";

/** Wall ids of a polygon box, counting from 1. Wall 1 faces the front. */
export function polygonWallIds(n: number, prefix: "wall" | "lid-wall" = "wall"): WallRef[] {
  return Array.from({ length: n }, (_, i) => `${prefix}-${i + 1}` as WallRef);
}

/** Interior angle of a regular n-gon, radians. */
function interiorAngle(n: number): number {
  return ((n - 2) * Math.PI) / n;
}

/**
 * Direction wall i faces: wall 0 faces the front, the rest follow
 * counter-clockwise, so a box of four ends up front, left, back, right.
 */
function wallAngle(n: number, i: number): number {
  return -Math.PI / 2 + (i * 2 * Math.PI) / n;
}

/** Corners of a regular n-gon with this apothem, centred on 0,0, counter-clockwise. */
export function polygonPoints(apothem: number, n: number): Vec2[] {
  const r = apothem / Math.cos(Math.PI / n);
  return Array.from({ length: n }, (_, i) => {
    const a = -Math.PI / 2 + Math.PI / n + (i * 2 * Math.PI) / n;
    return [r * Math.cos(a), r * Math.sin(a)] as Vec2;
  });
}

/** Size of the box around a regular n-gon, i.e. its bounding box. */
export function polygonBounds(apothem: number, n: number): { width: number; depth: number } {
  const pts = polygonPoints(apothem, n);
  const xs = pts.map((q) => q[0]);
  const ys = pts.map((q) => q[1]);
  return { width: Math.max(...xs) - Math.min(...xs), depth: Math.max(...ys) - Math.min(...ys) };
}

/**
 * How far a wall's board reaches from the middle of its face, at both ends.
 * The end lies where the wall's own inner face meets the neighbour's outer
 * face: the farthest corner point. At a right angle that is the neighbour's
 * outer face, so the wall ends flush; at a blunter angle the corner reaches
 * past the outline, where it can be sanded off.
 */
export function wallHalfLength(apothem: number, n: number, thickness: number): number {
  const angle = interiorAngle(n);
  return apothem * Math.tan(Math.PI / n) + thickness * Math.max(0, -Math.cos(angle) / Math.sin(angle));
}

export interface Divider {
  id: string;
  /** "x": the divider splits the width; "y": it splits the depth. Rectangle only. */
  axis: "x" | "y";
  /**
   * Distance to the divider's centre, mm: on a rectangle from the inner face of
   * the left (x) or front (y) wall; on a polygon along the inner face of wall
   * `pair`, from its first corner.
   */
  position: number;
  thickness: number;
  /**
   * Polygon of an even number of sides only: the divider runs from wall
   * `pair` (counted from 0) straight across to the wall facing it, square to
   * both. A divider without one belongs to the rectangle.
   */
  pair?: number;
  /**
   * Rectangle only: the divider, by id, this one starts at - from the front
   * wall's side for one splitting the width, the left wall's for one
   * splitting the depth - and the one it ends at. Without one it runs to that
   * wall. See compartments.ts.
   */
  from?: string;
  to?: string;
}

/** Shortest divider the solver accepts, mm. */
export const MIN_DIVIDER_HEIGHT = 5;

/** The shapes an opening can have. A "square" may be any rectangle; "artwork" is an uploaded drawing. */
export type OpeningShape = "slot" | "oval" | "round" | "square" | "fan" | "artwork";

/**
 * A hole cut through a panel: to carry the box, to pass a cable, to see inside.
 * It lives on the panel's own face, so it reads the same in the 3D view, in the
 * sidebar and in the cut file.
 */
export interface Opening {
  id: string;
  /** Panel the opening is cut into: a wall, the bottom, a lid, or a divider by its id. */
  panel: string;
  shape: OpeningShape;
  /** Centre in the wall's face coordinates (a to the right, b up), mm. */
  center: Vec2;
  /** Width and height across the panel, mm. Round is as high as wide, a fan too, and a drawing keeps its proportions. */
  width: number;
  height: number;
  /** Corner radius of a slot, mm; clamped to half the smaller side. */
  radius: number;
  /** Cut the same opening in the wall opposite this one, on the same line. */
  pair: boolean;
  /** Fan only: one round opening instead of a grille, for a guard of its own. */
  fanOpen?: boolean;
  /** Artwork only: the drawing. */
  artwork?: PatternArtwork;
}

/** Shapes on offer, with the size a freshly placed opening starts out at. */
export const OPENING_SHAPES: { id: OpeningShape; width: number; height: number; radius: number }[] = [
  { id: "slot", width: 100, height: 25, radius: 12.5 },
  { id: "oval", width: 70, height: 36, radius: 0 },
  { id: "round", width: 44, height: 44, radius: 0 },
  { id: "square", width: 60, height: 40, radius: 0 },
  { id: "fan", width: 80, height: 80, radius: 0 },
];

/** Smallest opening worth cutting, mm. */
export const MIN_OPENING_SIZE = 10;
/** Smallest side of a drawing cut as an opening, mm. */
const MIN_ARTWORK_SIZE = 2;

export interface BoxParams {
  width: number;
  depth: number;
  height: number;
  /** What the walls are: a rectangle, a regular polygon, or straight with bent ends. */
  shape: BoxShape;
  /**
   * Sides of a polygon box, and so its corners: from 3 to 20, a regular polygon
   * whose width is the distance across the flats. Only used by that shape.
   */
  sides: number;
  /** Whether width/depth/height are measured outside or inside the box body. */
  dimensions: "outer" | "inner";
  lid: LidStyle;
  /** "wall" and "lid-wall" carry every wall of a polygon box; the named ids every wall of a rectangle. */
  thickness: Record<BoxPanelId, number>;
  /** Lift-off lid: total lid height including its top, mm. */
  lidHeight: number;
  /** Lift-off lid: gap between lid walls and box walls on each side, mm. */
  lidClearance: number;
  /**
   * Lift-off lid: whether its walls slip over the box's walls, or hang inside
   * them under a top the size of the bottom, resting on their rim.
   */
  lidFit: "over" | "inside";
  /** Lift-off lid hanging inside: how far its walls reach down below the top, mm. */
  lipHeight: number;
  /**
   * Lift-off lid: walls finger-jointed to the top (bent round a stadium's
   * ends), or flat rings cut from the lid's board and glued under the top.
   */
  lidRim: "jointed" | "glued";
  /** Glued rim: how wide each ring's band is, mm. */
  rimWidth: number;
  /** Glued rim inside the walls: a full plate under the top instead of rings. */
  rimSolid: boolean;
  /** Glued rim: how many rings are stacked under the top. */
  rimLayers: number;
  /** Glued rim: four square pins through every layer, to line them up while the glue sets. */
  rimPins: boolean;
  /**
   * How far the bottom reaches past the walls all round, mm. Nought is flush;
   * past it, the walls stand on the plate and their fingers go through it in
   * slots. Not with a raised bottom.
   */
  brim: number;
  /** The same for a fixed top and a lift-off lid's top, mm. */
  topBrim: number;
  /**
   * Rounded box, fixed top: the middle cut out, leaving a frame that holds
   * the bent walls in shape at the top. Its band is `topRing` wide.
   */
  topOpen: boolean;
  /** Width of the open top's band, from the walls' outside, mm. */
  topRing: number;
  /**
   * How far the bottom sits up inside the walls, mm. Nought is at their lower
   * edge; past it, the walls reach down below it like a skirt and its fingers
   * go through them in slots, which leaves the box standing on the walls.
   */
  bottomRaise: number;
  /**
   * Stacking: a recess along the middle of every wall's lower edge, for the
   * bump of the box below. It raises the bottom far enough to clear it.
   */
  stackBelow: boolean;
  /** Stacking: a bump along the middle of every wall's top edge, for the box above. Open boxes only. */
  stackAbove: boolean;
  /** How high the bump stands above the rim, mm; the recess is as deep plus the play. */
  stackHeight: number;
  /** How much of each wall's length the bump takes, centred: 0.2 to 0.8. */
  stackLength: number;
  /** How much larger the recess is than the bump all round, mm. */
  stackPlay: number;
  /** Hinged lid: which hinge it turns on. */
  hingeStyle: HingeStyle;
  /** Hinged lid: which side it turns on. */
  hingeSide: HingeSide;
  /**
   * Hinged lid: two leaves meeting in the middle, like a barn door, the second
   * turning on the side opposite `hingeSide`.
   */
  twoLeaves: boolean;
  /** Hinged lid on rings: whether it has latches at all. A door always has. */
  ringLatch: boolean;
  /** Hinged lid: a latch on the edge opposite the hinge. */
  latchOnFree: boolean;
  /** Hinged lid: a latch on each of the two edges at the ends of the hinge. */
  latchOnEnds: boolean;
  /** Hinged lid: a latch's width along its edge, mm; null for a size that suits the edge. */
  latchWidth: number | null;
  /** Hinged lid: how far a latch stands out past its wall's face, mm (0 is flush); null is one board. */
  latchLength: number | null;
  /** Hinged lid on rings: radius of the hole the disc turns in, mm. */
  hingeRadius: number;
  /** Hinged lid: clearance in the hinge, mm. */
  hingePlay: number;
  /** Sliding lid: whether it runs between jointed rails or in a glued groove. */
  slideStyle: SlideStyle;
  /** Sliding lid with a groove: how far the rails reach down over the lid, mm. */
  railHeight: number;
  /** Sliding lid: how free the lid lies in its groove, mm: the gap above it and the gap at its sides. */
  groovePlay: number;
  /**
   * Sliding lid in a groove: square pegs through each liner and rail and on
   * through the wall, to hold them in place while the glue sets.
   */
  groovePegs: boolean;
  /** Sliding lid: what a finger gets hold of. A slot through the lid, a bite out of its front edge, a tab standing out of it, or nothing. */
  pull: "slot" | "notch" | "tab" | "none";
  /** Sliding lid: how far the lid is drawn out in the 3D view, as a share of its own length. */
  slideOut: number;
  dividers: Divider[];
  openings: Opening[];
  /** Height of every divider above the inner bottom, mm; null = full height. */
  dividerHeight: number | null;
  fingerWidth: number;
  /** Minimum fingers per joint; 0 lets short joints lose their fingers (with a warning). */
  minFingers: number;
  /**
   * Extra finger length past the panel a finger goes through, mm. What sticks
   * out is sanded flush after gluing; panels that meet at an angle other than a
   * right one need some of it, a finger as long as the neighbouring board is
   * too short there. 0 keeps every joint flush.
   */
  fingerOverhang: number;
  /**
   * A polygon box's corners between two walls: cut square at the outline
   * (false), or with the boards' ends and fingers long enough to fill the
   * corner, sanded flush after gluing (true). The other joints keep
   * `fingerOverhang`.
   */
  cornerSand: boolean;
  /** A round box's wall: one flex-cut strip, or staves (as many as `sides`). */
  roundWall: RoundWall;
  /**
   * A rectangle's or a polygon's corners: jointed square, or bent round, the
   * wall going round each corner along bend cuts (see rounded.ts).
   */
  corners: "sharp" | "rounded";
  /** Rounded corners: their radius on the walls' outside, mm. */
  cornerRadius: number;
  /** Rounded corners: the wall in one piece per corner, or in one strip all round. */
  wallPieces: "corners" | "strip";
  /** How the bend cuts of a bent wall are chosen: worked out, or set by hand. */
  flex: BendCuts;
  /** The wood the box is cut from: how it bends. */
  wood: WoodChoice;
  /** Vector engravings on the outside (handled by the optional engrave module). */
  engravings: Engraving[];
  /** Patterns of holes over some of the panels: see patterns/fill.ts. */
  patterns: PatternFill[];
}

export const DEFAULT_BOX: BoxParams = {
  width: 200,
  depth: 140,
  height: 90,
  shape: "rectangle",
  sides: 4,
  dimensions: "outer",
  lid: "none",
  thickness: {
    bottom: 6, front: 4, back: 4, left: 4, right: 4, top: 4,
    "lid-top": 4, "lid-front": 4, "lid-back": 4, "lid-left": 4, "lid-right": 4, "lid-rim": 4,
    wall: 4, "lid-wall": 4,
  },
  lidHeight: 25,
  lidClearance: 0.5,
  lidFit: "over",
  lipHeight: 5,
  lidRim: "jointed",
  rimWidth: 8,
  rimSolid: false,
  rimLayers: 1,
  rimPins: false,
  brim: 0,
  topBrim: 0,
  topOpen: false,
  topRing: 12,
  bottomRaise: 0,
  stackBelow: false,
  stackAbove: false,
  stackHeight: 8,
  stackLength: 0.5,
  stackPlay: 0.3,
  hingeStyle: "ring",
  hingeSide: "back",
  twoLeaves: false,
  ringLatch: false,
  latchOnFree: true,
  latchOnEnds: false,
  latchWidth: null,
  latchLength: null,
  hingeRadius: 8,
  hingePlay: 0.2,
  slideStyle: "rails",
  railHeight: 8,
  groovePlay: 0.4,
  groovePegs: false,
  pull: "slot",
  slideOut: 0.3,
  dividers: [],
  dividerHeight: null,
  openings: [],
  fingerWidth: 12,
  minFingers: 0,
  fingerOverhang: 0,
  cornerSand: false,
  roundWall: "flex",
  corners: "sharp",
  cornerRadius: 15,
  wallPieces: "corners",
  flex: DEFAULT_BEND_CUTS,
  wood: { preset: "poplar" },
  engravings: [],
  patterns: [],
};

export interface Size3 { width: number; depth: number; height: number }

/** True for the regular polygon family: everything but the rectangle. */
export function isPolygonBox(p: BoxParams): boolean {
  return p.shape === "polygon";
}

/** True when two of the walls are cut flat and bent round after gluing. */
export function isStadiumBox(p: BoxParams): boolean {
  return p.shape === "stadium";
}

/** A rectangle or a polygon whose walls are bent round its corners. */
export function isRoundedBox(p: BoxParams): boolean {
  return (p.shape === "rectangle" || p.shape === "polygon") && p.corners === "rounded";
}

/**
 * Whether the walls are cut flat and bent round somewhere, so the box is laid
 * out by a builder of its own and takes none of what needs square corners.
 */
export function isBentBox(p: BoxParams): boolean {
  return isStadiumBox(p) || isRoundedBox(p);
}

/** A round box: a disc under a round wall, a ring or a disc on top. */
export function isRoundBox(p: BoxParams): boolean {
  return p.shape === "round";
}

/** Distance between two opposite flats, outside the box. */
export function outerAcrossFlats(p: BoxParams): number {
  return p.dimensions === "outer" ? p.width : p.width + 2 * p.thickness.wall;
}

/** Distance between two opposite flats, inside the walls. */
export function innerAcrossFlats(p: BoxParams): number {
  return outerAcrossFlats(p) - 2 * p.thickness.wall;
}

/** Apothem of the body's outer polygon: half the distance across its flats. */
export function outerApothem(p: BoxParams): number {
  return outerAcrossFlats(p) / 2;
}

/** Length of one face of a regular n-gon, between two corners. */
function polygonFaceLength(apothem: number, n: number): number {
  return 2 * apothem * Math.tan(Math.PI / n);
}

/**
 * What a wall board has left between its two corners once both neighbours have
 * taken what they need there. At a blunt angle a corner reaches a long way
 * along its neighbour, so a polygon of many sides eats its own boards.
 */
function polygonJoinRoom(p: BoxParams, n: number): number {
  const apothem = outerApothem(p);
  return polygonFaceLength(apothem, n)
    - 2 * (wallHalfLength(apothem, n, p.thickness.wall) - apothem * Math.tan(Math.PI / n))
    - p.fingerWidth;
}

/**
 * The most sides this box can have and still have a wall board to join with.
 * More than that and the corners leave nothing between them: the fingers would
 * have nowhere to go and the walls would cut away to nothing.
 */
export function maxSidesFor(p: BoxParams): number {
  for (let n = MAX_SIDES; n >= MIN_SIDES; n--) if (polygonJoinRoom(p, n) >= 0) return n;
  return MIN_SIDES;
}

/** One wall board of a polygon box, corner to corner. */
export function polygonBoardLength(p: BoxParams): number {
  return 2 * wallHalfLength(outerApothem(p), p.sides, p.thickness.wall);
}

/** Difference between the body's outer and inner size along each axis. */
export function wallAllowance(p: BoxParams): Size3 {
  const t = p.thickness;
  if (isRoundBox(p)) {
    // The plates are the box's outline; staves stand a board in from it. The
    // top is always there: a ring, or closed a disc.
    const across = 2 * (t.wall + (p.roundWall === "staves" ? staveSetBack(p) : 0));
    return { width: across, depth: across, height: t.bottom + t.top };
  }
  const walls = isPolygonBox(p) || isRoundedBox(p)
    ? { width: 2 * t.wall, depth: 2 * t.wall }
    : { width: t.left + t.right, depth: t.front + t.back };
  return {
    ...walls,
    height: floorZ(p) + (p.lid === "fixed" ? t.top : 0),
  };
}

/** Outer size of the box body (without a lift-off lid): its bounding box. */
export function outerSize(p: BoxParams): Size3 {
  const height = p.dimensions === "outer" ? p.height : p.height + wallAllowance(p).height;
  if (isPolygonBox(p)) {
    const b = polygonBounds(outerApothem(p), p.sides);
    return { width: b.width, depth: b.depth, height };
  }
  if (isRoundBox(p)) {
    // Round: the width is the diameter, and the depth follows it.
    const d = p.dimensions === "outer" ? p.width : p.width + wallAllowance(p).width;
    return { width: d, depth: d, height };
  }
  if (p.dimensions === "outer") return { width: p.width, depth: p.depth, height };
  const a = wallAllowance(p);
  return { width: p.width + a.width, depth: p.depth + a.depth, height };
}

export function innerSize(p: BoxParams): Size3 {
  const o = outerSize(p);
  const a = wallAllowance(p);
  return { width: o.width - a.width, depth: o.depth - a.depth, height: o.height - a.height };
}

/** Inner extent [start, end] along x or y, in model coordinates. */
export function innerRange(p: BoxParams, axis: "x" | "y"): [number, number] {
  const o = outerSize(p);
  const t = p.thickness;
  return axis === "x" ? [t.left, o.width - t.right] : [t.front, o.depth - t.back];
}

/** Whether the box takes dividers: a rectangle, or a polygon whose walls come in facing pairs. */
export function hasDividers(p: BoxParams): boolean {
  if (isRoundBox(p) || isRoundedBox(p)) return false;
  return p.shape === "rectangle" || (p.shape === "polygon" && p.sides % 2 === 0);
}

/**
 * The dividers this box stands up. A rectangle's and a polygon's are kept
 * apart, so switching shape and back keeps each; a polygon's pair is taken
 * round its own number of pairs when the side count changes.
 */
export function boxDividers(p: BoxParams): Divider[] {
  if (!hasDividers(p)) return [];
  if (p.shape === "rectangle") return p.dividers.filter((d) => d.pair == null);
  const pairs = p.sides / 2;
  return p.dividers.filter((d) => d.pair != null).map((d) => (d.pair! < pairs ? d : { ...d, pair: d.pair! % pairs }));
}

/**
 * Where a divider stands, in the model's (x, y): the direction its position
 * runs in (its face normal), the direction it runs in between its two walls,
 * the model coordinate along the normal where position 0 is, the stretch its
 * position may take, and its middle point at that position.
 */
export interface DividerLine {
  normal: Vec2;
  along: Vec2;
  /** Model coordinate, along the normal, of position 0. */
  start: number;
  /** Inner length position runs over: wall face to wall face, or a polygon wall's inner face. */
  length: number;
  /** Kept clear at each end of that length, beyond half the divider. */
  margin: number;
  /** Outer face to outer face of the two walls it runs between. */
  span: number;
  /** Model (x, y) of the point midway between the two walls at position 0. */
  origin: Vec2;
}

export function dividerLine(p: BoxParams, d: Divider): DividerLine {
  if (p.shape === "polygon" && d.pair != null) {
    const n = p.sides;
    const yaw = wallAngle(n, d.pair % (n / 2));
    const out: Vec2 = [Math.cos(yaw), Math.sin(yaw)];
    const along: Vec2 = [-Math.sin(yaw), Math.cos(yaw)];
    const A = outerApothem(p);
    const t = p.thickness.wall;
    const half = (A - t) * Math.tan(Math.PI / n);
    // On a blunt polygon the next wall's board reaches past the inner corner
    // along this wall's inside face, where its outer face cuts through: the
    // divider keeps that clear, and one board's room for its joint besides.
    const reach = Math.max(0, t / Math.tan((2 * Math.PI) / n) - t * Math.tan(Math.PI / n));
    const [cx, cy] = modelCentre(p);
    // Position 0 is the first corner of the wall's inner face.
    const origin: Vec2 = [cx - along[0] * half, cy - along[1] * half];
    return {
      normal: along, along: [-out[0], -out[1]], start: origin[0] * along[0] + origin[1] * along[1],
      length: 2 * half, margin: t + reach, span: 2 * A, origin,
    };
  }
  const { width: W, depth: D } = outerSize(p);
  const [s, e] = innerRange(p, d.axis);
  return d.axis === "x"
    ? { normal: [1, 0], along: [0, 1], start: s, length: e - s, margin: 0, span: D, origin: [s, D / 2] }
    : { normal: [0, 1], along: [1, 0], start: s, length: e - s, margin: 0, span: W, origin: [W / 2, s] };
}

/** The positions a divider's centre may take. */
export function dividerLimits(p: BoxParams, d: Divider): [number, number] {
  const l = dividerLine(p, d);
  let lo = l.margin + d.thickness / 2;
  let hi = l.length - l.margin - d.thickness / 2;
  // A divider along a ring hinge's wall keeps out of the ring's hole: there its
  // joint in the end wall would run into the hole, and the disc turning in it.
  if (isRingHinge(p) && p.shape === "rectangle") {
    for (const leaf of chestLeaves(p)) {
      const f = hingeFrame(p, leaf);
      if (f.axis === d.axis) continue;
      const h = chestRing(p, leaf);
      const clear = h.hole + h.play + d.thickness / 2;
      const B = d.axis === "x" ? outerSize(p).width : outerSize(p).depth;
      if (f.hinge === "front" || f.hinge === "left") lo = Math.max(lo, clear - l.start);
      else hi = Math.min(hi, B - clear - l.start);
    }
  }
  return [lo, Math.max(lo, hi)];
}

export function clampDividerPosition(p: BoxParams, d: Divider, position: number): number {
  const [lo, hi] = dividerLimits(p, d);
  return Math.min(Math.max(position, lo), hi);
}

/** Model (x, y) of a divider's middle: midway between where it starts and ends, at its position. */
export function dividerMiddle(p: BoxParams, d: Divider): Vec2 {
  const l = dividerLine(p, d);
  const at = clampDividerPosition(p, d, d.position);
  const mid: Vec2 = [l.origin[0] + l.normal[0] * at, l.origin[1] + l.normal[1] * at];
  if (d.pair != null || (d.from == null && d.to == null)) return mid;
  const [s, e] = runExtent(p, d);
  const m = innerRange(p, d.axis === "x" ? "y" : "x")[0] + (s + e) / 2;
  return d.axis === "x" ? [mid[0], m] : [m, mid[1]];
}

/**
 * Where a rectangle's divider starts and ends along the way it runs, measured
 * like the position of the dividers across it: from the inner face of the
 * front wall (one splitting the width) or the left wall (one splitting the
 * depth). At the middle of a divider it ends on, or at a wall's inner face.
 */
export function runExtent(p: BoxParams, d: Divider, all: Divider[] = boxDividers(p)): [number, number] {
  const [i0, i1] = innerRange(p, d.axis === "x" ? "y" : "x");
  const at = (id: string | undefined, wall: number) => {
    const o = id == null ? undefined : all.find((x) => x.id === id && x.pair == null && x.axis !== d.axis);
    return o ? clampDividerPosition(p, o, o.position) : wall;
  };
  const a = at(d.from, 0), b = at(d.to, i1 - i0);
  return a <= b ? [a, b] : [b, a];
}

/**
 * How two of a rectangle's dividers across each other meet: "halving" where
 * each runs on past the other, so they are slotted into each other halfway;
 * "end" where one (or both) ends on the other, which takes its tabs as a wall
 * does; null where they do not meet.
 */
export function dividerMeeting(p: BoxParams, a: Divider, b: Divider, all: Divider[] = boxDividers(p)): "halving" | "end" | null {
  if (a.axis === b.axis) return null;
  const E = 1e-6;
  const [as, ae] = runExtent(p, a, all), [bs, be] = runExtent(p, b, all);
  const qa = clampDividerPosition(p, a, a.position), qb = clampDividerPosition(p, b, b.position);
  if (qb < as - E || qb > ae + E || qa < bs - E || qa > be + E) return null;
  return qb > as + E && qb < ae - E && qa > bs + E && qa < be - E ? "halving" : "end";
}

/**
 * Where a divider dropped at a model point (x, y) goes. On a rectangle it
 * splits the given axis there. On a polygon it runs from the wall nearest the
 * point straight across, standing where the point is along that wall.
 */
export function placeDivider(p: BoxParams, at: Vec2, axis: "x" | "y", thickness: number): Pick<Divider, "axis" | "position" | "pair"> {
  let pair: number | undefined;
  if (p.shape === "polygon") {
    const n = p.sides;
    const [cx, cy] = modelCentre(p);
    let best = 0, most = -Infinity;
    for (let i = 0; i < n; i++) {
      const yaw = wallAngle(n, i);
      const towards = (at[0] - cx) * Math.cos(yaw) + (at[1] - cy) * Math.sin(yaw);
      if (towards > most) { most = towards; best = i; }
    }
    pair = best % (n / 2);
  }
  const d: Divider = { id: "", axis, position: 0, thickness, pair };
  const l = dividerLine(p, d);
  return { axis, pair, position: clampDividerPosition(p, d, at[0] * l.normal[0] + at[1] * l.normal[1] - l.start) };
}

/** Dividers stand parallel when they split the same way. */
export const sameRun = (a: Divider, b: Divider) => (a.pair ?? a.axis) === (b.pair ?? b.axis);

/**
 * Model z the dividers may reach up to. Under a door they stop below where its
 * hinge side swings down into the box.
 */
function dividerCap(p: BoxParams): number {
  const { height: H } = outerSize(p);
  if (isGrooveSlide(p)) return Math.min(H, slideGroove(p).floor);
  if (isRailSlide(p)) return slideRails(p).lowerBottom;
  // Under a lid hanging inside, they stop below its walls.
  if (isInsideLid(p)) return lidZ(p)[0] - p.lidClearance;
  if (isDoorLid(p)) {
    return Math.min(...chestLeaves(p).map((leaf) => {
      const h = chestDoor(p, leaf);
      return h.pivotZ - doorSweep(h) - h.play;
    }));
  }
  return H;
}

/** Highest a divider can reach, measured from the inner bottom, mm. */
export function maxDividerHeight(p: BoxParams): number {
  // Under a grooved sliding lid the dividers stop where the lid rides, or it
  // will not slide at all. A lid on frames rides above the rim, so the walls
  // and the dividers keep their height.
  return Math.max(MIN_DIVIDER_HEIGHT, dividerCap(p) - floorZ(p));
}

export function clampDividerHeight(p: BoxParams, height: number | null): number | null {
  if (height == null) return null;
  return Math.min(maxDividerHeight(p), Math.max(MIN_DIVIDER_HEIGHT, height));
}

/** Model z of the dividers' top edge: full height reaches the top of the walls. */
export function dividerTopZ(p: BoxParams): number {
  const cap = dividerCap(p);
  const h = clampDividerHeight(p, p.dividerHeight);
  return h == null ? cap : Math.min(cap, floorZ(p) + h);
}

/** Model coordinate of a divider's centre along its normal (x or y on a rectangle). */
export function dividerCenter(p: BoxParams, d: Divider): number {
  return dividerLine(p, d).start + clampDividerPosition(p, d, d.position);
}

/**
 * Free space on either side of a divider, up to the next parallel divider or
 * wall - on a polygon, the corner its wall's inner face ends in.
 */
export function dividerGaps(p: BoxParams, d: Divider): [number, number] {
  const l = dividerLine(p, d);
  const [s, e] = [l.start, l.start + l.length];
  const c = dividerCenter(p, d);
  let before = s, after = e;
  // A rectangle's divider that stops short only faces those beside its own stretch.
  const rect = d.pair == null;
  const [ds, de] = rect ? runExtent(p, d) : [0, 0];
  for (const o of boxDividers(p)) {
    if (o.id === d.id || !sameRun(o, d)) continue;
    if (rect) {
      const [os, oe] = runExtent(p, o);
      if (Math.min(oe, de) - Math.max(os, ds) <= 1e-6) continue;
    }
    const oc = dividerCenter(p, o);
    if (oc <= c) before = Math.max(before, oc + o.thickness / 2);
    else after = Math.min(after, oc - o.thickness / 2);
  }
  return [c - d.thickness / 2 - before, after - (c + d.thickness / 2)];
}

/** Evenly spaced positions for all the dividers parallel to this one. */
export function distributeDividers(p: BoxParams, like: Divider): Divider[] {
  const along = boxDividers(p).filter((d) => sameRun(d, like)).sort((a, b) => a.position - b.position);
  const free = dividerLine(p, like).length - along.reduce((sum, d) => sum + d.thickness, 0);
  const gap = free / (along.length + 1);
  let cursor = 0;
  const placed = new Map<string, number>();
  for (const d of along) {
    cursor += gap + d.thickness / 2;
    placed.set(d.id, cursor);
    cursor += d.thickness / 2;
  }
  return p.dividers.map((d) => (placed.has(d.id) ? { ...d, position: placed.get(d.id)! } : d));
}

/**
 * Thickness a new divider starts out with, mm: that of most dividers there are,
 * or of most walls when it is the first. Where as many have one as another, the
 * one added last decides.
 */
export function newDividerThickness(p: BoxParams): number {
  const dividers = boxDividers(p).map((d) => d.thickness);
  const from = dividers.length ? dividers : wallIds(p).map((id) => p.thickness[panelThicknessKey(p, id)]);
  const count = (t: number) => from.filter((x) => x === t).length;
  return from.reduce((best, t) => (count(t) >= count(best) ? t : best), from[0] ?? p.thickness.wall);
}

export function nextDividerId(p: BoxParams): string {
  let n = 1;
  while (p.dividers.some((d) => d.id === `divider-${n}`)) n++;
  return `divider-${n}`;
}

export function dividerName(p: BoxParams, d: Divider): string {
  const all = boxDividers(p);
  const same = all.filter((o) => sameRun(o, d));
  const k = same.findIndex((o) => o.id === d.id) + 1;
  // A polygon's run by letter: A runs from the front wall across.
  const run = d.pair != null && p.shape === "polygon" ? String.fromCharCode(65 + (d.pair % (p.sides / 2))) : d.axis === "x" ? "W" : "D";
  return `Divider ${run}${k}`;
}

/** Ids of this box's walls, in order. Wall 1 faces the front. */
export function wallIds(p: BoxParams): WallRef[] {
  if (isStadiumBox(p)) return [...STADIUM_WALL_IDS];
  // A round box's wall has nothing flat to place an opening on.
  if (isRoundBox(p)) return [];
  return isPolygonBox(p) ? polygonWallIds(p.sides) : [...WALL_IDS];
}

/**
 * The panels "all walls" means to a pattern: the walls, and on a round box of
 * staves every stave, each of them a flat board a pattern can be cut into.
 */
export function patternWallIds(p: BoxParams): string[] {
  if (isRoundBox(p)) return p.roundWall === "staves" ? Array.from({ length: staveCount(p) }, (_, i) => `stave-${i + 1}`) : [];
  return wallIds(p);
}

/** Ids of a lift-off lid's walls, in order. */
export function lidWallIds(p: BoxParams): WallRef[] {
  if (isStadiumBox(p)) return [...STADIUM_LID_WALL_IDS];
  if (isRoundBox(p) || isRoundedBox(p)) return [];
  return isPolygonBox(p) ? polygonWallIds(p.sides, "lid-wall") : [...LID_WALL_IDS];
}

/** Whether an id names a wall, of the box itself or of a lift-off lid. */
export function isWallId(id: string): id is WallRef {
  return (WALL_IDS as readonly string[]).includes(id)
    || (LID_WALL_IDS as readonly string[]).includes(id)
    || (STADIUM_WALL_IDS as readonly string[]).includes(id)
    || (STADIUM_LID_WALL_IDS as readonly string[]).includes(id)
    || wallIndex(id) !== null;
}

/** Which key of `thickness` a panel's thickness lives under. */
export function thicknessKey(id: string): BoxPanelId {
  // The lid of a sliding box is cut from the lid's board, and the boards of its
  // groove from the walls' board.
  if (id === "lid-slide") return "lid-top";
  // A glued rim's rings have a board of their own; its pins are cut from the top's.
  if (id.startsWith("lid-rim-")) return "lid-rim";
  if (id.startsWith("lid-pin-")) return "lid-top";
  // A hinged lid's second leaf is cut from the same boards as the first.
  if (id.startsWith("lid2-") || id.startsWith("hinge2-")) return thicknessKey(id.replace("2-", "-"));
  // A hinge disc is the scrap of the ring's hole: the side wall's own board.
  if (id === "hinge-left") return "left";
  if (id === "hinge-right") return "right";
  if (id === "hinge-front") return "front";
  if (id === "hinge-back") return "back";
  if (id.startsWith("liner-") || id.startsWith("rail-") || id.startsWith("groove-peg-") || id.startsWith("stave-")) return "wall";
  if (isBendId(id)) return id.startsWith("lid-") ? "lid-wall" : "wall";
  const wi = wallIndex(id);
  return wi ? (wi.prefix === "lid-wall" ? "lid-wall" : "wall") : (id as BoxPanelId);
}

/**
 * The key of `thickness` a panel of this box reads. A box whose walls are bent
 * cuts them all from one board: there each wall, front or back alike, is "wall".
 */
export function panelThicknessKey(p: BoxParams, id: string): BoxPanelId {
  if (isBentBox(p) && (WALL_IDS as readonly string[]).includes(id)) return "wall";
  if (isBentBox(p) && (LID_WALL_IDS as readonly string[]).includes(id)) return "lid-wall";
  return thicknessKey(id);
}

/** Which wall of a polygon box an id names: "lid-wall-3" is the fourth lid wall. */
function wallIndex(id: string): { prefix: "wall" | "lid-wall"; index: number } | null {
  const m = /^(lid-wall|wall)-(\d+)$/.exec(id);
  return m ? { prefix: m[1] as "wall" | "lid-wall", index: Number(m[2]) - 1 } : null;
}

/** Panel ids of this box in display order, grouped. */
export function boxPanelGroups(p: BoxParams): { body: string[]; lid: string[]; trim: string[]; dividers: string[] } {
  // A round box's wall is one strip or one board's worth of staves, and its top ring is always there.
  const body = isRoundBox(p)
    ? ["bottom", p.roundWall === "staves" ? "stave-1" : "band", "top"]
    : ["bottom", ...wallIds(p), ...(p.lid === "fixed" ? ["top"] : [])];
  return {
    body,
    lid: isDoorLid(p) ? chestLeaves(p).map((l) => leafId(l, "lid-top"))
      : isGluedLid(p) ? lidPanels(p).map((q) => q.id)
      : isChestLid(p) ? chestLeaves(p).flatMap((l) => ["lid-top", ...lidWallIds(p)].map((id) => leafId(l, id)))
      : p.lid === "liftoff" || p.lid === "chest" ? ["lid-top", ...lidWallIds(p)]
      : isSlidingLid(p) ? ["lid-slide"] : [],
    // The boards glued inside the walls: not the box, not the lid, and worth
    // their own row because a maker usually cuts them from another board.
    trim: !isSlidingLid(p) ? []
      : isRailSlide(p) ? ["rail-upper", "rail-lower"]
        : ["liner-left", "liner-right", "rail-left", "rail-right", ...groovePegs(p).map((q) => q.id)],
    dividers: boxDividers(p).map((d) => d.id),
  };
}

/**
 * Where the polygon's own middle sits inside the model. A polygon of an odd
 * number of sides is not symmetric about its middle, so this is not the middle
 * of the box: the corners are put down so the outline starts at 0,0.
 */
function modelCentre(p: BoxParams): Vec2 {
  const pts = polygonPoints(outerApothem(p), p.sides);
  const xs = pts.map((q) => q[0]);
  const ys = pts.map((q) => q[1]);
  return [-Math.min(...xs), -Math.min(...ys)];
}

/**
 * The lid of a hinged box. On rings: four walls and a top standing on the rim,
 * flush with the box's own faces, turning on the discs at its hinge corners. As
 * a door: one board lying in the top opening. Either way it is not jointed to
 * the box: the hinge holds it. With two leaves, each is such a lid over its
 * half of the box, the second turning on the opposite side.
 */
function chestLidPanels(p: BoxParams): Panel[] {
  if (!isChestLid(p)) return [];
  return chestLeaves(p).flatMap((leaf) => leafPanels(p, leaf));
}

function leafPanels(p: BoxParams, leaf: Leaf): Panel[] {
  const t = p.thickness;
  const f = hingeFrame(p, leaf);
  const id = (s: string) => leafId(leaf, s);
  const named = (s: string) => (leaf ? `${s} 2` : s);
  const two = hasTwoLeaves(p);
  const [z0, zTop] = chestLidZ(p);
  const top = zTop - t["lid-top"];
  const latches = chestLatches(p, leaf);
  if (isDoorLid(p)) {
    // One board in the top opening; its pins and its tongue are its own
    // outline, past the ranges the solver joints with, because nothing is
    // jointed at a hinge.
    const h = chestDoor(p, leaf);
    const [lo, hi] = [f.flat(h.b0, h.a0), f.flat(h.b1, h.a1)];
    return [{
      id: id("lid-top"), name: named("Lid"), normal: 2, offset: h.height - h.board, thickness: h.board,
      uRange: [Math.min(lo[0], hi[0]), Math.max(lo[0], hi[0])], vRange: [Math.min(lo[1], hi[1]), Math.max(lo[1], hi[1])],
      outline: f.flatLoop(doorOutline(h, f.L, latches, { free: two ? 0 : t[f.free], end0: t[f.ends[0]], end1: t[f.ends[1]] })),
      priority: 4, group: "lid", outside: 1,
    }];
  }
  // The lid covers its leaf: the whole box, or from just past the middle to
  // the hinge side's outer face.
  const c0 = f.flat(f.start + leafGap(p), 0), c1 = f.flat(f.B, f.L);
  const [x0, x1] = [Math.min(c0[0], c1[0]), Math.max(c0[0], c1[0])];
  const [y0, y1] = [Math.min(c0[1], c1[1]), Math.max(c0[1], c1[1])];
  // The walls reach up into the top board, as a lift-off lid's do, so the top
  // is fingered to them and the lid holds together as one box.
  const wall = (side: SideWall, name: string, normal: 0 | 1, offset: number, outside: 1 | -1): Panel => ({
    id: id(`lid-${side}`), name: named(name), normal, offset, thickness: t[`lid-${side}`],
    uRange: normal === 0 ? [y0, y1] : [x0, x1], vRange: [z0, zTop],
    priority: normal === 0 ? 1 : 3, group: "lid", outside,
  });
  const panels: Panel[] = [
    { id: id("lid-top"), name: named("Lid top"), normal: 2, offset: top, thickness: t["lid-top"], uRange: [x0, x1], vRange: [y0, y1], priority: 4, group: "lid", outside: 1 },
    wall("front", "Lid front", 1, y0, -1),
    wall("back", "Lid back", 1, y1 - t["lid-back"], 1),
    wall("left", "Lid left", 0, x0, -1),
    wall("right", "Lid right", 0, x1 - t["lid-right"], 1),
  ];
  // Latches: the top runs out over its wall, which is cut away under it.
  if (latches.length) {
    const lidTop = panels[0];
    const wallOf = (l: Latch) => (l.edge === "free" ? f.free : l.edge === "end0" ? f.ends[0] : f.ends[1]);
    const tabs = latches.map((l) => f.flatLoop(latchTab(l, f.L, t[`lid-${wallOf(l)}`] + 1)));
    lidTop.outline = unionLoops([rectLoop({ x0, y0, x1, y1 }), ...tabs].map((l) => orientLoop(l, true)))[0].outer;
    for (const l of latches) {
      const q = panels.find((x) => x.id === id(`lid-${wallOf(l)}`))!;
      const cut = latchWallCut(l, top, zTop, 0);
      q.cutouts = [...(q.cutouts ?? []), l.edge === "free" ? cut : f.endLoop(cut)];
    }
  }
  const r = chestRing(p, leaf);
  const disc = ringDisc(r);
  const [e0, e1] = f.ends;
  for (const q of panels) {
    if (q.id === id(`lid-${f.hinge}`)) {
      q.cutouts = ringLidBackCuts(r, f.L, Math.max(t[e0], t[`lid-${e0}`]), Math.max(t[e1], t[`lid-${e1}`]));
    }
    if (q.id === id(`lid-${e0}`) || q.id === id(`lid-${e1}`)) q.cutouts = [...(q.cutouts ?? []), ...ringLidSideCuts(r).map(f.endLoop)];
  }
  // The disc turns with the lid, so it belongs to the lid; it lies in a body
  // end wall's plane, in the ring's hole.
  const [u0, u1] = [f.endU(r.pivotB - r.hole), f.endU(r.pivotB + r.hole)];
  for (const end of f.ends) {
    const w = wallPlace(p, end);
    panels.push({
      id: id(`hinge-${end}`), name: named(`Hinge disc ${end}`), normal: w.normal, offset: w.offset, thickness: t[end],
      uRange: [Math.min(u0, u1), Math.max(u0, u1)], vRange: [r.pivotZ - r.hole, r.pivotZ + r.hole],
      outline: f.endLoop(disc.outline), cutouts: [f.endLoop(disc.slot)], priority: 0, group: "lid", outside: w.outside,
    });
  }
  return panels;
}

/** The lid of a sliding box, and the boards that make its groove. */
function slidePanels(p: BoxParams): Panel[] {
  if (!isSlidingLid(p)) return [];
  if (isRailSlide(p)) return railPanels(p);
  const { width: W, depth: D } = outerSize(p);
  const t = p.thickness;
  const g = slideGroove(p);
  // Where the lid rides: on the liners and under the rails, reaching right out
  // to the walls' inner faces, from the box's front face back to the back wall,
  // which is where it stops. The play in the groove is what it sits away from
  // the walls on each side and at the back, so one number says how free the
  // lid lies - up and down, and from side to side, where plywood varies anyway.
  const play = Math.max(0.1, p.groovePlay);
  const x0 = t.left + play, x1 = W - t.right - play;
  const yBack = D - t.back - play;
  const lid: Panel = {
    id: "lid-slide", name: "Sliding lid", normal: 2, offset: g.floor, thickness: g.lid,
    uRange: [x0, x1], vRange: [0, yBack], priority: 6, group: "lid", outside: 1,
    cutouts: pullCut(p, x0, x1, yBack),
  };
  const pegs = groovePegs(p);
  const holes = (strip: string) => pegs.filter((q) => q.strip === strip).map(pegHole);
  const strip = (id: string, name: string, offset: number): Panel => ({
    id, name, normal: 0, offset, thickness: g.strip, uRange: [t.front, D - t.back], vRange: [floorZ(p), g.floor],
    priority: 0, group: "trim", cutouts: holes(id),
  });
  const rail = (id: string, name: string, offset: number): Panel => ({
    id, name, normal: 0, offset, thickness: g.strip, uRange: [0, D - t.back], vRange: [g.ceiling, outerSize(p).height],
    priority: 0, group: "trim", cutouts: holes(id),
  });
  return [
    lid,
    // The liners run between the front and back walls' inner faces; the rails
    // run the whole depth, so the lid is held down right up to the box's front
    // face. Nothing is needed at the back: the back wall stops the lid.
    strip("liner-left", "Liner left", t.left),
    strip("liner-right", "Liner right", W - t.right - g.strip),
    rail("rail-left", "Rail left", t.left),
    rail("rail-right", "Rail right", W - t.right - g.strip),
    ...pegs.map((q): Panel => ({
      // Lying flat, from the wall's outside face through the strip: a square
      // bar cut from the walls' board, sanded flush outside after gluing.
      id: q.id, name: `Peg ${q.id.slice("groove-peg-".length)}`, normal: 2, offset: q.z - q.size / 2, thickness: q.size,
      uRange: q.side === "left" ? [0, t.left + g.strip] : [W - t.right - g.strip, W],
      vRange: [q.y - q.size / 2, q.y + q.size / 2], priority: 0, group: "trim",
    })),
  ];
}

/** A square peg through a groove's liner or rail and the wall behind it. */
export interface GroovePeg {
  id: string;
  side: "left" | "right";
  /** The liner or rail it holds. */
  strip: string;
  /** Its middle: along the wall, and up. */
  y: number;
  z: number;
  /** Its square's side: the walls' board, which it is cut from. */
  size: number;
}

/**
 * Where a grooved lid's pegs go: two through each liner and each rail, a
 * quarter of the way in from each end of the stretch between the end walls.
 * A strip too low for a peg with half a peg of board above and below it gets
 * none, so a narrow rail is left alone.
 */
export function groovePegs(p: BoxParams): GroovePeg[] {
  if (!isGrooveSlide(p) || !p.groovePegs || isPolygonBox(p) || isBentBox(p)) return [];
  const t = p.thickness;
  const { depth: D, height: H } = outerSize(p);
  const g = slideGroove(p);
  const size = g.strip;
  const y0 = t.front, y1 = D - t.back;
  const ys = [y0 + (y1 - y0) / 4, y1 - (y1 - y0) / 4];
  const strips: { strip: string; side: "left" | "right"; z: [number, number] }[] = [
    { strip: "liner-left", side: "left", z: [floorZ(p), g.floor] },
    { strip: "liner-right", side: "right", z: [floorZ(p), g.floor] },
    { strip: "rail-left", side: "left", z: [g.ceiling, H] },
    { strip: "rail-right", side: "right", z: [g.ceiling, H] },
  ];
  const pegs: GroovePeg[] = [];
  for (const s of strips) {
    if (s.z[1] - s.z[0] < 2 * size) continue;
    for (const y of ys) pegs.push({ id: `groove-peg-${pegs.length + 1}`, side: s.side, strip: s.strip, y, z: (s.z[0] + s.z[1]) / 2, size });
  }
  return pegs;
}

/** A peg's square hole in an upright board along the side: (u, v) is (y, z). */
const pegHole = (q: GroovePeg): Vec2[] =>
  rectLoop({ x0: q.y - q.size / 2, y0: q.z - q.size / 2, x1: q.y + q.size / 2, y1: q.z + q.size / 2 });

/**
 * The lid between two rails, seen from the side it leaves by:
 *
 *   upper rail  ══╤══════════╤══   the box's top board, a U fingered into the
 *   lid           │ ▓▓▓▓▓▓▓▓ │     walls' top edges, open at the front
 *   lower rail  ══╪══════════╪══   a U whose tabs pass through slots in the
 *                 │          │     three closed walls; the front wall stops
 *                                  at its top, and the lid slides out over it
 *
 * Both rails reach `reach` past the walls' inner faces, so the lid's edges
 * rest on the lower one and the upper one holds them down. Each rail is one
 * piece cut from the walls' board, and both are jointed into the box: nothing
 * is glued. The lid runs between the side walls and comes out all the way.
 */
function railPanels(p: BoxParams): Panel[] {
  const { width: W, depth: D, height: H } = outerSize(p);
  const t = p.thickness;
  const r = slideRails(p);
  // The opening in each U: from the inner faces in by `reach`, open at the
  // front, its back corners rounded. u = x, v = y.
  const opening = (front: number): Vec2[] => {
    const x0 = t.left + r.reach, x1 = W - t.right - r.reach, y1 = D - t.back - r.reach;
    const c = Math.min(r.reach, (x1 - x0) / 2);
    const loop: Vec2[] = [[x0, front], [x1, front]];
    const N = 8;
    for (let i = 0; i <= N; i++) {
      const q = (Math.PI / 2) * (i / N);
      loop.push([x1 - c + c * Math.cos(q), y1 - c + c * Math.sin(q)]);
    }
    for (let i = 0; i <= N; i++) {
      const q = (Math.PI / 2) * (i / N);
      loop.push([x0 + c - c * Math.sin(q), y1 - c + c * Math.cos(q)]);
    }
    return orientLoop(loop, true);
  };
  const x0 = t.left + r.play, x1 = W - t.right - r.play;
  const yBack = D - t.back - r.play;
  const lid: Panel = {
    id: "lid-slide", name: "Sliding lid", normal: 2, offset: r.lidBottom, thickness: r.lid,
    uRange: [x0, x1], vRange: [0, yBack], priority: 6, group: "lid", outside: 1,
    cutouts: pullCut(p, x0, x1, yBack),
    ...(p.pull === "tab" ? { outline: pullTabOutline(x0, x1, yBack, r.lid) } : {}),
  };
  return [
    lid,
    {
      id: "rail-upper", name: "Upper rail", normal: 2, offset: H - r.rail, thickness: r.rail,
      uRange: [0, W], vRange: [0, D], cutouts: [opening(-1)], priority: 4, group: "trim", outside: 1,
    },
    {
      // It stops at the front wall's inner face, butting against it.
      id: "rail-lower", name: "Lower rail", normal: 2, offset: r.lidBottom - r.rail, thickness: r.rail,
      uRange: [0, W], vRange: [t.front, D], cutouts: [opening(t.front - 1)], priority: 0, group: "trim",
    },
  ];
}

/**
 * A sliding lid's outline with a grip tab standing out of its front edge:
 * two boards out, rounded, a third of the lid's width long but no more than
 * 40 mm. In the lid's own coordinates, x across and y towards the back.
 */
function pullTabOutline(x0: number, x1: number, yBack: number, board: number): Vec2[] {
  const mid = (x0 + x1) / 2;
  const w = Math.min(40, (x1 - x0) / 3);
  const out = 2 * board;
  const rr = Math.min(out, w / 2);
  const loop: Vec2[] = [[x0, yBack], [x0, 0], [mid - w / 2, 0]];
  const N = 10;
  for (let i = 0; i <= N; i++) {
    const q = (Math.PI / 2) * (i / N);
    loop.push([mid - w / 2 + rr - rr * Math.cos(q), -out + rr - rr * Math.sin(q)]);
  }
  for (let i = 0; i <= N; i++) {
    const q = (Math.PI / 2) * (i / N);
    loop.push([mid + w / 2 - rr + rr * Math.sin(q), -out + rr - rr * Math.cos(q)]);
  }
  loop.push([mid + w / 2, 0], [x1, 0], [x1, yBack]);
  return orientLoop(loop, true);
}

/**
 * What a finger catches on to pull the lid: a slot through it near the front
 * edge, or a bite out of the front edge itself. In the lid's own face
 * coordinates, x across and y towards the box's front.
 */
function pullCut(p: BoxParams, x0: number, x1: number, length: number): Vec2[][] {
  if (p.pull === "none" || p.pull === "tab") return [];
  const mid = (x0 + x1) / 2;
  const across = Math.min(45, Math.max(12, (x1 - x0) * 0.3));
  const deep = Math.min(14, Math.max(8, length * 0.12));
  if (p.pull === "notch") {
    // Straddling the front edge, so what is inside it becomes a bite the maker
    // can hook a fingernail behind; the part outside is simply not cut.
    const r = Math.min(deep, across / 2) - 0.01;
    return [roundedRectLoop({ x0: mid - across / 2, y0: -deep, x1: mid + across / 2, y1: deep }, r)];
  }
  const y = deep + 8; // far enough from the edge for a finger to get under
  const r = Math.min(deep / 2, across / 2) - 0.01;
  return [roundedRectLoop({ x0: mid - across / 2, y0: y - deep / 2, x1: mid + across / 2, y1: y + deep / 2 }, r)];
}

/**
 * A lift-off lid whose rim hangs inside the box's walls, under a top the size
 * of the bottom. A stadium box only has it glued: a jointed one would be a
 * band too low to bend.
 */
export function isInsideLid(p: BoxParams): boolean {
  // A round box's lid always drops its guide into the top ring.
  if (p.lid === "liftoff" && isRoundBox(p)) return true;
  return p.lid === "liftoff" && p.lidFit === "inside" && (isGluedLid(p) || !isBentBox(p));
}

/**
 * A lift-off lid whose rim is flat rings glued under the top (see rim.ts). A
 * stadium box's always is: a rim bent round its ends would be too low to bend.
 */
export function isGluedLid(p: BoxParams): boolean {
  return p.lid === "liftoff" && (p.lidRim === "glued" || isBentBox(p) || isRoundBox(p));
}

/** How far the bottom reaches past the walls, mm: none when it is raised. */
export function brimOf(p: BoxParams): number {
  if (isRoundBox(p)) return 0; // its plates are its outline already
  return bottomRaiseOf(p) > 0 ? 0 : Math.max(0, p.brim ?? 0);
}

/** How far a fixed top or a lift-off lid's top reaches past the walls, mm. */
export function topBrimOf(p: BoxParams): number {
  return Math.max(0, p.topBrim ?? 0);
}

/** Least room a raised bottom leaves above it, under the top, mm. */
export const MIN_ROOM_ABOVE_FLOOR = 10;

/**
 * How far the bottom sits up inside the walls, mm. Measured outside, the box
 * keeps its height and the bottom can only rise so far; measured inside, the
 * walls grow to make room below it.
 */
export function bottomRaiseOf(p: BoxParams): number {
  if (isRoundBox(p)) return 0; // the wall stands on the bottom disc
  const raise = Math.max(stacksBelow(p) ? stackMinRaise(p) : 0, p.bottomRaise ?? 0);
  if (raise === 0 || p.dimensions === "inner") return raise;
  const t = p.thickness;
  const top = p.lid === "fixed" ? t.top : 0;
  return Math.max(0, Math.min(raise, p.height - t.bottom - top - MIN_ROOM_ABOVE_FLOOR));
}

/** Whether the walls have a recess below for the box underneath. Not a stadium: its ends are bent. */
export function stacksBelow(p: BoxParams): boolean {
  return !!p.stackBelow && !isBentBox(p) && !isRoundBox(p);
}

/** Whether the walls carry a bump on top for the box above: only an open box has its rim free. */
export function stacksAbove(p: BoxParams): boolean {
  return !!p.stackAbove && p.lid === "none" && !isBentBox(p) && !isRoundBox(p);
}

/** The stacking bump's sizes, cleaned up. */
export function stackEdge(p: BoxParams): { height: number; length: number; play: number; radius: number } {
  const height = Math.max(1, p.stackHeight ?? 8);
  const length = Math.min(0.8, Math.max(0.2, p.stackLength ?? 0.5));
  const play = Math.max(0, p.stackPlay ?? 0.3);
  return { height, length, play, radius: height / 2 };
}

/**
 * Lowest the bottom may sit with a recess under it: above the recess, with a
 * wall board's worth of wall left between the recess and the bottom's slots.
 */
export function stackMinRaise(p: BoxParams): number {
  const e = stackEdge(p);
  return e.height + e.play + p.thickness.wall;
}

/**
 * A wall's stacking shape in its own (u, v): the bump standing on its rim, as
 * an outline, and the recess in its lower edge, as a cut-out. Both are centred
 * on the wall and round their far corners; the recess is the bump grown by the
 * play, so the box above drops onto the one below without forcing.
 */
function stackProfile(p: BoxParams, wall: Panel): { outline?: Vec2[]; cutouts: Vec2[][] } {
  const e = stackEdge(p);
  const [u0, u1] = wall.uRange;
  const [v0, v1] = wall.vRange;
  const mid = (u0 + u1) / 2, half = (e.length * (u1 - u0)) / 2;
  const cutouts: Vec2[][] = [];
  let outline: Vec2[] | undefined;
  if (stacksAbove(p)) {
    const bump = roundedRectLoop({ x0: mid - half, y0: v1 - e.radius - 1, x1: mid + half, y1: v1 + e.height }, e.radius);
    const merged = unionLoops([baseOutline(wall), bump].map((l) => orientLoop(l, true)));
    outline = merged[0].outer;
  }
  if (stacksBelow(p)) {
    const r = e.radius + e.play;
    cutouts.push(roundedRectLoop({ x0: mid - half - e.play, y0: v0 - r - 1, x1: mid + half + e.play, y1: v0 + e.height + e.play }, r));
  }
  return { outline, cutouts };
}

/** z of the bottom's upper face: the floor everything inside stands on. */
export function floorZ(p: BoxParams): number {
  return bottomRaiseOf(p) + p.thickness.bottom;
}

/** How many rings a glued rim has: as asked, but never down to the bottom, or below the box. */
export function rimLayers(p: BoxParams): number {
  const t = p.thickness;
  const H = outerSize(p).height;
  const room = isInsideLid(p) ? H - floorZ(p) - 2 : H;
  return Math.max(1, Math.min(Math.round(p.rimLayers ?? 1), Math.floor(room / t["lid-rim"])));
}

/** A glued rim, said once, for a box the solver builds (a stadium builds its own). */
export function gluedRim(p: BoxParams): GluedRim {
  const t = p.thickness;
  const { width: W, depth: D, height: H } = outerSize(p);
  let outer: Vec2[], inner: Vec2[];
  let top: Vec2[] | undefined;
  if (isPolygonBox(p)) {
    // The outline as cut, the walls' corner tips included - the bottom's own
    // shape - so a ring over the walls clears the tips and nothing of the box
    // has to give way to it.
    const [cx, cy] = modelCentre(p);
    const walls = Array.from({ length: p.sides }, (_, i) => polygonWallPanel(p, i, { id: `w${i}`, name: "", group: "body", apothem: outerApothem(p), thickness: t.wall, z: [0, H] }));
    outer = wallRing(walls);
    inner = polygonPoints(outerApothem(p) - t.wall, p.sides).map(([x, y]) => [x + cx, y + cy] as Vec2);
    // Inside, the top is the bottom's shape: the true polygon, not round the tips.
    top = polygonPoints(outerApothem(p), p.sides).map(([x, y]) => [x + cx, y + cy] as Vec2);
  } else {
    outer = rectLoop({ x0: 0, y0: 0, x1: W, y1: D });
    inner = rectLoop({ x0: t.left, y0: t.front, x1: W - t.right, y1: D - t.back });
  }
  return { ...rimSpec(p, outer, inner, H), ...(top && isInsideLid(p) ? { top } : {}) };
}

/** The rest of a glued rim's spec, whichever builder found its outlines. */
export function rimSpec(p: BoxParams, outer: Vec2[], inner: Vec2[], height: number): GluedRim {
  return {
    outer, inner, height, board: p.thickness["lid-top"], ring: p.thickness["lid-rim"], brim: topBrimOf(p),
    fit: isInsideLid(p) ? "inside" : "over",
    play: p.lidClearance, width: Math.max(1, p.rimWidth ?? 8), solid: !!p.rimSolid && isInsideLid(p),
    layers: rimLayers(p), pins: !!p.rimPins,
  };
}

/**
 * A lift-off lid's own apothem, to its walls' outer faces: the box's, the play,
 * and its wall thickness - or, hanging inside, the box's less its wall and the play.
 */
function lidApothem(p: BoxParams): number {
  return isInsideLid(p)
    ? outerApothem(p) - p.thickness.wall - p.lidClearance
    : outerApothem(p) + p.lidClearance + p.thickness["lid-wall"];
}

/**
 * How high a lift-off lid reaches, its own top included: [lower edge, upper
 * edge]. Hanging inside, its walls are a lip of their own height under the
 * top, and stop short of the bottom.
 */
export function lidZ(p: BoxParams): [number, number] {
  const t = p.thickness;
  const zTop = outerSize(p).height + t["lid-top"];
  // A glued rim is as deep as its rings, inside or out.
  if (isGluedLid(p)) return [zTop - t["lid-top"] - t["lid-rim"] * rimLayers(p), zTop];
  if (isInsideLid(p)) {
    const lip = Math.min(Math.max(p.lipHeight ?? 5, 1), zTop - t["lid-top"] - floorZ(p) - 2);
    return [zTop - t["lid-top"] - lip, zTop];
  }
  const height = Math.min(Math.max(p.lidHeight, t["lid-top"] + 3), zTop);
  return [zTop - height, zTop];
}

/**
 * One wall of a polygon box, standing on face i of the polygon and turned to
 * face outwards. Its ends reach into the corners so fingers can go right
 * through the neighbours.
 */
function polygonWallPanel(
  p: BoxParams, i: number,
  o: { id: string; name: string; group: string; apothem: number; thickness: number; z: [number, number] },
): Panel {
  const n = p.sides;
  const yaw = wallAngle(n, i);
  const [cx, cy] = modelCentre(p);
  const along: Vec2 = [-Math.sin(yaw), Math.cos(yaw)]; // the wall's own u axis
  const out: Vec2 = [Math.cos(yaw), Math.sin(yaw)]; // and its outward direction
  const mid = cx * along[0] + cy * along[1];
  const base = cx * out[0] + cy * out[1];
  const half = wallHalfLength(o.apothem, n, o.thickness);
  return {
    id: o.id, name: o.name, normal: 0,
    offset: base + o.apothem - o.thickness, thickness: o.thickness,
    uRange: [mid - half, mid + half], vRange: o.z,
    priority: 3, group: o.group, outside: 1, yaw,
  };
}

/**
 * Bottom or top of a polygon box: the polygon round the walls' outer faces,
 * grown by the brim. The walls' corner tips reach past it, to be sanded off.
 */
function polygonFlatPanel(
  p: BoxParams, apothem: number,
  o: { id: string; name: string; offset: number; thickness: number; group: string; outside: 1 | -1; brim: number },
): Panel {
  const [cx, cy] = modelCentre(p);
  const outline = polygonPoints(apothem + o.brim, p.sides).map(([x, y]) => [x + cx, y + cy] as Vec2);
  const xs = outline.map((q) => q[0]);
  const ys = outline.map((q) => q[1]);
  return {
    id: o.id, name: o.name, normal: 2, offset: o.offset, thickness: o.thickness,
    uRange: [Math.min(...xs), Math.max(...xs)], vRange: [Math.min(...ys), Math.max(...ys)],
    outline, priority: o.id === "bottom" ? 5 : 4, group: o.group, outside: o.outside,
  };
}

/**
 * The outline the walls stand in, corners included: every wall board reaches
 * into the corner next to it, so the plate under them - and the corner material
 * that belongs to it - reaches just as far. This is the shape that gets cut,
 * and the corners that stick past the box are what gets sanded off.
 */
function wallRing(walls: Panel[]): Vec2[] {
  const pts: Vec2[] = [];
  for (const w of walls) {
    const { eu, en } = panelFrame(w.normal, w.yaw);
    for (const u of w.uRange)
      for (const s of [w.offset, w.offset + w.thickness])
        pts.push([u * eu[0] + s * en[0], u * eu[1] + s * en[1]]);
  }
  return convexHull(pts);
}

/**
 * What a lift-off lid cannot go past at a corner, cut out of a wall. A lid
 * slips over the box, so it needs a band of clear material - the wall's own
 * corner tips reach past that band and come off. Where the walls meet at an
 * acute angle the corner of the lid reaches in past its own inside face all the
 * way to the box, so the lid's wall gives up the same corner from the other
 * side. Either way it is the corner you would otherwise file down to fit.
 */
function lidTipCuts(p: BoxParams, wall: Panel, side: "outside" | "inside"): Vec2[][] | null {
  if (p.lid !== "liftoff") return null;
  // A lid hanging inside leaves the box's walls alone; its own walls' corners
  // reach out past them into the box's walls, and come off.
  const inner = isInsideLid(p);
  if ((inner || isGluedLid(p)) && side === "outside") return null;
  const [u0, u1] = wall.uRange;
  const [v0, v1] = wall.vRange;
  // The body's wall only has to go where the lid rides; the lid's own wall is
  // in the way for its whole height.
  const y0 = side === "outside" ? Math.max(lidZ(p)[0], v0) : v0;
  if (v1 - y0 < 0.01) return null;

  const [cx, cy] = modelCentre(p);
  const roomApothem = inner ? outerApothem(p) - p.thickness.wall : outerApothem(p) + p.lidClearance;
  const room = polygonPoints(roomApothem, p.sides).map(([x, y]) => [x + cx, y + cy] as Vec2);
  const { eu, en } = panelFrame(wall.normal, wall.yaw);
  const corner = (u: number, s: number): Vec2 => [u * eu[0] + s * en[0], u * eu[1] + s * en[1]];
  const footprint = [corner(u0, wall.offset), corner(u1, wall.offset), corner(u1, wall.offset + wall.thickness), corner(u0, wall.offset + wall.thickness)];
  const wrong = side === "outside" || inner
    ? subtractLoops([footprint], [room])
    : intersectLoops([footprint], [room]);
  const stuck = wrong.filter((r) => regionArea(r) > 0.01);
  if (!stuck.length) return null; // at a right angle both sides have room already

  return stuck.map((r) => {
    const us = r.outer.map((q) => q[0] * eu[0] + q[1] * eu[1]);
    return rectLoop({ x0: Math.min(...us), y0, x1: Math.max(...us), y1: v1 });
  });
}

/** How far a wall's corner stands past the outline, mm. Nil at a right angle. */
export function cornerReach(apothem: number, n: number, thickness: number): number {
  return wallHalfLength(apothem, n, thickness) - apothem * Math.tan(Math.PI / n);
}

/**
 * How far a many-sided box's corners stand past its outline when they are
 * sanded off, along the wall, mm: the board's end past the corner point. The
 * fingers need nothing extra to fill the corner. The laser cuts square
 * across the board, and the boards' overlap already reaches the board's end
 * on the inside face, so a finger as long as the overlap ends exactly there.
 * A rectangle has nothing to sand off.
 */
export function sandOverhang(p: BoxParams): number {
  if (!isPolygonBox(p)) return 0;
  const body = cornerReach(outerApothem(p), p.sides, p.thickness.wall);
  const lid = p.lid === "liftoff" && !isInsideLid(p) && !isGluedLid(p)
    ? cornerReach(lidApothem(p), p.sides, p.thickness["lid-wall"])
    : 0;
  return Math.max(0, body, lid);
}

/**
 * A sliding lid needs straight walls to run between and a front wall to slide
 * out over, so it belongs to the square box.
 */
export function isSlidingLid(p: BoxParams): boolean {
  return p.lid === "slide" && !isPolygonBox(p) && !isBentBox(p);
}

/** The groove built inside the walls: the lid rides between liners, under rails. */
export function isGrooveSlide(p: BoxParams): boolean {
  return isSlidingLid(p) && p.slideStyle === "groove";
}

/**
 * A hinged lid needs straight walls to cut its hinge in, and walls
 * square to the lid it turns, so it belongs to the square box.
 */
export function isChestLid(p: BoxParams): boolean {
  return p.lid === "chest" && !isPolygonBox(p) && !isBentBox(p);
}

/** A hinged lid that turns on rings at the box's top-back corners. */
export function isRingHinge(p: BoxParams): boolean {
  return isChestLid(p) && p.hingeStyle !== "door";
}

/** A hinged lid in two leaves meeting in the middle, turning on opposite sides. */
export function hasTwoLeaves(p: BoxParams): boolean {
  return isChestLid(p) && !!p.twoLeaves;
}

/** Which leaf of a hinged lid: the first turns on `hingeSide`, the second on the side opposite. */
export type Leaf = 0 | 1;

/** The leaves a hinged lid has. */
export function chestLeaves(p: BoxParams): Leaf[] {
  return hasTwoLeaves(p) ? [0, 1] : [0];
}

/** The second leaf's parts are the first's ids with a 2: "lid2-top", "hinge2-left". */
export function leafId(leaf: Leaf, id: string): string {
  return leaf ? id.replace(/^(lid|hinge)-/, "$12-") : id;
}

/** Which leaf a lid part belongs to. */
export function leafOf(id: string): Leaf {
  return /^(lid2|hinge2)-/.test(id) ? 1 : 0;
}

/** How far each leaf stays off the middle, so the two pass each other as they turn. */
function leafGap(p: BoxParams): number {
  return hasTwoLeaves(p) ? Math.max(0.05, p.hingePlay) : 0;
}

/** A hinged lid that is one board in the top opening, turning on pins near the right wall. */
export function isDoorLid(p: BoxParams): boolean {
  return isChestLid(p) && p.hingeStyle === "door";
}

type SideWall = "front" | "back" | "left" | "right";

/** Where a square box's wall stands: its plane, and which way is out. */
function wallPlace(p: BoxParams, id: SideWall): { normal: 0 | 1; offset: number; outside: 1 | -1 } {
  const { width: W, depth: D } = outerSize(p);
  const t = p.thickness;
  if (id === "left") return { normal: 0, offset: 0, outside: -1 };
  if (id === "right") return { normal: 0, offset: W - t.right, outside: 1 };
  if (id === "front") return { normal: 1, offset: 0, outside: -1 };
  return { normal: 1, offset: D - t.back, outside: 1 };
}

/**
 * The hinge's own frame on this box (see hinge.ts): `a` along the hinge, 0 to
 * L; `b` across towards the hinge side, 0 to B. The end walls stand at a = 0
 * and a = L, and their own u runs along b - or against it, when the hinge is on
 * the front or the left. The hinge and free walls' own u is `a` itself.
 */
export function hingeFrame(p: BoxParams, leaf: Leaf = 0) {
  const { width: W, depth: D } = outerSize(p);
  const opposite: Record<SideWall, SideWall> = { back: "front", front: "back", left: "right", right: "left" };
  const side = leaf ? opposite[p.hingeSide ?? "back"] : p.hingeSide ?? "back";
  const alongX = side === "back" || side === "front";
  const mirror = side === "front" || side === "left";
  const L = alongX ? W : D, B = alongX ? D : W;
  const ends: [SideWall, SideWall] = alongX ? ["left", "right"] : ["front", "back"];
  const keepTurn = (from: Vec2[], to: Vec2[]) => (Math.sign(signedArea(from)) === Math.sign(signedArea(to)) ? to : [...to].reverse());
  /** An end wall's own u for an across coordinate b. */
  const endU = (b: number) => (mirror ? B - b : b);
  /** The top board's (x, y) for a point (b, a) in the frame. */
  const flat = (b: number, a: number): Vec2 => {
    const bb = mirror ? B - b : b;
    return alongX ? [a, bb] : [bb, a];
  };
  return {
    side, L, B, ends, hinge: side as SideWall, free: opposite[side],
    /** Where this leaf's free side begins: 0, or the middle of a lid in two leaves. */
    start: hasTwoLeaves(p) ? B / 2 : 0,
    axis: (alongX ? "x" : "y") as "x" | "y",
    endU,
    endLoop: (loop: Vec2[]) => keepTurn(loop, loop.map(([b, z]): Vec2 => [endU(b), z])),
    flat,
    flatLoop: (loop: Vec2[]) => keepTurn(loop, loop.map(([b, a]) => flat(b, a))),
    /** A world point on the axis, at a = 0. */
    world: (b: number, z: number): Vec3 => (alongX ? [0, mirror ? D - b : b, z] : [mirror ? W - b : b, 0, z]),
    /** Any world point, from the frame. */
    point: (a: number, b: number, z: number): Vec3 =>
      (alongX ? [a, mirror ? D - b : b, z] : [mirror ? W - b : b, a, z]),
    /**
     * Which way round the lid opens about the axis (right-hand sense): the
     * free side goes up. Along x with the hinge at the back that is a negative
     * turn; mirroring or turning the frame through a right angle flips it.
     */
    sense: ((alongX ? -1 : 1) * (mirror ? -1 : 1)) as 1 | -1,
  };
}

/** The ring hinge, said once. */
export function chestRing(p: BoxParams, leaf: Leaf = 0): RingHinge {
  const { height } = outerSize(p);
  const t = p.thickness;
  const f = hingeFrame(p, leaf);
  return ringHingeOf({
    height, across: f.B, side: Math.max(t[f.ends[0]], t[f.ends[1]]), back: t[`lid-${f.hinge}`],
    radius: p.hingeRadius, play: p.hingePlay,
  });
}

/** The door hinge, said once. */
export function chestDoor(p: BoxParams, leaf: Leaf = 0): DoorHinge {
  const { height } = outerSize(p);
  const t = p.thickness;
  const f = hingeFrame(p, leaf);
  // A leaf has no free wall: it meets the other leaf in the middle.
  const two = hasTwoLeaves(p);
  return doorHingeOf({
    along: f.L, across: f.B, height,
    free: two ? 0 : t[f.free], hinge: t[f.hinge], end0: t[f.ends[0]], end1: t[f.ends[1]],
    board: t["lid-top"], play: p.hingePlay, start: f.start,
  });
}

/**
 * A hinged lid's latches. A door rests on them, so it always has one: with
 * neither place asked for, it gets the one opposite the hinge. A lid on rings
 * only has them when asked; there they stand off the lid's own walls.
 *
 * Two leaves have no wall opposite the hinge, so their latches are on the end
 * edges, next to the middle: a door's tongue flush with the leaf's edge, so the
 * two leaves' tongues rest side by side in one notch; a lid on rings' a board
 * in from its middle wall.
 */
export function chestLatches(p: BoxParams, leaf: Leaf = 0): Latch[] {
  if (!isChestLid(p) || (isRingHinge(p) && !p.ringLatch)) return [];
  const t = p.thickness;
  const f = hingeFrame(p, leaf);
  const ring = isRingHinge(p);
  const th = (w: SideWall) => (ring ? t[`lid-${w}`] : t[w]);
  const common = {
    along: f.L, across: f.B, hinge: th(f.hinge), end0: th(f.ends[0]), end1: th(f.ends[1]),
    board: t["lid-top"], width: p.latchWidth, length: p.latchLength,
  };
  if (hasTwoLeaves(p)) {
    const g = leafGap(p);
    const free = ring ? t[`lid-${f.free}`] : 0;
    return latchesOf({
      ...common, free: g + free, start: f.start, onFree: false, onEnds: true,
      flushAt: ring ? f.start + g + free + t["lid-top"] : chestDoor(p, leaf).b0,
    });
  }
  const onFree = p.latchOnFree || (!ring && !p.latchOnEnds);
  return latchesOf({ ...common, free: th(f.free), onFree, onEnds: p.latchOnEnds });
}

/**
 * What a hinged lid turns about, whichever hinge it has: the axis, a point on
 * it, and which way round the lid opens about it (the right-hand sense).
 * A lid on rings turns about a line along the hinge side's outer face; a door
 * about a line just inside it.
 */
export function chestPivot(p: BoxParams, leaf: Leaf = 0): { axis: "x" | "y"; at: Vec3; sense: 1 | -1 } {
  const f = hingeFrame(p, leaf);
  if (isDoorLid(p)) {
    const h = chestDoor(p, leaf);
    return { axis: f.axis, at: f.world(h.pivotB, h.pivotZ), sense: f.sense };
  }
  const h = chestRing(p, leaf);
  return { axis: f.axis, at: f.world(h.pivotB, h.pivotZ), sense: f.sense };
}

/** How far below the rim the hinge reaches into the walls it is cut in, mm. */
export function chestHingeDepth(p: BoxParams): number {
  if (isDoorLid(p)) {
    const h = chestDoor(p);
    return h.board / 2 + h.hole;
  }
  const h = chestRing(p);
  return h.hole + h.play;
}

/**
 * Whether a box has room for its own hinge. A ring's hole reaches below the
 * rim, and the lid has to be tall enough to clear the ring with its top. A
 * door's hinge side swings down into the box, and its tongue needs a stretch
 * of side wall to pass through.
 */
export function chestFits(p: BoxParams): boolean {
  return chestLeaves(p).every((leaf) => leafFits(p, leaf));
}

function leafFits(p: BoxParams, leaf: Leaf): boolean {
  const H = outerSize(p).height;
  const t = p.thickness;
  const f = hingeFrame(p, leaf);
  if (isDoorLid(p)) {
    const h = chestDoor(p, leaf);
    const inside = f.L - t[f.ends[0]] - t[f.ends[1]];
    return h.pivotZ - doorSweep(h) > floorZ(p) + 2 && h.b1 - h.b0 > 4 * h.board && chestLatches(p, leaf).length > 0 && inside > 4 * h.board;
  }
  const h = chestRing(p, leaf);
  const [, zTop] = chestLidZ(p);
  // A leaf's end walls ride round the ring on an arc: some of them has to be
  // left between the arc and the middle wall.
  const leafRoom = f.B - f.start - leafGap(p) - t[`lid-${f.free}`] - (h.ring + h.play);
  return h.hole + h.play < H - floorZ(p) - 2 && zTop - t["lid-top"] - H >= h.ring + h.play
    && (!hasTwoLeaves(p) || leafRoom > 2 * t["lid-top"]);
}

/** How high a hinged lid stands, its top included: [lower edge, upper edge]. */
export function chestLidZ(p: BoxParams): [number, number] {
  const t = p.thickness;
  const z0 = outerSize(p).height;
  // A door lies in the opening: the box is as tall as its walls.
  if (isDoorLid(p)) return [z0 - t["lid-top"], z0];
  return [z0, z0 + Math.max(p.lidHeight, t["lid-top"] + 3)];
}

/** The lid running between two rails jointed into the walls. */
export function isRailSlide(p: BoxParams): boolean {
  return isSlidingLid(p) && p.slideStyle !== "groove";
}

/**
 * Where everything of the groove sits, once. Nothing is cut into a wall: the
 * groove is built up out of boards glued to the walls' insides, because a laser
 * cannot cut a channel in the middle of a board's thickness.
 *
 *   top of the walls ─┐
 *                     │ the rails, `rail` tall, overhanging the lid so it lifts
 *   ceiling ──────────┘   out nowhere along its length
 *   (lid top + play) ─┐
 *                     │ the lid, riding on the liners
 *   floor ────────────┘
 *                     │ the liners, and the front wall, which is as low as the
 *   top of the bottom ┘   floor so the lid can be slid out over it
 */
export interface Groove {
  /** z of the lid's underside: the liners' top, and the front wall's top. */
  floor: number;
  /** z of the lid's top face. */
  lidTop: number;
  /** z the rails start at: the lid's top plus the play in the groove. */
  ceiling: number;
  /** Height of the liners, and of the front wall above the bottom board. */
  liner: number;
  /** Height of the rails, which is what the user asked for. */
  rail: number;
  /** Thickness of the liners and rails: they are cut from the wall's board. */
  strip: number;
  /** Thickness of the lid's own board. */
  lid: number;
  /** The least liner height that is still a board rather than a shaving. */
  least: number;
}

export function slideGroove(p: BoxParams): Groove {
  const t = p.thickness;
  const { height: H } = outerSize(p);
  const strip = t.wall;
  const lid = t["lid-top"];
  const rail = Math.max(2, p.railHeight);
  const play = Math.max(0.1, p.groovePlay);
  const least = 2;
  // Whatever height is left over below the lid is the liner's, and the front
  // wall's; too little of it and there is no groove to speak of.
  const liner = Math.max(least, H - floorZ(p) - lid - play - rail);
  const floor = floorZ(p) + liner;
  return { floor, lidTop: floor + lid, ceiling: floor + lid + play, liner, rail, strip, lid, least };
}

/** Whether the box is deep enough for a groove at all. */
export function slideFits(p: BoxParams): boolean {
  const t = p.thickness;
  const { height: H } = outerSize(p);
  return H - floorZ(p) - t["lid-top"] - Math.max(0.1, p.groovePlay) - Math.max(2, p.railHeight) >= slideGroove(p).least;
}

/** How far the lid may be drawn out: its own length, either way. */
export function slideMaxTravel(p: BoxParams): number {
  if (isRailSlide(p)) return outerSize(p).depth - p.thickness.back - slideRails(p).play;
  const { depth: D } = outerSize(p);
  // The lid reaches from the box's front face nearly to the back wall, so
  // that is how far it can go before its back edge leaves the groove.
  return D - p.thickness.back - Math.max(0.1, p.groovePlay);
}

/** Where everything of a rail slide sits, once. */
export interface SlideRails {
  /** Thickness of the rails: they are cut from the walls' board. */
  rail: number;
  /** Thickness of the lid's own board. */
  lid: number;
  /** How free the lid lies: above it, and at its sides and back. */
  play: number;
  /** How far the rails reach past the walls' inner faces. */
  reach: number;
  /** z of the lid's bottom face: the lower rail's top, and the front wall's. */
  lidBottom: number;
  /** z of the lower rail's bottom face: dividers stop under it. */
  lowerBottom: number;
}

/** How far the rails reach past the walls' inner faces, mm. */
const RAIL_REACH = 5;

export function slideRails(p: BoxParams): SlideRails {
  const t = p.thickness;
  const { height: H } = outerSize(p);
  const rail = Math.max(2, t.wall);
  const lid = t["lid-top"];
  const play = Math.max(0.1, p.groovePlay);
  const lidBottom = H - rail - play - lid;
  return { rail, lid, play, reach: RAIL_REACH, lidBottom, lowerBottom: lidBottom - rail };
}

/** Whether the box is tall enough for the rails and still has room inside under them. */
export function slideRailsFit(p: BoxParams): boolean {
  return slideRails(p).lowerBottom - floorZ(p) >= 10;
}

// ------------------------------------------------------- rounded corners

/** The sides of a rectangle or polygon box, counter-clockwise from the front, for rounding its corners. */
function roundedSides(p: BoxParams): { centre: Vec2; sides: RoundedSide[] } {
  if (p.shape === "polygon") {
    const n = p.sides;
    const ids = polygonWallIds(n);
    return {
      centre: modelCentre(p),
      sides: ids.map((id, i) => ({ id, name: `Wall ${i + 1}`, angle: wallAngle(n, i), apothem: outerApothem(p) })),
    };
  }
  const { width: W, depth: D } = outerSize(p);
  return {
    centre: [W / 2, D / 2],
    sides: [
      { id: "front", name: "Front", angle: -Math.PI / 2, apothem: D / 2 },
      { id: "right", name: "Right", angle: 0, apothem: W / 2 },
      { id: "back", name: "Back", angle: Math.PI / 2, apothem: D / 2 },
      { id: "left", name: "Left", angle: Math.PI, apothem: W / 2 },
    ],
  };
}

/** Least radius a rounded corner takes, mm: the plate's rim has to have a bend left inside the wall. */
export function minCornerRadius(p: BoxParams): number {
  return p.thickness.wall + 1;
}

/**
 * Largest radius the corners can have and still leave every side a straight
 * stretch a finger wide, for the plates to be jointed to.
 */
export function maxCornerRadius(p: BoxParams): number {
  const { sides } = roundedSides(p);
  const n = sides.length;
  // Every side shortens by R·tan(turn/2) at each of its two corners.
  const k = Math.tan(Math.PI / n);
  const most = p.shape === "polygon"
    ? sides[0].apothem - p.fingerWidth / (2 * k)
    : (Math.min(outerSize(p).width, outerSize(p).depth) - p.fingerWidth) / 2;
  return Math.max(minCornerRadius(p), most);
}

/** The corners' radius, within what the box allows. */
export function cornerRadiusOf(p: BoxParams): number {
  return Math.min(maxCornerRadius(p), Math.max(minCornerRadius(p), p.cornerRadius ?? 15));
}

/** Which side a rounded box's one strip starts from: the back, or the side nearest it. */
const stripStartSide = (n: number): number => Math.floor(n / 2);

/** The sides a rounded box's wall has a seam at, where they start. */
export function roundedSeamSides(p: BoxParams): Set<string> {
  const { sides } = roundedSides(p);
  return new Set(p.wallPieces === "strip" ? [sides[stripStartSide(sides.length)].id] : sides.map((q) => q.id));
}

/** Narrowest band an open top keeps: 6 mm, and always past the walls' fingers. */
export function minTopRing(p: BoxParams): number {
  return Math.max(6, p.thickness.wall + 3);
}

/** Widest band an open top can have and still be open: a 10 mm hole across at least. */
export function maxTopRing(p: BoxParams): number {
  const least = Math.min(...roundedSides(p).sides.map((q) => q.apothem));
  return Math.max(minTopRing(p), Math.floor(least - 5));
}

/** The open top's band, within what the box allows. */
export function topRingOf(p: BoxParams): number {
  return Math.min(maxTopRing(p), Math.max(minTopRing(p), p.topRing ?? 12));
}

/** The rounded box, said once for its builder. */
function roundedSpec(p: BoxParams): RoundedSpec {
  const t = p.thickness;
  const { height: H } = outerSize(p);
  const { centre, sides } = roundedSides(p);
  return {
    centre, sides, radius: cornerRadiusOf(p), stripStart: stripStartSide(sides.length),
    pieces: p.wallPieces === "strip" ? "strip" : "corners",
    height: H, wall: t.wall,
    bottom: { offset: bottomRaiseOf(p), thickness: t.bottom, brim: brimOf(p) },
    top: p.lid === "fixed"
      ? { offset: H - t.top, thickness: t.top, brim: topBrimOf(p), ring: p.topOpen ? topRingOf(p) : undefined }
      : undefined,
    lid: p.lid === "liftoff" ? (outer, inner) => rimSpec(p, outer, inner, H) : undefined,
  };
}

/** Ids of a rounded box's wall pieces. */
export function roundedWallIds(p: BoxParams): string[] {
  return roundedWallPieceIds(roundedSides(p).sides.length, p.wallPieces === "strip" ? "strip" : "corners");
}

/** How long a rounded box's wall is laid flat, all pieces end to end, mm. */
export function roundedWallLengthOf(p: BoxParams): number {
  const { centre, sides } = roundedSides(p);
  const radius = cornerRadiusOf(p);
  return roundedWallLength(roundedGeometry({ centre, sides, radius }), radius, p.thickness.wall, woodOf(p).k);
}

/** What the stadium builder needs to know besides the box itself. */
const stadiumSettings = (p: BoxParams, kerf = 0): StadiumSettings => ({
  fingerWidth: p.fingerWidth,
  minFingers: p.minFingers,
  kerf,
  cuts: p.flex,
  wood: woodOf(p),
});

/** Bottom, walls and - when the box is closed - top. */
function bodyPanels(p: BoxParams): Panel[] {
  const { width: W, depth: D, height: H } = outerSize(p);
  const t = p.thickness;
  const brim = brimOf(p), topBrim = topBrimOf(p);
  if (!isPolygonBox(p)) {
    const panels: Panel[] = [
      { id: "bottom", name: "Bottom", normal: 2, offset: bottomRaiseOf(p), thickness: t.bottom, uRange: [0 - brim, W + brim], vRange: [0 - brim, D + brim], priority: 5, group: "body", outside: -1 },
      // Under a sliding lid the front wall stops at the groove's floor, so the
      // lid lies on its edge and slides out over it.
      { id: "front", name: "Front", normal: 1, offset: 0, thickness: t.front, uRange: [0, W], vRange: [0, isGrooveSlide(p) ? slideGroove(p).floor : isRailSlide(p) ? slideRails(p).lidBottom : H], priority: 3, group: "body", outside: -1 },
      { id: "back", name: "Back", normal: 1, offset: D - t.back, thickness: t.back, uRange: [0, W], vRange: [0, H], priority: 3, group: "body", outside: 1 },
      { id: "left", name: "Left", normal: 0, offset: 0, thickness: t.left, uRange: [0, D], vRange: [0, H], priority: 1, group: "body", outside: -1 },
      { id: "right", name: "Right", normal: 0, offset: W - t.right, thickness: t.right, uRange: [0, D], vRange: [0, H], priority: 1, group: "body", outside: 1 },
    ];
    if (p.lid === "fixed") {
      panels.push({ id: "top", name: "Top", normal: 2, offset: H - t.top, thickness: t.top, uRange: [0 - topBrim, W + topBrim], vRange: [0 - topBrim, D + topBrim], priority: 4, group: "body", outside: 1 });
    }
    if (isChestLid(p)) {
      // Each leaf's hinge is cut into the walls in its own frame; with two,
      // the end walls carry a hinge at each of their top corners.
      const leaves = chestLeaves(p).map((leaf) => ({ leaf, f: hingeFrame(p, leaf) }));
      const f = leaves[0].f;
      const add = (wall: Panel, cuts: Vec2[][]) => { wall.cutouts = [...(wall.cutouts ?? []), ...cuts]; };
      const isEnd = (id: string) => id === f.ends[0] || id === f.ends[1];
      const merged = (loops: Vec2[][]) => unionLoops(loops.map((l) => orientLoop(l, true))).map((r) => r.outer);
      if (isRingHinge(p)) {
        // The end walls carry the rings, the discs turn in their holes, and the
        // hinge wall steps back from the holes at both corners.
        for (const wall of panels) {
          if (isEnd(wall.id)) {
            wall.outline = merged(leaves.map(({ leaf, f }) => f.endLoop(ringSideOutline(chestRing(p, leaf)))))[0];
            add(wall, leaves.flatMap(({ leaf, f }) => ringSideCuts(chestRing(p, leaf)).map(f.endLoop)));
          }
          for (const { leaf, f } of leaves)
            if (wall.id === f.hinge) add(wall, ringBodyBackCuts(chestRing(p, leaf), f.L, t[f.ends[0]], t[f.ends[1]]));
        }
      } else {
        // The end walls carry the pins' holes and an ear over each; each
        // latch's wall has the notch its tongue rests in, one board deep. Two
        // leaves' tongues side by side share one notch.
        for (const wall of panels) {
          if (isEnd(wall.id)) {
            wall.outline = merged(leaves.map(({ leaf, f }) => f.endLoop(doorWallOutline(chestDoor(p, leaf), f.B))))[0];
            add(wall, leaves.flatMap(({ leaf, f }) => doorWallCuts(chestDoor(p, leaf)).map(f.endLoop)));
            const edge = wall.id === f.ends[0] ? "end0" : "end1";
            const notches = leaves.flatMap(({ leaf, f }) => {
              const h = chestDoor(p, leaf);
              return chestLatches(p, leaf).filter((l) => l.edge === edge)
                .map((l) => f.endLoop(latchWallCut(l, h.height - h.board, h.height, h.play, true)));
            });
            if (notches.length) add(wall, merged(notches));
          }
          if (wall.id === f.free && leaves.length === 1) {
            const h = chestDoor(p);
            add(wall, chestLatches(p).filter((l) => l.edge === "free").map((l) => latchWallCut(l, h.height - h.board, h.height, h.play, true)));
          }
        }
      }
    }
    return panels;
  }
  const A = outerApothem(p);
  const walls: Panel[] = Array.from({ length: p.sides }, (_, i) => {
    const wall = polygonWallPanel(p, i, {
      id: `wall-${i + 1}`, name: `Wall ${i + 1}`, group: "body", apothem: A, thickness: t.wall, z: [0, H],
    });
    const tips = lidTipCuts(p, wall, "outside");
    if (tips) wall.cutouts = tips;
    return wall;
  });
  return [
    polygonFlatPanel(p, outerApothem(p), { id: "bottom", name: "Bottom", offset: bottomRaiseOf(p), thickness: t.bottom, group: "body", outside: -1, brim: brimOf(p) }),
    ...walls,
    ...(p.lid === "fixed"
      ? [polygonFlatPanel(p, outerApothem(p), { id: "top", name: "Top", offset: H - t.top, thickness: t.top, group: "body", outside: 1, brim: topBrimOf(p) })]
      : []),
  ];
}

/**
 * The lift-off lid: an upside-down shallow box that slips over the body - or a
 * top the size of the bottom, resting on the walls' rim, whose own walls hang
 * inside the box's and keep it in place. Those walls stand on the top's
 * underside, away from its edges, so their fingers go through it in slots.
 */
function lidPanels(p: BoxParams): Panel[] {
  if (p.lid !== "liftoff") return [];
  if (isGluedLid(p)) return gluedRimPanels(gluedRim(p));
  const { width: W, depth: D, height: zBody } = outerSize(p);
  const t = p.thickness, c = p.lidClearance;
  const brim = topBrimOf(p);
  const [z0, zTop] = lidZ(p);
  if (isInsideLid(p) && !isPolygonBox(p)) {
    const x0 = t.left + c, x1 = W - t.right - c;
    const y0 = t.front + c, y1 = D - t.back - c;
    return [
      { id: "lid-top", name: "Lid top", normal: 2, offset: zBody, thickness: t["lid-top"], uRange: [0 - brim, W + brim], vRange: [0 - brim, D + brim], priority: 4, group: "lid", outside: 1 },
      { id: "lid-front", name: "Lid front", normal: 1, offset: y0, thickness: t["lid-front"], uRange: [x0, x1], vRange: [z0, zTop], priority: 3, group: "lid", outside: -1 },
      { id: "lid-back", name: "Lid back", normal: 1, offset: y1 - t["lid-back"], thickness: t["lid-back"], uRange: [x0, x1], vRange: [z0, zTop], priority: 3, group: "lid", outside: 1 },
      { id: "lid-left", name: "Lid left", normal: 0, offset: x0, thickness: t["lid-left"], uRange: [y0, y1], vRange: [z0, zTop], priority: 1, group: "lid", outside: -1 },
      { id: "lid-right", name: "Lid right", normal: 0, offset: x1 - t["lid-right"], thickness: t["lid-right"], uRange: [y0, y1], vRange: [z0, zTop], priority: 1, group: "lid", outside: 1 },
    ];
  }
  if (!isPolygonBox(p)) {
    const x0 = -c - t["lid-left"], x1 = W + c + t["lid-right"];
    const y0 = -c - t["lid-front"], y1 = D + c + t["lid-back"];
    return [
      { id: "lid-top", name: "Lid top", normal: 2, offset: zBody, thickness: t["lid-top"], uRange: [x0 - brim, x1 + brim], vRange: [y0 - brim, y1 + brim], priority: 4, group: "lid", outside: 1 },
      { id: "lid-front", name: "Lid front", normal: 1, offset: y0, thickness: t["lid-front"], uRange: [x0, x1], vRange: [z0, zTop], priority: 3, group: "lid", outside: -1 },
      { id: "lid-back", name: "Lid back", normal: 1, offset: D + c, thickness: t["lid-back"], uRange: [x0, x1], vRange: [z0, zTop], priority: 3, group: "lid", outside: 1 },
      { id: "lid-left", name: "Lid left", normal: 0, offset: x0, thickness: t["lid-left"], uRange: [y0, y1], vRange: [z0, zTop], priority: 1, group: "lid", outside: -1 },
      { id: "lid-right", name: "Lid right", normal: 0, offset: W + c, thickness: t["lid-right"], uRange: [y0, y1], vRange: [z0, zTop], priority: 1, group: "lid", outside: 1 },
    ];
  }
  const A = lidApothem(p);
  const walls = Array.from({ length: p.sides }, (_, i) => {
    const wall = polygonWallPanel(p, i, { id: `lid-wall-${i + 1}`, name: `Lid wall ${i + 1}`, group: "lid", apothem: A, thickness: t["lid-wall"], z: [z0, zTop] });
    const tips = lidTipCuts(p, wall, "inside");
    return tips ? { ...wall, cutouts: [...(wall.cutouts ?? []), ...tips] } : wall;
  });
  // Hanging inside, the top is the bottom's shape.
  return [polygonFlatPanel(p, isInsideLid(p) ? outerApothem(p) : A, { id: "lid-top", name: "Lid top", offset: zBody, thickness: t["lid-top"], group: "lid", outside: 1, brim: topBrimOf(p) }), ...walls];
}

/** A divider: a plate standing between two walls, outer face to outer face. */
function dividerPanel(p: BoxParams, d: Divider): Panel {
  if (p.shape === "polygon" && d.pair != null) {
    // Turned a quarter from wall `pair`, so its face looks along that wall and
    // its u runs from the wall across to the wall facing it.
    const l = dividerLine(p, d);
    const yaw = wallAngle(p.sides, d.pair % (p.sides / 2)) + Math.PI / 2;
    // Turned so, the panel's u axis is the direction it runs in.
    const [mx, my] = dividerMiddle(p, d);
    const mid = mx * l.along[0] + my * l.along[1];
    return {
      id: d.id, name: dividerName(p, d), normal: 0, yaw,
      offset: dividerCenter(p, d) - d.thickness / 2, thickness: d.thickness,
      uRange: [mid - l.span / 2, mid + l.span / 2],
      vRange: [bottomRaiseOf(p), dividerTopZ(p)],
      priority: 0, group: "divider",
    };
  }
  const { width: W, depth: D } = outerSize(p);
  const g = slideGroove(p);
  // A grooved sliding lid's dividers keep out of the groove: one running side
  // to side stops at the liners at the sides. One running front to back meets
  // nothing of it. Frames are above the rim, so they leave the dividers alone.
  const walls: [number, number] = d.axis === "x" ? [0, D]
    : !isGrooveSlide(p) ? [0, W]
      : [p.thickness.left + g.strip, W - p.thickness.right - g.strip];
  // One ending on another divider runs on through it to its far face, where
  // its tabs come through as they do through a wall.
  const all = boxDividers(p);
  const face = (id: string | undefined, side: -1 | 1) => {
    const o = id == null ? undefined : all.find((x) => x.id === id && x.pair == null && x.axis !== d.axis);
    return o ? dividerCenter(p, o) + side * o.thickness / 2 : null;
  };
  const a = face(d.from, -1) ?? walls[0], b = face(d.to, 1) ?? walls[1];
  const span: [number, number] = [Math.min(a, b), Math.max(a, b)];
  return {
    id: d.id, name: dividerName(p, d),
    normal: d.axis === "x" ? 0 : 1,
    offset: dividerCenter(p, d) - d.thickness / 2,
    thickness: d.thickness,
    uRange: span,
    vRange: [bottomRaiseOf(p), dividerTopZ(p)],
    priority: 0, group: "divider",
  };
}

/** The panel with this id, as the design builds it, without its cut-outs. */
export function panelForId(p: BoxParams, id: string): Panel | undefined {
  const d = boxDividers(p).find((x) => x.id === id);
  if (d) return dividerPanel(p, d);
  const panels = isRoundBox(p) ? roundPanels(p, outerSize(p), stadiumSettings(p))
    : isStadiumBox(p)
      ? stadiumPanels(p, outerSize(p), stadiumSettings(p))
      : isRoundedBox(p) ? roundedPanels(roundedSpec(p), stadiumSettings(p))
      : [...bodyPanels(p), ...lidPanels(p), ...chestLidPanels(p), ...slidePanels(p)];
  return panels.find((x) => x.id === id);
}

const NOT_WALLS = new Set(["bottom", "top", "lid-top"]);

/** The wall across from this one, where a paired opening goes. Odd polygons have none. */
export function oppositeWall(p: BoxParams, id: string): WallRef | null {
  const wi = wallIndex(id);
  if (wi) {
    const n = p.sides;
    if (n % 2 !== 0) return null; // no wall faces wall k in an odd polygon
    return `${wi.prefix}-${(wi.index + n / 2) % n + 1}`;
  }
  const pairs: [BoxPanelId, BoxPanelId][] = [
    ["front", "back"], ["left", "right"], ["lid-front", "lid-back"], ["lid-left", "lid-right"],
  ];
  for (const [a, b] of pairs) {
    if (id === a) return b;
    if (id === b) return a;
  }
  return null;
}

/** The wall's rectangle in its own face coordinates (a right, b up). */
export function wallFaceRect(p: BoxParams, id: string): Rect | null {
  // A wall that gets bent has no face to place anything on: what is drawn flat
  // on it would come out crooked once the wall is rolled up.
  if (NOT_WALLS.has(id) || isBendId(id)) return null;
  const wall = panelForId(p, id);
  return wall ? faceRect(wall) : null;
}

/** Least material that may stay between an opening and the joint next to it, mm. */
const OPENING_WEB = 3;

/**
 * Edges of a wall that an opening must stay out of: the bands where the
 * neighbouring panels are joined to it, plus a web of material so the opening
 * never touches a joint or slices the wall into pieces.
 */
export function openingClearance(p: BoxParams, id: string): { left: number; right: number; bottom: number; top: number } {
  const t = p.thickness;
  const lid = id.startsWith("lid-");
  const web = (band: number) => band + OPENING_WEB;
  const top = lid ? t["lid-top"] : p.lid === "fixed" ? t.top : 0;
  // A lift-off lid hangs from its top panel, so its lower edge is free.
  const bottom = web(lid ? 0 : floorZ(p));
  if (isRoundedBox(p) && !lid) {
    // A side's face is its straight stretch, from bend to bend. It keeps a
    // board clear of both, and of a seam's sockets where one starts it.
    const seam = roundedSeamSides(p).has(id) ? seamSetBack(t.wall) + seamDepth(t.wall) : 0;
    return { left: web(Math.max(t.wall, seam)), right: web(t.wall), bottom, top: web(top) };
  }
  const wi = wallIndex(id);
  if (wi) {
    // A polygon wall's face is narrower than its board, which reaches into the
    // corners on both sides; an opening keeps out of that as well.
    const reach = cornerReach(lid ? lidApothem(p) : outerApothem(p), p.sides, lid ? t["lid-wall"] : t.wall);
    const band = lid ? t["lid-wall"] : t.wall;
    return { left: web(band) + reach, right: web(band) + reach, bottom, top: web(top) };
  }
  const ends: [number, number] = lid
    ? id === "lid-front" || id === "lid-back" ? [t["lid-left"], t["lid-right"]] : [t["lid-front"], t["lid-back"]]
    : id === "front" || id === "back" ? [t.left, t.right] : [t.front, t.back];
  // A stadium's wall strip meets itself at the back's left end, and its
  // dovetails reach that far into the back.
  if (isStadiumBox(p) && id === "back") ends[0] = Math.max(ends[0], seamSetBack(t.wall) + seamDepth(t.wall));
  return { left: web(ends[0]), right: web(ends[1]), bottom, top: web(top) };
}

/** The outside of any flat panel, wall or not, in its own face coordinates: where an opening's position is measured from. */
export function openingFaceRect(p: BoxParams, id: string): Rect | null {
  const panel = panelForId(p, id);
  return panel && canHavePattern(panel) ? faceRect(panel) : wallFaceRect(p, id);
}

/**
 * Where an opening may sit in a panel, in face coordinates. On a wall that
 * keeps it clear of every joint. On any other panel - the bottom, a lid, a
 * divider - it is only the panel's rectangle less a wall's width, and what
 * the opening may cut there is settled once the panel itself is cut: see
 * `cutLate`.
 */
export function openingSafeRect(p: BoxParams, id: string): Rect | null {
  const wall = panelForId(p, id);
  if (!wall) return null;
  const r = isWallId(id) ? wallFaceRect(p, id) : null;
  if (!r) {
    if (!canHavePattern(wall)) return null;
    const f = faceRect(wall), c = p.thickness.wall + OPENING_WEB;
    return f.x1 - f.x0 > 2 * c && f.y1 - f.y0 > 2 * c ? { x0: f.x0 + c, y0: f.y0 + c, x1: f.x1 - c, y1: f.y1 - c } : null;
  }
  const c = openingClearance(p, id);
  // A hinged lid's holes and notches live in the tops of these walls, and an
  // opening has no business inside a hinge.
  const f = isChestLid(p) ? hingeFrame(p) : null;
  // Two leaves on rings step both hinge walls back; two doors cut nothing but the end walls.
  const hinged = f && (id === f.ends[0] || id === f.ends[1]
    || (hasTwoLeaves(p) ? isRingHinge(p) && (id === f.hinge || id === f.free) : id === (isDoorLid(p) ? f.free : f.hinge)));
  if (hinged) {
    c.top = Math.max(c.top, chestHingeDepth(p) + OPENING_WEB);
  }
  // Face coordinates run opposite to the wall's own u axis when seen from outside.
  const flipped = faceFlip(wall);
  return {
    x0: r.x0 + (flipped ? c.right : c.left), y0: r.y0 + c.bottom,
    x1: r.x1 - (flipped ? c.left : c.right), y1: r.y1 - c.top,
  };
}

/** Widest opening a wall takes with its joints left intact, mm. */
export function maxOpeningWidth(p: BoxParams, id: string): number {
  const r = openingSafeRect(p, id);
  return r ? Math.max(0, r.x1 - r.x0) : 0;
}

/** Widest opening that fits both an opening and its pair. */
export function maxOpeningWidthFor(p: BoxParams, o: Opening): number {
  const mate = o.pair ? oppositeWall(p, o.panel) : null;
  const walls = mate ? [o.panel, mate] : [o.panel];
  return Math.min(...walls.map((w) => maxOpeningWidth(p, w)));
}

/** How high an opening is for its width where its shape says so, or null where both are free. */
export function openingRatio(o: Opening): number | null {
  if (o.shape === "round" || o.shape === "fan") return 1;
  return o.shape === "artwork" && o.artwork ? o.artwork.size[1] / o.artwork.size[0] : null;
}

/** Size an opening really gets. */
export function openingSize(o: Opening): [number, number] {
  const k = openingRatio(o);
  return [o.width, k === null ? o.height : o.width * k];
}

/** The opening's holes in its panel's face coordinates: one, or for a fan or a drawing many. */
export function openingOutline(o: Opening): Vec2[][] {
  const [w, h] = openingSize(o);
  const [a, b] = o.center;
  const r: Rect = { x0: a - w / 2, y0: b - h / 2, x1: a + w / 2, y1: b + h / 2 };
  if (o.shape === "round") return [circleLoop(a, b, w / 2)];
  if (o.shape === "fan") return fanLoops(w, o.fanOpen).map((l) => l.map(([x, y]): Vec2 => [a + x, b + y]));
  if (o.shape === "artwork") {
    if (!o.artwork) return [];
    const k = w / o.artwork.size[0];
    return artworkLoops(o.artwork).map((l) => l.map(([x, y]): Vec2 => [a + k * x, b + k * y]));
  }
  if (o.shape === "oval") return [ellipseLoop(a, b, w / 2, h / 2)];
  if (o.shape === "square") return [rectLoop(r)];
  return [roundedRectLoop(r, o.radius)];
}

/**
 * The opening as it can actually be cut: shrunk to what fits, and moved so it
 * stays inside the safe area of every wall it is cut into. Null when there is
 * no room, so a wall is never sliced apart. A fan too big for its panel gives
 * way to the next smaller one there is.
 */
export function clampOpening(p: BoxParams, o: Opening): Opening | null {
  const own = openingSafeRect(p, o.panel);
  const mateId = o.pair ? oppositeWall(p, o.panel) : null;
  // A wall that no wall faces - any odd number of sides - simply has no pair:
  // the opening is cut on its own rather than thrown away.
  const mate = mateId ? openingSafeRect(p, mateId) : null;
  if (!own) return null;

  const rects = mate ? [own, mate] : [own];
  const ratio = openingRatio(o);
  const [roomW, roomH] = [Math.min(...rects.map((r) => r.x1 - r.x0)), Math.min(...rects.map((r) => r.y1 - r.y0))];
  let width = Math.min(o.width, roomW, ratio === null ? Infinity : roomH / ratio);
  if (o.shape === "fan") width = fanWithin(width)?.size ?? 0;
  const height = ratio === null ? Math.min(o.height, roomH) : width * ratio;
  // A drawing may be a long thin one.
  const least = o.shape === "artwork" ? MIN_ARTWORK_SIZE : MIN_OPENING_SIZE;
  if (!(width >= least && height >= least)) return null;

  // The paired wall sees the opening from the other side, so its centre is
  // mirrored; both walls have to accept the same position.
  let lo = own.x0 + width / 2, hi = own.x1 - width / 2;
  let loB = own.y0 + height / 2, hiB = own.y1 - height / 2;
  if (mate) {
    lo = Math.max(lo, -mate.x1 + width / 2); hi = Math.min(hi, -mate.x0 - width / 2);
    loB = Math.max(loB, mate.y0 + height / 2); hiB = Math.min(hiB, mate.y1 - height / 2);
  }
  if (lo > hi || loB > hiB) return null;

  const center: Vec2 = [Math.min(Math.max(o.center[0], lo), hi), Math.min(Math.max(o.center[1], loB), hiB)];
  return { ...o, center, width, height };
}

/**
 * Where a hole in a wall passes a divider standing behind it - a handle cut
 * right where the box is split - the divider gives way: it stops short of the
 * wall over the hole's height, and a half circle as tall as the hole is cut
 * into its edge, so fingers reach in and get hold. The joint keeps its fingers
 * above and below the hole. `holes` are the cut-outs per wall, in (u, v).
 */
function dividerNotches(p: BoxParams, d: Divider, panel: Panel, holes: Map<string, Vec2[][]>): Vec2[][] {
  const t = p.thickness;
  const { width: W, depth: D } = outerSize(p);
  const [u0, u1] = panel.uRange;
  // The walls at the divider's two ends: where it starts, its inner face, and
  // which way is into the box. A divider kept off a wall (by a sliding lid's
  // liners) does not reach it and needs no notch there.
  const ends: { wall: BoxPanelId; inner: number; outer: number; into: 1 | -1 }[] = [];
  const near = d.axis === "x" ? "front" : "left", far = d.axis === "x" ? "back" : "right";
  const length = d.axis === "x" ? D : W;
  if (u0 < EPS_MM) ends.push({ wall: near, inner: t[near], outer: 0, into: 1 });
  if (u1 > length - EPS_MM) ends.push({ wall: far, inner: length - t[far], outer: length, into: -1 });

  const c = dividerCenter(p, d);
  const [a0, a1] = [c - d.thickness / 2, c + d.thickness / 2];
  const out: Vec2[][] = [];
  for (const end of ends)
    for (const loop of holes.get(end.wall) ?? []) {
      // The wall's u runs along the same world axis the divider is placed on.
      const us = loop.map((q) => q[0]), vs = loop.map((q) => q[1]);
      // A hole only part-way across the divider leaves it standing in the joint.
      if (Math.min(...us) > a0 + EPS_MM || Math.max(...us) < a1 - EPS_MM) continue;
      const v0 = Math.min(...vs), v1 = Math.max(...vs);
      const r = (v1 - v0) / 2, vm = (v0 + v1) / 2;
      // Out past the wall's outer face, along the hole's height, then a half
      // circle into the divider.
      const outside = end.outer - end.into;
      const arc: Vec2[] = [];
      for (let k = 0; k <= NOTCH_SEGMENTS; k++) {
        const a = -Math.PI / 2 + (Math.PI * k) / NOTCH_SEGMENTS;
        arc.push([end.inner + end.into * r * Math.cos(a), vm + r * Math.sin(a)]);
      }
      out.push(orientLoop([[outside, v0], ...arc, [outside, v1]], true));
    }
  return out;
}

const NOTCH_SEGMENTS = 24;
/** Below this, two lengths are the same, mm. */
const EPS_MM = 1e-6;

export function boxDesign(p: BoxParams): Design {
  const panels: Panel[] = isRoundBox(p) ? roundPanels(p, outerSize(p), stadiumSettings(p))
    : isStadiumBox(p)
      ? stadiumPanels(p, outerSize(p), stadiumSettings(p))
      : isRoundedBox(p) ? roundedPanels(roundedSpec(p), stadiumSettings(p))
      : [...bodyPanels(p), ...lidPanels(p), ...chestLidPanels(p), ...slidePanels(p)];
  // Stacking: every wall of the body gets the bump on top and the recess below.
  if (stacksAbove(p) || stacksBelow(p))
    for (const panel of panels) {
      if (panel.group !== "body" || panel.normal === 2) continue;
      const { outline, cutouts } = stackProfile(p, panel);
      if (outline) panel.outline = outline;
      if (cutouts.length) panel.cutouts = [...(panel.cutouts ?? []), ...cutouts];
    }
  // Openings are placed on a wall's face, so flip them back into the panel's
  // own (u, v); a paired opening is cut on the same line through the box.
  const cuts = new Map<string, Vec2[][]>();
  const addCut = (id: string, center: Vec2, o: Opening) => {
    const panel = panels.find((x) => x.id === id);
    if (!panel) return;
    const loops = openingOutline({ ...o, center }).map((l) => l.map((pt) => faceToUv(panel, pt)));
    cuts.set(id, [...(cuts.get(id) ?? []), ...loops]);
  };
  for (const raw of p.openings) {
    const o = isLate(raw) ? null : clampOpening(p, raw);
    if (!o) continue;
    addCut(o.panel, o.center, o);
    const mate = o.pair ? oppositeWall(p, o.panel) : null;
    if (mate) addCut(mate, [-o.center[0], o.center[1]], o);
  }
  for (const panel of panels) {
    const cut = cuts.get(panel.id);
    // Openings join whatever the panel already gives away, such as the pull
    // slot of a sliding lid.
    if (cut) panel.cutouts = [...(panel.cutouts ?? []), ...cut];
  }
  // A groove's pegs go on through the side walls. Not among the openings: a
  // divider has no handle to notch for behind a peg.
  for (const q of groovePegs(p)) {
    const wall = panels.find((x) => x.id === q.side);
    if (wall) wall.cutouts = [...(wall.cutouts ?? []), pegHole(q)];
  }

  // Dividers run straight across, square to the walls: an even polygon's from
  // one wall to the wall facing it, a rectangle's from a wall or another
  // divider to a wall or another divider. A handle cut behind one is only
  // notched into a rectangle's.
  for (const d of boxDividers(p)) {
    const panel = dividerPanel(p, d);
    if (p.shape === "rectangle") {
      const notches = dividerNotches(p, d, panel, cuts);
      if (notches.length) panel.cutouts = notches;
    }
    panels.push(panel);
  }

  const joints: JointSpec[] = [];
  if (isInsideLid(p) && !isGluedLid(p)) {
    // A lid hanging inside has a lip a few millimetres high: too short for
    // fingers at its corners, and they need none, so its walls just butt there.
    const ids = lidWallIds(p);
    const corners: [string, string][] = isPolygonBox(p)
      ? ids.map((id, i) => [id, ids[(i + 1) % ids.length]])
      : [["lid-front", "lid-left"], ["lid-front", "lid-right"], ["lid-back", "lid-left"], ["lid-back", "lid-right"]];
    for (const [a, b] of corners) joints.push({ a, b, type: "none" });
  }
  if (p.lid === "liftoff" && !isInsideLid(p) && !isGluedLid(p)) {
    // A lid slipping over the walls is a shallow box as well: its corners get
    // fingers narrow enough for three in the lid walls' height. A lid so
    // shallow that those would be narrower than the board is thick is a lip,
    // and its corners just butt, as an inside lid's do.
    const [z0, zTop] = lidZ(p);
    const fingerWidth = Math.min(p.fingerWidth, (zTop - z0 - p.thickness["lid-top"]) / 3);
    const ids = lidWallIds(p);
    const corners: [string, string][] = isPolygonBox(p)
      ? ids.map((id, i) => [id, ids[(i + 1) % ids.length]])
      : [["lid-front", "lid-left"], ["lid-front", "lid-right"], ["lid-back", "lid-left"], ["lid-back", "lid-right"]];
    const board = Math.max(...ids.map((id) => p.thickness[thicknessKey(id)] ?? 0));
    if (fingerWidth < p.fingerWidth)
      for (const [a, b] of corners) joints.push(fingerWidth < board ? { a, b, type: "none" } : { a, b, type: "finger", fingerWidth });
  }
  if (isRingHinge(p)) {
    // A hinged lid is a shallow box: its corners are as short as the lid is
    // high, often shorter than one finger. They get fingers narrow enough for
    // three, so the lid's corners interlock rather than just meeting.
    const [z0, zTop] = chestLidZ(p);
    const fingerWidth = Math.min(p.fingerWidth, (zTop - z0 - p.thickness["lid-top"]) / 3);
    for (const leaf of chestLeaves(p)) {
      const id = (s: string) => leafId(leaf, s);
      for (const a of ["lid-front", "lid-back"]) for (const b of ["lid-left", "lid-right"]) joints.push({ a: id(a), b: id(b), type: "finger", fingerWidth });
      // Where a latch runs the top out over a wall, that stretch of their joint
      // is the top's alone.
      const f = hingeFrame(p, leaf);
      const skips = new Map<string, { from: Vec3; to: Vec3 }[]>();
      for (const l of chestLatches(p, leaf)) {
        const [s0, s1] = [l.centre - l.width / 2, l.centre + l.width / 2];
        const wall = id(`lid-${l.edge === "free" ? f.free : l.edge === "end0" ? f.ends[0] : f.ends[1]}`);
        const span = l.edge === "free" ? { from: f.point(s0, 0, 0), to: f.point(s1, 0, 0) } : { from: f.point(0, s0, 0), to: f.point(0, s1, 0) };
        skips.set(wall, [...(skips.get(wall) ?? []), span]);
      }
      for (const [b, skip] of skips) joints.push({ a: id("lid-top"), b, type: "finger", skip });
    }
  }
  // Crossing dividers interlock with a cross-halving joint. The one listed
  // first keeps the lower half, so they go in one after another, each lowered
  // over those before it; where three or more cross at one spot the solver
  // stacks them in that order (see solveAssembly). A rectangle's divider that
  // ends on another is fingered into it, as into a wall.
  const ds = boxDividers(p);
  for (let i = 0; i < ds.length; i++)
    for (let j = i + 1; j < ds.length; j++)
      if (!sameRun(ds[i], ds[j]) && (p.shape !== "rectangle" || dividerMeeting(p, ds[i], ds[j], ds) === "halving")) {
        // A rectangle's has always slotted the width-splitting one from above.
        const owner = p.shape === "rectangle" ? (ds[i].axis === "x" ? ds[i] : ds[j]) : ds[i];
        joints.push({ a: ds[i].id, b: ds[j].id, type: "halving", owner: owner.id });
      }

  // A polygon box with sanded corners: the boards keep their full ends, which
  // the fingers between two walls already fill (see `sandOverhang`). They get
  // no long fingers of their own: the corner is sanded off anyway, and a
  // finger past the board's end would only be more to sand.
  if (isPolygonBox(p) && p.cornerSand) {
    const overhang = 0;
    for (const ids of [wallIds(p), p.lid === "liftoff" && !isInsideLid(p) && !isGluedLid(p) ? lidWallIds(p) : []])
      ids.forEach((a, k) => {
        const b = ids[(k + 1) % ids.length];
        const spec = joints.find((j) => (j.a === a && j.b === b) || (j.a === b && j.b === a));
        if (spec) spec.fingerOverhang = overhang;
        else joints.push({ a, b, type: "finger", fingerOverhang: overhang });
      });
  }
  return { panels, joints };
}

/**
 * A polygon box with flush corners: every wall is cut off square where its
 * outer face meets the next wall's, so nothing stands past the box's outline.
 * The boards run corner to corner, and at any angle blunter than a right one
 * their ends - fingers and all - reach past that point; the blunter the corner,
 * the further. Cut square across the board, a finger then stops a little
 * short of the corner on the inside, which is what flush costs: sanding the
 * corners instead keeps the full ends (`cornerSand`, `sandOverhang`). The
 * box's own long fingers, for sanding off burn marks, still stand past the
 * outline by their length.
 */
function trimPolygonCorners(p: BoxParams, solved: SolvedAssembly): void {
  const [cx, cy] = modelCentre(p);
  for (const part of solved.parts) {
    const w = part.panel;
    if (wallIndex(w.id) === null || w.yaw == null) continue;
    const out: Vec2 = [Math.cos(w.yaw), Math.sin(w.yaw)];
    const along: Vec2 = [-Math.sin(w.yaw), Math.cos(w.yaw)];
    // The outer face's distance from the polygon's middle, and so its length.
    const apothem = w.offset + w.thickness - (cx * out[0] + cy * out[1]);
    // At an acute corner (a triangle's) a square cut at the corner point still
    // has its inside edge past the next wall's outer face: it comes back by
    // as much as the board's thickness runs on at that angle.
    const angle = Math.PI - (2 * Math.PI) / p.sides;
    const acute = angle < Math.PI / 2 - 1e-9 ? w.thickness / Math.tan(angle) : 0;
    const half = apothem * Math.tan(Math.PI / p.sides) - acute + Math.max(0, p.fingerOverhang ?? 0);
    const mid = cx * along[0] + cy * along[1];
    if (mid - half <= w.uRange[0] + 1e-9 && mid + half >= w.uRange[1] - 1e-9) continue;
    const band = rectLoop({ x0: mid - half, y0: -1e5, x1: mid + half, y1: 1e5 });
    part.regions = part.regions
      .flatMap((r) => intersectLoops([r.outer, ...r.holes], [band]))
      .filter((r) => regionArea(r) > 1e-6);
  }
}

/**
 * The box as it gets cut, however its walls are made. A stadium box is laid out
 * by its own builder - its round ends have no overlap to joint, only bend cuts -
 * and every other shape goes through the assembly solver.
 */
export function buildBox(p: BoxParams, s: JointSettings & { kerf?: number }): SolvedAssembly {
  const solved = buildBoxParts(p, s);
  cutLate(p, solved.parts);
  // Patterns go into the panels as they are cut, joints and holes and all, so
  // they keep clear of everything else that is cut into them.
  if (p.patterns?.length) applyPatterns(p.patterns, solved.parts, (q) => canHavePattern(q.panel));
  return solved;
}

/** An opening cut once the panels are: one of many holes, or one in a panel that is not a wall. */
const isLate = (o: Opening) => o.shape === "fan" || o.shape === "artwork" || !isWallId(o.panel) || NOT_WALLS.has(o.panel);

/**
 * Cuts those openings into the finished panels. What would come too near an
 * edge, a joint or a board standing against the panel stays wood.
 */
function cutLate(p: BoxParams, parts: Part[]): void {
  for (const raw of p.openings) {
    const o = isLate(raw) ? clampOpening(p, raw) : null;
    if (!o) continue;
    const cut = (id: string, center: Vec2) => cutLoops(id, openingOutline({ ...o, center }), OPENING_WEB, parts, (q) => canHavePattern(q.panel));
    cut(o.panel, o.center);
    const mate = o.pair ? oppositeWall(p, o.panel) : null;
    if (mate) cut(mate, [-o.center[0], o.center[1]]);
  }
}

/**
 * A panel a pattern can fill: a flat one. A strip that gets bent has its bend
 * cuts where a pattern would go, and nothing drawn on it would stay straight.
 */
export function canHavePattern(panel: Panel): boolean {
  return !panel.faces && !isBendId(panel.id);
}

function buildBoxParts(p: BoxParams, s: JointSettings & { kerf?: number }): SolvedAssembly {
  if (isRoundBox(p)) return roundParts(p, outerSize(p), stadiumSettings(p, s.kerf ?? 0));
  if (!isBentBox(p)) {
    const solved = solveAssembly(boxDesign(p), s);
    // A groove needs room to be built up out of boards: the liner, the lid, its
    // play and the rails all want a slice of the wall's height.
    if (isGrooveSlide(p) && !slideFits(p)) solved.warnings.push({ code: "grooveNoRoom", panels: ["lid-slide"] });
    // The bottom cannot rise far enough over the stacking recess: the box is
    // too low for it, measured outside.
    if (stacksBelow(p) && bottomRaiseOf(p) < stackMinRaise(p) - 1e-9) solved.warnings.push({ code: "stackNoRoom", panels: ["bottom"] });
    // The frames' back bar has to reach into the box by as much as the lid is
    // drawn out; ask for more travel than the box is deep and it bridges the
    // whole opening.
    if (isRailSlide(p) && !slideRailsFit(p)) solved.warnings.push({ code: "railsNoRoom", panels: ["lid-slide"] });
    // The hole has to be cut in what is actually wall: below the rim there is
    // only the bottom board to hole, and a hinge cannot turn in thin air.
    if (isChestLid(p) && !chestFits(p)) solved.warnings.push({ code: "hingeNoRoom", panels: ["lid-back"] });
    if (isPolygonBox(p) && !p.cornerSand) trimPolygonCorners(p, solved);
    return solved;
  }
  const solved = isRoundedBox(p)
    ? roundedParts(roundedSpec(p), stadiumSettings(p, s.kerf ?? 0))
    : stadiumParts(p, outerSize(p), stadiumSettings(p, s.kerf ?? 0));
  // Openings sit on a straight wall's face, which is a stretch of the strip:
  // cut them into the strip where that stretch of it is.
  for (const raw of p.openings) {
    const o = isLate(raw) ? null : clampOpening(p, raw);
    if (!o || isBendId(o.panel)) continue;
    const part = solved.parts.find((q) => q.panel.faces?.some((f) => f.panel.id === o.panel));
    const face = part?.panel.faces?.find((f) => f.panel.id === o.panel);
    if (!part || !face) continue;
    const loops = openingOutline(o).map((l) => l.map((pt) => faceUvToPart(face, faceToUv(face.panel, pt))));
    part.panel.cutouts = [...(part.panel.cutouts ?? []), ...loops];
    part.regions = subtractRegions(part.regions, loops.map((outer) => ({ outer: orientLoop(outer, true), holes: [] })));
    if (part.regions.length > 1) part.warnings.push({ code: "pieces", panels: [part.panel.id], count: part.regions.length });
  }
  return solved;
}
