# msr-boxmaker: guide for AI assistants

msr-boxmaker is a web app that designs finger-jointed boxes for laser cutters: it shows the box in 3D and exports the flat parts as SVG or as a LightBurn project. This guide tells you, an AI assistant, how to build a box with it for the person you are helping. A design is one JSON object. All lengths are millimetres.

## Two ways to build a box

**1. Give the person a link** (works without any tools). Put the design as JSON after `#` in this page's address:

    <address of this page>#{"params":{"width":200,"depth":140,"height":90}}

Percent-encode the JSON (`encodeURIComponent`) so the link survives chats and e-mail: `{` is `%7B`, `}` is `%7D`, `"` is `%22`, `[` is `%5B`, `]` is `%5D`, a space is `%20`; `:` and `,` may stay. The box above becomes:

    #%7B%22params%22:%7B%22width%22:200,%22depth%22:140,%22height%22:90%7D%7D

Opening the link shows that box, ready to edit and export. It replaces the design the person had open, so say so first; the app's Undo does not bring back a design from before the page was loaded.

**2. Drive the page** (if you can run JavaScript in it). `window.boxmaker` has:

- `set(design)`: start a new box from a design. Whatever you leave out takes its default.
- `change(design)`: change only the fields you give. `thickness` and `flex` are merged; lists such as `dividers` are replaced whole.
- `check()`: a report on the box as it is (see "Check your work"). `set` and `change` return the same report.
- `get()`: the whole design as JSON.
- `link()`: a link that opens this design.
- `svg()` and `lightburn()`: the cut file as text.
- `guide`: this text.

Example: `boxmaker.set({params:{width:300,depth:200,height:100,lid:"liftoff"}})`

## Work in this order

1. Ask for, or decide: inside or outside size, board thickness, lid, compartments. If the person says what must fit inside, use `"dimensions":"inner"` and add some room for it to go in and out.
2. Choose the shape, then the size, then the thickness of every board, then the lid.
3. Add dividers, openings and patterns last: they depend on the size.
4. Check the warnings and fix them.
5. Tell the person the outside size, the boards needed, and to cut a test piece first: how tightly the joints fit depends on their laser (`kerf`) and wood.

## The design

    {"params": { ...the box... }, "kerf": 0.1}

`kerf` is the width the laser burns away; 0.1 is a usual start. Everything else goes in `params`, and every field there is optional.

### Shape and size

- `shape`: `"rectangle"` (default), `"polygon"`, `"stadium"` (two straight walls, round ends) or `"round"`.
- `width` (200, left to right), `depth` (140, front to back), `height` (90). At least 20 each. A polygon's `width` is the distance across its flats and a round box's is its diameter; both ignore `depth`.
- `dimensions`: `"outer"` (default) or `"inner"`: what the three sizes measure. The height does not include a lift-off lid.
- `sides`: 3 to 20, polygon only.
- `corners`: `"sharp"` (default) or `"rounded"`, for rectangle and polygon, with `cornerRadius` (15). Rounded, stadium and round boxes bend their walls along bend cuts.
- `roundWall`: `"flex"` (default, one bent strip) or `"staves"` (flat boards, as many as `sides`), round only.

### Boards

`thickness` is an object, each entry in mm. Defaults: bottom 6, everything else 4.

- Sharp-cornered rectangle: `bottom`, `front`, `back`, `left`, `right`, `top`, and for a lid `lid-top`, `lid-front`, `lid-back`, `lid-left`, `lid-right`.
- Every other shape has one entry for all its walls: `wall`, and `lid-wall`.

To cut a whole box from one board, set every entry the box uses to the same number.

- `fingerWidth` (12): width of the joint fingers. About 2 to 4 times the thickness.
- `wood`: `{"preset":"poplar"}`, or `{"preset":"custom","k":0.27,"stiffness":1}`: how it bends. `stiffness` 2 needs twice the radius.

### Lid

`lid` is one of:

- `"none"` (default): open box.
- `"fixed"`: closed for good, glued.
- `"liftoff"`: lifts off. `lidHeight` (25), `lidClearance` (0.5), `lidFit` `"over"` or `"inside"`.
- `"chest"`: hinged. `hingeStyle` `"ring"` (a lid with walls) or `"door"` (a flat board), `hingeSide` `"back"`, `"front"`, `"left"` or `"right"`. Only for a sharp-cornered rectangle.
- `"slide"`: slides out at the front. `slideStyle` `"rails"` or `"groove"`, `pull` `"slot"`, `"notch"`, `"tab"` or `"none"`. Only for a sharp-cornered rectangle.

### Dividers

`dividers` is a list of `{"axis":"x","position":95,"thickness":4}`. `"x"` splits the width, `"y"` the depth. `position` is the middle of the divider, measured from the inner face of the left wall (x) or the front wall (y). Dividers that cross interlock by themselves. `dividerHeight` is one height for all of them; `null` is full height.

For n equal compartments along an inside length L with dividers t thick: compartment c = (L - (n - 1) * t) / n, and divider i (from 1) stands at i * c + (i - 1) * t + t / 2. With outer dimensions, L is the outside size minus the two walls.

These fields are for sharp-cornered rectangles. A polygon with an even number of sides also takes dividers, each with a `pair`: the wall, counted from 0, it runs from; `position` is then measured along that wall.

### Openings

`openings` is a list of `{"panel":"left","shape":"slot","width":90,"height":25,"radius":12.5,"pair":true}`.

- `panel`: `front`, `back`, `left`, `right`, `bottom`, a lid such as `lid-top`, or a divider's id. A polygon's walls are `wall-1` (at the front), `wall-2` and so on. A round box's wall takes none.
- `shape`: `"slot"` (a handle), `"oval"`, `"round"`, `"square"` (any rectangle) or `"fan"`.
- `pair`: `true` cuts the same in the wall opposite. Give it `true` for a pair of handles, once, not one opening per wall.
- `center`: `[across, up]`. Leave it out for the middle of the panel. `check()` gives the area each panel has for it, in the same coordinates; openings are moved and shrunk to stay inside it. On the front wall `across` counts from its left edge and `up` from the underside of the box.

### Patterns

`patterns` is a list of `{"pattern":"honeycomb","panels":["front","back"]}`: walls filled with holes. Patterns: `cells`, `bars`, `triangles`, `honeycomb`, `dots`, `weave`, `lattice`, `mixed`, `stars`, `cubes`, `bursts`, `grain`, `flames`, `arcs`, `waves`, `triweave`, `braid`. `margin` (6) is the wood kept round the edges. `settings` holds a pattern's own numbers under its name, such as `{"honeycomb":{"size":24}}`.

### Bend cuts

Only for bent walls. Leave `flex` out and the app works them out from the radius, board and wood: that is nearly always right. To steer it, `{"flex":{"mode":"auto","margin":1.5,"style":"straight"}}`: `margin` 1 (stiffer) to 3 (bends easier), `style` one of `straight`, `wave`, `zigzag`, `steps`, `arc`, `lens`, `diamond`, `bone`, `hex`, `spiral`. Only straight lines have been tested on wood.

By hand, `"mode":"manual"` with:

- `distance` (2): from one line to the next. All styles.
- `connection` (3): the gap left standing. `width` (20): from the middle of one gap to the middle of the next gap on the neighbouring line; with `"exact":true` a cut is 2 * width - connection long. Not for hex and spiral.
- `amount`: how far waves, zigzags, steps and arcs sway, or how wide the slots of lenses, diamonds and bones are. `repeat`: how often waves, zigzags and steps repeat. `open` (0.1 to 0.9): how much of a cut the slot of a lens or diamond takes.
- `holes` true with `hole`: round holes at the cut ends, and their diameter. For bones `hole` is their round ends, and `neck` (0.1 to 1) the narrow part beside them.
- hex: `count` (pieces up the wall), `long` (one piece), `reach` (its forks). Spiral: `count`, `across` (diameter), `arm` (between its two arms).

Values that would saw the wall apart are pulled back to what holds.

## Check your work

`check()`, `set()` and `change()` return:

- `warnings`: problems in plain words. Aim for an empty list.
- `ignored`: fields you gave that do not exist. Fix their names.
- `outer`, `inner`: the real sizes of the box body.
- `boards`: every part with its `id`, `name`, `thickness`, and `openingArea` `[left, bottom, right, top]` where it takes openings.
- `sheet`: the size of the cut layout with all parts side by side. It is not split by thickness: boards of different thickness have to be cut from different sheets.

Common warnings: "may snap" means the bend is too tight: use a larger radius or a thinner wall. "No room for the hinge" or "rails" means the box is too low or too small. "No fingers" means a joint is too short: use a smaller `fingerWidth`.

Without tools you cannot see the warnings: keep to ordinary proportions, and ask the person to read you any the app shows.

## Examples

Box for a deck of cards, sized from the inside, with a lift-off lid, all from 3 mm board:

```json
{"params":{"dimensions":"inner","width":70,"depth":95,"height":30,"lid":"liftoff","lidHeight":18,"fingerWidth":8,"thickness":{"bottom":3,"front":3,"back":3,"left":3,"right":3,"lid-top":3,"lid-front":3,"lid-back":3,"lid-left":3,"lid-right":3}}}
```

Tool tray, 400 x 250, with three equal compartments and two handles:

```json
{"params":{"width":400,"depth":250,"height":100,"dividers":[{"axis":"x","position":130,"thickness":4},{"axis":"x","position":262,"thickness":4}],"openings":[{"panel":"left","shape":"slot","width":100,"height":25,"radius":12.5,"pair":true}]}}
```

Hexagonal box with a lift-off lid:

```json
{"params":{"shape":"polygon","sides":6,"width":160,"height":80,"lid":"liftoff"}}
```

Pencil box with a sliding lid:

```json
{"params":{"width":220,"depth":80,"height":60,"lid":"slide","slideStyle":"rails"}}
```

Tray with rounded corners and bent walls:

```json
{"params":{"width":260,"depth":180,"height":60,"corners":"rounded","cornerRadius":40}}
```

Round box with waved bend cuts set by hand:

```json
{"params":{"shape":"round","width":160,"height":90,"flex":{"mode":"manual","style":"wave","distance":2,"connection":3,"width":20,"amount":1.6,"repeat":12}}}
```

Lantern with a honeycomb on every wall:

```json
{"params":{"width":140,"depth":140,"height":180,"patterns":[{"pattern":"honeycomb","panels":["front","back","left","right"],"margin":10}]}}
```
