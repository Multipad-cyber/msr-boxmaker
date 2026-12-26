# Lids

Notes on the lids that need more than a board on top: why they are built the way
they are, so it does not have to be worked out again. Everything here is our own
construction; other generators were only compared by their output and photos.

Coordinates as everywhere in the core: `x` across the width, `y` front to back
with the front wall at `y = 0`, `z` up, `H` the top of the walls - the rim.
`W`, `D` from `outerSize(p)`, `t` the thicknesses.

---

## 1. A sliding lid between two rails

`lid: "slide"`, `slideStyle: "rails"` (the default; `"groove"` is the older
construction of liners and rails glued inside the walls). Designs saved with the
earlier `"frames"` style open on rails. `slideRails(p)` says all of it once;
`railPanels` builds it.

### Construction

Two U-shaped rails, each one piece cut from the walls' board, both open at the
front:

```
  top of the box            H
  -------------------------  upper rail, rail board thick: the box's top board,
                             fingered into the side and back walls' top edges
  lid top + play            H - rail
  -------------------------  the lid, its own board thick
  lid bottom = lidBottom    H - rail - play - lid      the front wall stops here
  -------------------------  lower rail, rail board thick: its tabs pass through
                             rows of slots in the side and back walls
  lowerBottom               lidBottom - rail           dividers stop here
```

- Both rails reach `reach` (5 mm) past the walls' inner faces on the sides and
  the back, with the U's back corners rounded to the same radius. The lid's
  edges rest on the lower rail and the upper one holds them down.
- The lid runs between the side walls with `play` at each side and at the back,
  from the box's front face to the back wall, and slides out all the way: the
  front wall stops at `lidBottom`, the lower rail butts against its inner face,
  and the upper rail is open above it.
- The lower rail is a finger joint through the walls' middles, so the solver
  cuts its tabs and the walls' slots like any panel standing across a wall.
- Nothing is glued: the walls hold the lower rail in their slots and the upper
  rail on their fingers. Assembly is the walls with the lower rail through
  them, then the upper rail on top.
- Pulls: a finger slot, a bite out of the front edge, or a rounded **tab**
  standing two lid boards out of the front edge (a third of the lid's width,
  at most 40 mm).
- `buildBox` warns `railsNoRoom` when less than 10 mm is left under the lower
  rail.

The back corners' finger joints are cut into stretches by the lower rail; the
stretch the lid runs in is too short for a finger and is simply plain, so a
joint is only reported as fingerless when none of its stretches has one.

### What covers it

`packages/core/src/slide.test.ts`, "a lid running between two rails": the
stack, the rails holding the lid's edges and open at the front, both rails
jointed into the side and back walls and the lower one through slots, no
warnings, the lid sliding all the way out without touching anything (it fails
when the front wall is left full height), the tab pull, dividers under the
lower rail, and `railsNoRoom`. `assembly.test.ts` checks rails with and without
dividers and the tab for gaps and overlaps.

---

## 1a. A sliding lid in a glued groove

`slideStyle: "groove"`. Nothing is cut into a wall: `slideGroove(p)` stacks
the groove out of strips cut from the walls' board and glued to the side walls'
inner faces. Below the lid is a liner, from the floor up to `floor`, between
the front and back walls. Above it is a rail, `railHeight` tall, up to the
rim, along the whole depth.

- The lid reaches out to the walls' inner faces, less `groovePlay` on each side,
  so its edges lie on the liners almost a whole strip wide. It runs from the
  box's front face to `groovePlay` short of the back wall, which stops it.
  It once only filled the room between the liners and had nothing under it.
  There was a back liner as well; the back wall does that job, so it is gone.
- `groovePegs` (off by default): two square pegs through each liner and each
  rail, a quarter of the way in from each end, and on through the wall
  (`groovePegs(p)`). They are cut from the walls' board, so their square is
  one wall board, and they run from the wall's outside face through the
  strip, to be sanded flush. They hold the strips in place while the glue
  sets, as the glued rim's pins do. A strip lower than two boards gets none
  (the default 8 mm rail on 4 mm board just takes them). The holes are
  `cutouts` of the strip and of the side wall; the solver cuts no joint
  where a peg passes, because the hole leaves nothing to overlap.
- A divider running front to back meets nothing of the groove and runs wall
  to wall. One running side to side stops at the liners.

Covered by `slide.test.ts`: the lid's reach over the liners, no back liner,
the travel, the dividers' spans, and the pegs: eight of them, whole, and
square holes in the strips and walls with nothing else taken. A rail too
low gets none.

---

## 2. Hinged lids

`lid: "chest"`, two hinges to choose from with `hingeStyle`, on any of the four
sides with `hingeSide` (default `"back"`, so switching hinges never moves the
hinge). Both are cut out of the boards themselves - no dowel, no pin, no
hardware - and neither joints the lid to the box: the hinge holds it.

Both are worked out in the hinge's own frame: `a` along the hinge, `b` across the
box towards the hinge side, `z` up. `hingeFrame(p)` maps that onto the walls: the
two walls at the ends of the hinge are the **end walls**, the one on the hinge
side the **hinge wall**, the one opposite the **free wall**. An end wall's own `u`
runs along `b`, or against it when the hinge is on the front or the left; the
hinge and free walls' own `u` is `a`. Below, the ring is described hinged at the
back and the door hinged at the right, as the drawings in `hinge.ts` show them. `packages/core/src/hinge.ts` holds the
geometry of both, `chestPivot(p)` says what the lid turns about (an axis, a point
on it, and which way round it opens), and the 3D view turns the lid about it.

### Rings at the corners (`"ring"`, the default)

A lid with walls of its own stands on the rim and turns about a line along the
box's outer back face, at rim height.

- The body's **side walls** each carry a ring at the top-back corner, centred on
  that line: a hole of radius `hole`, and wall one side-wall board wider round it,
  standing out past the back face and above the rim.
- The **disc** cut out of that hole is a part of its own, cut from the side wall's
  board. It has a slot one lid-back board wide, rising from its centre; the corner
  of the lid's back wall sits in the slot and is glued there. The lid turns the
  disc, the disc turns in the ring.
- The **lid's side walls** have an arc cut out round the ring (`ring + play`),
  and the **lid's back wall** keeps only its corner tab inside the side walls'
  planes, up to the slot's height.
- The **body's back wall** steps back from the holes at both corners.
- The lid itself is a shallow box like a lift-off lid: its walls reach up into
  the top board, which is fingered to all four, and its corners get fingers
  narrow enough for three however low the lid is.

`hole` is the hinge-radius setting, never less than 1.6 lid-back boards (the
disc has to hold the corner tab with material round it) or 1.2 side boards. The
lid has to stand at least `ring + play` above the rim under its top, and the hole
has to stay above the bottom board: `chestFits` checks both and `buildBox` warns
`hingeNoRoom`.

### A door in the top (`"door"`)

The lid is one flat board lying flush in the top opening between the front and
back walls, turning about a line from front to back near the right wall. The box
is no taller than its walls.

- **Pins.** A square pin, one lid board each way, stands out of the board's
  front and back edges and passes through a round hole in the front and back
  walls, out to their outer faces. A square turns in a round hole a little wider
  than its half-diagonal: `hole = board / sqrt 2 + play`.
- **Ears.** The pivot is half a board below the rim, so the hole breaks through
  the rim; the front and back walls carry a round ear above the rim to close it,
  `0.8` of their board wider than the hole.
- **Clearance.** The board reaches one board past the pivot towards the right
  wall. Its corners there turn on `hypot(board, board / 2)`, and the pivot stands
  that plus the play from the right wall's inner face, so they clear it.
- **Latches.** See below: the door rests on them away from the hinge.
- **Below it.** The hinge side swings down into the box as the door opens, so
  dividers stop below `pivotZ - sweep - play`, and openings keep off the holes
  and the notch.

Assembly: put the pins into their holes before gluing the front or the back
wall.

### Latches

A latch is a rounded tongue standing out past a wall's face, to lift the lid by
(`hinge.ts`, `latchesOf`, `latchTab`). It goes **opposite the hinge**, in the
middle of that edge (`latchOnFree`), and/or **on the sides**, one at each end of
the hinge in the half away from it, where the lid actually lifts
(`latchOnEnds`). `latchWidth` along the edge and `latchLength` past the face are
shared; left empty, the one opposite takes a third of its edge and the side ones
a quarter of theirs, kept clear of the corners, and both stand out one board
(0 is allowed: the tongue then ends flush with the wall's face).

- **On a door** the tongue is part of the board and passes through a notch in
  the wall's rim, one board deep and the play wider each side: it is what the
  board rests on there. A door always has at least one; with neither place
  chosen it gets the one opposite the hinge.
- **On a lid on rings** latches are optional (`ringLatch`). The lid's top board
  runs out over its wall; the wall is cut away under it, and the joint between
  them skips that stretch (`JointSpec.skip`, stretches of a joint line left
  unjointed, given by two world points), so the top runs through whole and the
  joint is fingered as before either side of it.

### Two leaves (`twoLeaves`)

A barn door, for either hinge: two lids meeting in the middle, the first
turning on `hingeSide`, the second on the side opposite. Each leaf is worked
out in its own hinge frame - `hingeFrame(p, leaf)` is the frame of its own side
- and covers `b` from `start` (the middle, `B / 2`) to `B`; `chestDoor`,
`chestRing`, `chestLatches` and `chestPivot` all take the leaf. The second
leaf's parts carry a 2 in their ids (`lid2-top`, `lid2-front`, `hinge2-left`),
are cut from the first's boards (`thicknessKey`), and `leafOf(id)` tells the 3D
view which axis a part turns about.

- **Doors.** Each leaf is a door with no free wall: its board starts the play
  past the middle, so the two stand twice the play apart. The end walls carry a
  hole and an ear at both top corners. A leaf rests on a latch at each end,
  always: the tongue's edge is flush with the leaf's edge by the middle, so the
  two leaves' tongues lie side by side and their notches merge into one in the
  middle of each end wall. Turning about its pin, a leaf's edge by the middle
  moves outwards by under a hundredth of a millimetre, well inside the gap.
- **Rings.** Each half is a ring lid with walls of its own; the end walls carry
  a ring at both top corners, and both hinge walls step back from the holes.
  The two middle walls stand back to back, twice the play apart. A ring lid's
  bottom edge is at the pivot's height, so as it opens its middle wall swings
  up and away from the other half, never into it. Latches, when asked for, are
  on the end edges a board in from the middle wall. `chestFits` also wants some
  end wall left between the ring's arc and the middle wall.

Covered by "a lid in two leaves" in `hinged.test.ts`: for doors and rings on
two sides each, no warnings and one piece per part; opposite, mirrored pivots;
each leaf turning to 105 degrees clear of the box and of the other leaf, closed
or turning with it; the doors' holes, shared notch and tongues; the rings at all
four corners and the middle walls' gap; and `hingeNoRoom` for a box too narrow
for two ring lids. It fails when the second leaf's notch is left out, when the
leaves overlap, or when the second leaf turns the wrong way.

### What covers both

`packages/core/src/hinged.test.ts`: the pivot, one piece per part and no
warnings, nothing jointed to the lid, the disc's slot holding the corner, the
pins in their holes and the tongue in its notch, dividers and openings kept
clear, and `hingeNoRoom` where it belongs. The turning check puts points through
every lid part - a grid through its material and a line a hair inside its
outline - turns them to 0, 5, 15, 30, 45, 60, 90 and 105 degrees and finds none
inside the body's material, for several board and size combinations and for
both hinges on all four sides. Both hinges on the same side share their axis
and opening direction, and the free side always goes up. It fails
when the pivot is moved a millimetre towards the wall, or the arc in the lid's
side wall is made too small. `assembly.test.ts` checks both hinges, with and
without dividers, for gaps and overlaps.

---

## 2a. The lift-off lid that slips over the walls

`lid: "liftoff"` with the default fit. Its walls are as high as `lidHeight`
less the top, 21 mm at the defaults: too short for three fingers of the box's
finger width, so its corners used to come out plain, with a warning, below a
lid height of 40 mm. Like a hinged lid's, the corners now get fingers narrow
enough for three in that height. A lid so shallow that those would be
narrower than its board is thick is a lip, and its corners butt (`"none"`), as
an inside lid's do.

Covered by `overlid.test.ts`: no warning for a rectangle and polygons of 3 to
12 sides at lid heights from 6 to 40 mm, and fingered corners at the default
height. It fails without either half of the rule.

---

## 2b. A lift-off lid that slips inside the walls

`lid: "liftoff"`, `lidFit: "inside"` (`"over"`, the default, is the lid that
slips over the walls). On the stadium box it only comes glued (2c);
`isInsideLid(p)` says which.

- The top is the bottom's shape and size - grown by the brim, if any (see
  below) - and rests on the walls' top edges, so the box with its lid is one
  lid board taller.
- Under it hangs a lip, `lipHeight` high (5 mm by default), inside the box's
  walls with the lid play, never lower than two millimetres above the bottom
  board (`lidZ`). The lip's boards reach up into the top away from its edges,
  so the solver fingers them through slots in the top: a joint at 90 degrees.
- The lip's corners just butt (a `"none"` joint): a few millimetres is too
  short for fingers, and the lip needs none to hold the lid in place.
- On a polygon the lip boards' outer corners would reach out past their
  outline into the box's walls; `lidTipCuts` trims them to the box's inner
  outline. The box's own walls lose nothing.
- Dividers stop the play below the lip (`dividerCap`).

Covered by `insidelid.test.ts`: the top's size and place, the lip's height and
play, the slots, butt corners with no warnings at the default settings, the lid
going on and coming off without touching the box (also with dividers and on
boxes of 5, 6 and 8 sides), and the height limit. It fails when the lip is
pushed into the box's walls, or when the polygon corners are left untrimmed.

---

## 2c. A lift-off lid with a glued rim

`lid: "liftoff"`, `lidRim: "glued"` (`"jointed"`, the default, is the lid with
finger-jointed walls). A stadium box's lift-off lid is always glued
(`isGluedLid`): a rim bent round its ends would be too low to bend. `rim.ts` builds it from
outlines alone, so the solver's boxes (`gluedRim(p)` in box.ts) and the
stadium's own builder (`stadiumParts`) share it.

- A top board with `rimLayers` flat rings (1 by default) glued under it. The
  rings have a board of their own (`thickness["lid-rim"]`), so a thick ring can
  make a deep rim over the walls in one layer; the top and the pins are cut
  from the lid's top board. Nothing is bent and nothing is jointed, so it
  fits every shape, the stadium included - where a jointed rim would be a bent
  band too low to bend.
- **Over** (`lidFit: "over"`): a ring's inside is the box's outline grown by
  the play, its outside `rimWidth` (8 mm) further out, and the top is as big
  as the ring.
- **Inside** (`lidFit: "inside"`): a ring's outside is the box's inner outline
  shrunk by the play, its inside `rimWidth` further in - or, with `rimSolid`,
  it is a full plate. The top is the bottom's size and rests on the walls'
  rim. A stadium box has this one only glued.
- The outline a ring follows is the box's as cut: on a polygon the walls'
  corner tips included, the bottom's own shape, so the box gives nothing up to
  the ring (the solver only lets a joint go when one hole covers the whole
  overlap, and a ring's hole does). A stadium's is its straight sides and half
  circles, its inner outline the same less the wall.
- `rimPins`: four square pins, one board each way and as long as the stack,
  through square holes in the top and every ring, in the middle of the ring's
  band where it crosses the box's two middle lines. They line the layers up
  while the glue sets and finish flush with the top. Left out where the band is
  narrower than a board and 2 mm.
- The top grows by the brim (`brim`, below) past its usual edge.
- `lidZ` is the stack: `rimLayers` ring boards below the rim, the top above it.
  `rimLayers` stops before an inside rim reaches the bottom; dividers stop the
  play below an inside rim.

Covered by `gluedlid.test.ts`: for a rectangle, a pentagon, a hexagon and a
stadium, over and inside, every part in one piece with nothing jointed and no
warnings; the built ring's play to the box all round, against outlines worked
out in the test; the lid going on and coming off without touching the box
(stadiums excepted, whose bent ends cannot be sampled that way); the stack,
the pins through every layer and in the ring's band; the solid plate; pins
left out of a narrow band; the layer limit and the dividers. It fails when the
ring is pushed into the box, when the stadium's inner outline is taken from
its outer face, and when the pins only go through the top.

---

## 3. Plates flush with the walls, or reaching past them

Two numbers, each for every shape, set in different tools: `brim` (the
Bottom tool) for the bottom (`brimOf`), and `topBrim` (the Lid tool) for a
fixed top and a lift-off lid's top (`topBrimOf`). Both are 0 by default. Not
the hinged or sliding lids, whose tops have their own fit. A design saved when
one brim stood for both loads with the same value in each. A raised bottom
(section 3a) has no brim: `brimOf` is 0 while it is raised.

- **Flush** (0): the plates are the box's outline, and the walls are fingered
  into their edges. On a polygon that is the true polygon round the walls'
  outer faces; the walls' corner tips reach past it and are sanded off (shown
  orange in 3D). Before, a polygon's plates were cut round those tips, which
  made them about 2 mm wider than the walls on every side.
- **Past the walls**: the plates are the outline grown by the brim; the walls
  stand on them and the solver fingers them through slots. On a stadium the
  bent ends then stand on the bottom (and under a fixed top) rather than
  wrapping round it.
- Flush polygon plates showed a gap in the solver: a cut worked out from a
  slanted wall lands on the plate's edge only to the last rounded digit, so a
  notch came out as a hole with a ten-millionth of a millimetre of plate
  round it, or a finger parted from its plate. `assembleRegion` now closes
  gaps and drops webs thinner than 0.00002 mm after cutting.

Covered by `brim.test.ts`: for a rectangle, a pentagon, a hexagon and a
stadium, with a fixed and a lift-off lid, flush plates of the right size with
the fingers in their edges and no warnings; with a brim, plates grown by it,
the walls through slots, and the stadium's bent ends between the plates; and
the bottom's brim and the top's each growing only their own plate. It fails
without the hairline cleanup.

---

## 3a. A bottom raised into the walls

`bottomRaise` (mm, 0 by default; the Bottom tool's "Raised") lifts the bottom
up inside the walls. The walls reach down below it like a skirt and the box
stands on their lower edge. The bottom keeps its flush outline, so its fingers
go out through slots in the walls, a row of them `bottomRaise` above the
walls' lower edge. This is the construction of a sieve or tray that stacks
on the one below.

- `bottomRaiseOf(p)` is the raise as built. With the size measured outside,
  the box keeps its height and the bottom stops `MIN_ROOM_ABOVE_FLOOR` (10 mm)
  under the top, or under the walls' rim. With the size measured inside, the
  walls grow to make room under the bottom.
- `floorZ(p)` (raise plus the bottom's thickness) is the floor everything
  inside stands on. The inside height, the dividers (which now start at the
  raise and finger into the bottom from above), a groove slide's liners, an
  inside lid's lip, a hinge's room, a glued rim's layers and the openings'
  lower margin all measure from it.
- The solver needed one change. The bottom crosses each corner joint between
  two walls away from both its ends, so the corner is split into a long
  stretch above and the short skirt below. Too short for fingers of the
  joint's width, the skirt was left plain, and the corner warned. A stretch
  like that (a corner block strictly inside the joint, the stretch too short
  for a finger on its own, but not a sliver under 1.5 boards) now gets
  narrower fingers, as the stretches beside a hole do. The rest of the joint
  keeps its width. The divider rule for crossed joints is unchanged.
- A stadium's straight walls get the slots the same way. Its bent ends run
  the full height round the bottom, which is glued inside them, as when it
  is flush.

Covered by `raised.test.ts`: a rectangle, a pentagon, a hexagon, an octagon
and a stadium, open, closed and with a lift-off lid, raised 8, 15 and 30 mm.
It checks for no warnings, one piece per part, slots only at the bottom's
height, walls still reaching the ground, fingers in the skirt at every
corner, the inside height both ways of measuring, the cap, the brim ignored,
and dividers standing on the bottom. `assembly.test.ts` adds eight raised
boxes to the exact-fit cases (a mix of thicknesses, dividers, an inside lid,
a door, a groove slide and two polygons).

---

## 3b. Boxes that stack

Two switches that share one set of sizes (`stackEdge(p)`: `stackHeight`, default
8 mm; `stackLength`, the share of each wall's length, 0.2 to 0.8, default
half; `stackPlay`, default 0.3 mm; corners rounded to half the height).

- `stackAbove` (Lid tool, open box only, `stacksAbove`): every wall of the body
  gets a bump standing on the middle of its rim, `stackHeight` tall.
- `stackBelow` (Bottom tool, `stacksBelow`): every wall gets a recess in the
  middle of its lower edge. It is the bump grown by the play on both sides and
  on top, its far corners rounded to match. The bottom is raised to at least
  `stackMinRaise` (recess depth plus a wall board of wall under the bottom's
  slots); `bottomRaiseOf` enforces it. If a box measured outside is too low for
  that, `buildBox` warns `stackNoRoom`. Choosing Flush or Reaches past in the
  Bottom tool turns the recess off.
- Not for a stadium: its bent ends cannot carry a bump. Rectangles and all
  polygons, the same on every wall.
- Both are only a wall's cut shape (`stackProfile`). The bump is added to the
  wall's `outline`, outside its solid, and the recess is a `cutout` well clear
  of the corners. The solver does not change: corners and the bottom's joints
  stay as they were.

Covered by `stack.test.ts`. It runs a rectangle, a pentagon, a hexagon and an
octagon. Each wall's own bump, moved down onto its lower edge, must fit the
recess with the play all round and not loosely past that; the test fails
with the side play removed. Also covered: the bump only on an open box, a
flat box with a bump only, and the warning. Three stacking boxes are among
the exact-fit cases.

---

## 3c. A many-sided box's corners, and long fingers

Two settings. Before, there was one.

- `cornerSand` (Shape tool, n-sided boxes; off by default). A polygon's wall
  boards run corner to corner, so at any angle blunter than a right one their
  ends reach past the outline (`cornerReach`).
  - **Flush** (off): `buildBox` cuts every wall off square where its outer
    face meets the next one (`trimPolygonCorners`), so nothing stands past the
    outline. At an acute corner (a triangle) the cut comes back by a further
    `t / tan(angle)`, or the inside edge would poke out. A finger then stops a
    little short of the corner on the inside.
  - **Sand off** (on): the boards keep their full ends (`wallHalfLength`), and
    nothing more. The corner is already filled. The laser cuts square across
    the board, and the two boards' overlap reaches the board's end on the
    inside face (where one board's inner face meets the next one's outer
    face, `t · cot(360°/n)` past the corner point). So a finger as long as
    the overlap ends exactly at the board's end. The joints between two
    walls get `JointSpec.fingerOverhang: 0`, which also keeps the box's own
    long fingers out of them. The corner is sanded off anyway.
    `sandOverhang(p)` is now only that reach (`cornerReach`), shown on the
    button, unrounded.
  - Before: the n-sided boxes came in (`8753290`) with exactly this, at the
    default flush length. `3ae21c6` then added a "fill the corners" length
    of `cornerReach`, rounded up to half a millimetre and capped at a board,
    on the assumption that a finger as long as the overlap stops short of
    the corner. It does not. The extra length grows along the next board's
    normal, which is `sin(360°/n)` of it along the wall, so the fingers
    ended 1.4 to 2.8 mm past their own board's end (5 to 12 sides). It also
    went into every joint, the bottom's included. And "Flush" left the board
    ends standing past the outline.
- `fingerOverhang` (Joints tool, every box): Flush, or Sand off (1 mm by
  default, any length with the slider). Every finger stands that far past the
  board it goes through, so it can be sanded off with its burn marks. With
  flush corners the trim leaves the walls that much longer, so the corners
  stand out by the same amount. With sanded corners the corners take the
  longer of the two.
- A design saved with a polygon whose long fingers were exactly
  `sandOverhang` loads as sanded corners and flush fingers.
- The 3D view's sanding orange leaves out rounding slivers under 0.01 mm².
  Along a slanted edge they were long enough to show as orange patches.

Covered by `flush.test.ts`: polygons of 3, 5, 6, 8 and 12 sides with flush
corners leave nothing past the outline on either face of any wall; sanded
corners stand past it, and the bottom and top don't. Sanded corners' walls
end exactly at their boards' ends, with and without the box's 1 mm long
fingers. The 1 mm general overhang
stands out about 1 mm at flush corners, is longer at sanded ones, and is the
same on the bottom either way.

---

## 4. Not built

- **Doors in a front face**, hinged at one side, singly or as a pair meeting in
  the middle. A vertical pivot cannot be cut inside a flat wall's jamb the way the
  door above is cut, so this needs its own construction - for instance a lintel
  left across the top of the opening, holed, with a pin standing up out of the
  door's top edge into it.
