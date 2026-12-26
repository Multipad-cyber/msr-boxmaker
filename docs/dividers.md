# Dividers

How dividers are built, beyond the rectangle's obvious case. Our own
construction, like everything in the core.

## Where they go

A divider runs straight from one wall to the wall facing it, square to both,
outer face to outer face; its fingers go through slots in both walls and in the
bottom (and a fixed top, at full height). So only boxes whose walls come in
facing, parallel pairs take them (`hasDividers`): the rectangle, and a polygon
of an even number of sides. An odd polygon has a corner across from every
wall, and the stadium's ends are bent.

- `Divider.pair` says which pair of an even polygon's walls it runs between:
  wall `pair` (counted from 0, wall 1 being the front) and the one facing it.
  A divider without one is a rectangle's (`axis` x or y). `boxDividers(p)`
  gives the ones this shape stands up, so switching shape and back keeps
  each set; a pair beyond a smaller polygon's count is taken round it.
- `position` on a polygon is measured along wall `pair`'s inside face, from
  its first corner. `dividerLine(p, d)` turns any divider into the same few
  numbers - the direction position runs in, the direction it runs in, where
  position 0 is, the length position runs over, and the span outer face to
  outer face - so the helpers, the 3D view and the editor treat both shapes
  alike.
- A polygon's divider keeps clear of the corners: one board's room for its
  joint, and on a blunt polygon also the stretch of the inside face the next
  wall's board reaches across, where that board's outer face cuts through:
  `t / tan(2π/n) - t·tan(π/n)`, nothing on a hexagon, 6 mm on a 12-gon with
  4 mm walls. Without it a divider in the corner joins a column with both
  walls and the corner's cells clash.
- Dropped into the box, a polygon's divider runs across from the wall nearest
  to where it landed (`placeDivider`); clicked, it goes between the walls
  with the fewest so far.

## Crossings

Two dividers that cross are halved: one keeps the lower half, slotted from
above, the other the upper half. A rectangle's width-splitting one keeps the
lower half, as always; on a polygon the one listed first does. Crossing at an
angle needs nothing special: the overlap of the two boards is a rhombus, so
each one's slot comes out as wide as the other board needs at that angle.

Three or more crossing at one spot - dividers through the middle of a hexagon
or an octagon - cannot be halved in pairs: every pair would claim the same
column, and two of the boards would be cut in two. The solver finds such
stacks (`solveAssembly`: upright panels, each pair halved, whose slabs share a
spot) and shares the crossing out instead:

- The height of the crossing is cut in as many bands as there are boards.
- Taken in design order, the k-th board keeps the k-th band from the bottom
  where all of them stand. Around that, where only some stand, each keeps from
  its own band up to the next one's.
- So every board is slotted from below for those before it and from above for
  those after it, and they go in one at a time, each lowered over the ones
  already in.

The overlap of each pair is split by every other board's slab into convex
pieces (`splitConvex`), each with the boards standing there; a piece where
more than two stand is shared out by the pair of the lowest two, so once.

## Joints a divider cuts short

A divider standing across a joint - through a wall, into the bottom - cuts the
wall-to-bottom joint into stretches. On an octagon's short wall the halves are
under three fingers long, so the joint came out plain. When every stretch of
such a joint is too short, the ones long enough for three fingers half a board
wide get narrower fingers (as stretches between handle holes already did);
slivers between crowded dividers stay plain.

Covered in `assembly.test.ts`: exact fit (no gaps, no collisions) and one
piece per part for a square, hexagons and octagons with one to four dividers,
through the middle, off it, parallel, listed out of turn, in a closed box; the
stack's bands in design order from the bottom; the placement helpers; corner
clearance on 4 to 18 sides; and fingers kept where a divider splits a short
wall. Without the stack, the crossings through the middle come apart; without
the corner clearance, blunt corners clash; without the narrowing, octagon
walls lose their fingers.
