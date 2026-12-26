# Bend-cut simulation (FEM)

The test strips in `../flex-test` were bent in the computer as well: built from
the app's own cut lines, meshed, bent in CalculiX and read back. The aim is to
understand why the strips did what they did, and to try what was never cut:
other bridge lengths, and shapes at the ends of the cuts.

Done 2026-12-19. Every run uses uniform wood in place of the poplar plywood
(see *The model*); the test results it is checked against are in
`../flex-test/results.md`.

## Setup

- **CalculiX 2.23 and Gmsh** come with FreeCAD (`brew install --cask freecad`,
  2.4 GB): `/Applications/FreeCAD.app/Contents/Resources/bin/ccx`. Another ccx
  can be set with `CCX=…`. This build only has the SPOOLES solver (PARDISO and
  PaStiX are named but not linked), so models are kept small.
- **Python**: `python3 -m venv .venv && .venv/bin/pip install numpy matplotlib gmsh`
  (about 190 MB, ignored by git).
- **Node 26** for `pattern.mjs`, which runs the app's `flexLines` straight from
  `packages/core/src/flex.ts`, so the simulated pattern is the one that is cut.
- `runs/` (ignored by git) holds every run. Result files kept with `--keep`
  are large; the folder was 2.1 GB at the end of this round and can be deleted
  at any time.

## The tools

| File | What it does |
|---|---|
| `pattern.mjs` | The cut lines of a stretch of pattern, from the app's `flexLines`, as JSON. |
| `strip.py` | One strip, meshed in bricks (C3D8I), bent nonlinearly, optionally with the kerf walls in contact (`--contact`). Reads back radius, inside length, stress, moment and kerf openings at every step. `--mode pull` stretches it instead (written, not yet used). |
| `sweep.py` | Runs every strip bent on the forms and checks whether one limit explains them all. |
| `series.py` | One strip, one setting varied (e.g. `--vary conn=1,2,3`), read at one radius. |
| `relief.py` | One strip drawn as the laser cuts it, round kerf ends and all, meshed by Gmsh (quadratic wedges, C3D15), fine at the ends of the cuts. `--shape plain / hole / tee --size …`. Small linear bend. |
| `spiral.py` | Spiral bends (section 4): straight cuts that curl into double spirals instead of stopping at a bridge. Same mesh and solve as `relief.py`. |
| `pull.py` | Pulls a kept `relief.py` / `spiral.py` run lengthwise instead of bending it: how stretchy the pattern is. |
| `view.py` | Picture of a `strip.py --keep` run: the strip bent in 3D, and laid flat, coloured by stress. |
| `closeup.py` | Picture of `relief.py --keep` runs side by side, smooth over the real mesh: one cut end (`--x --y --w`) or the whole strip (`--whole`). |

The result files (`runs/<name>/job.frd`) open in FreeCAD as well. Double-click
a result, pick *Max Principal Stress*, and tick *Displacement → Show* with
factor 1, or the strip is shown flat.

Reproduce:

    .venv/bin/python sweep.py --contact                       # the 15 strips, ~20 min
    .venv/bin/python series.py --t 4 --s 2 --vary conn=1,1.5,2,3,4,5 --at 8
    .venv/bin/python relief.py --t 4 --s 2 --l 20 --shape hole --size 0.6
    .venv/bin/python strip.py --t 4 --s 4 --l 20 --r 14 --contact --full --keep --name view-t4s4
    .venv/bin/python view.py runs/view-t4s4 --r 20

## The model

- **Uniform wood**: E = 8000 MPa, Poisson 0.3, no grain, no plies (4 mm has
  3, 6 mm 6, 8 mm 5). The bend is imposed, so stress and moment scale with E
  and only comparisons, or a limit calibrated on the strips, mean anything.
  The plies are the first thing to add if uniform wood stops being enough.
- **The strip**: the app's cut lines, kerf 0.1 mm cut out, 50 mm wide, 6 lines
  (more below S2) and 3 mm of solid wood at each end. Readings are taken
  between the second line and the last but one, away from the ends.
- **The bend**: both ends rigid, one turned about the cut lines and otherwise
  free, so a pure moment: the strip as it lies loose on a form. Where the
  pattern is the same mirrored across the strip (an even number of pieces a
  line) only half the width is modelled.
- **Contact**: without it the strips pass through each other on the inside
  face from about R80 (T4 S4). With `--contact` the kerf walls press on each
  other instead (penalty 1e5 MPa/mm).

What is read back:

| | |
|---|---|
| `r_in` | the inside radius: a circle through the inside edges of the strips between the cuts, which is what rests on a form |
| `inside` | the inside face's length over its flat length (the disc rig's reading) |
| `body` | the highest principal stress more than 1 mm from any end of a cut: the strips twisting |
| `hot` / `peak` | the highest at the ends of the cuts |
| `moment` | what holding the bend takes, N·mm, the whole 50 mm width: the force in your hands |
| `open` | the widest kerf on the outside face: how far the cuts open up |

### Checks

- **Mesh, bricks**: T4 S4 at R20, 31 000 bricks (8 lines) against the 5 400
  used (6 lines): `body` 138 against 133 MPa, 4 %. `hot` was 441 against 321:
  at a square cut end in bricks it depends on the mesh, so it is not used.
- **Contact**: hardly changes `body` (133.2 against 132.9 MPa at R20), but it
  does the inside face: 0.978 of its length with contact, 0.923 without.
- **Mesh, Gmsh**: the peak at a plain cut end was 492, 525 and 535 MPa with
  0.04, 0.02 and 0.01 mm elements there. 0.02 mm is used, within about 3 %.
- **The two models agree**: T4 S2 at R10, `body` 50.7 (Gmsh, linear) against
  54.3 (bricks, nonlinear, contact), moment 358 against 362 N·mm.
- **But the bricks miss the cut ends**: 142 MPa there, against 525 with the
  real round laser end. That stress is real and about ten times the strips'.

![T4 S4 bent to R21](figures/strip-t4s4-r21.png)

## 1. The strips that were bent

For each strip: the stress and the moment at the smallest form it held and at
the next smaller one. If one limit explained the tests, a single value would
fall inside every window. (`sweep.py --contact`, moment at E = 8000 MPa.)

| Strip | Held | Stress in the strips, MPa | Moment, N·m |
|---|---|---|---|
| T4 S1 L20 | R5 | 38 – … | 0.06 – … |
| T4 S1.5 L20 | R5 | 76 – … | 0.27 – … |
| T4 S2 L20 | R5 | 112 – … | 0.73 – … |
| T4 S3 L20 | R12 | 89 – 138 | 1.19 – 1.82 |
| T4 S4 L20 | R20 | 134 – 162 | 1.67 – 2.12 |
| T4 S2 L10 | R12 | 106 – 168 | 1.54 – 2.33 |
| T4 S2 L40 | R5 | 48 – … | 0.17 – … |
| T6 S1.5 L20 | R8 | 64 – 110 | 0.30 – 0.49 |
| T6 S2 L20 | R12 | 60 – 93 | 0.55 – 0.83 |
| T6 S3 L20 | R25 | 52 – 66 | 1.16 – 1.45 |
| T6 S4 L20 | R30 | 75 – 91 | 2.51 – 3.02 |
| T6 S6 L20 | R70 | 116 – 133 | 3.35 – 3.94 |
| T8 S2 L20 | R16 | 58 – 80 | 0.66 – 0.87 |
| T8 S3 L20 | R25 | 69 – 88 | 1.91 – 2.39 |
| T8 S2 L40 | R8 | 43 – 69 | 0.27 – 0.42 |

"…": held R5, the smallest form, so no upper end.

- **4 mm**: one value, 134–138 MPa, fits all seven strips, the L10 and L40
  ones included. Uniform wood explains the 4 mm tests.
- **6 and 8 mm**: no one value fits, not even within 6 mm. Most stopped at about
  half the 4 mm stress.
- **The moment** does not fit either: the stopping points run from 0.3 to
  3.9 N·m.

This is how the tests were done: only T4 S4 actually snapped. The others were
stopped when they felt close to snapping, when the push got heavy (bad for
building boxes), or when the bend looked too twisted and opened up. Each strip
stopped at whichever came first, so no single limit can fit, and the radii are
*comfortable* limits rather than breaking points. That is what the app wants
anyway, so Auto keeps the fitted rule in `results.md`. The simulation is used
for comparisons: what a change does, in per cent.

Whether thick plywood is also weaker than uniform wood (more cross plies) is
open. Strips of 6 mm bent until they really snap would tell.

### The inside face

Loose on its form, the simulated inside face comes out 2–3.5 % shorter than
cut; the disc rig read about 6 %. As on the discs, it hardly changes with the
radius. In the simulation it is the kerf closing on the inside, so it is less
on wide spacings (3.5 % at S1.5, 2 % at S4); on the discs it was the same for
every spacing.

| | R40 | R30 | R25 | R20 |
|---|---|---|---|---|
| T6 S2, disc | 0.949 | 0.923 | 0.949 | 0.949 |
| T6 S2, simulated | 0.973 | 0.973 | 0.972 | 0.971 |
| T8 S3, disc | 0.953 | 0.940 | 0.927 | – |
| T8 S3, simulated | 0.979 | 0.978 | 0.977 | – |

As a K-factor the simulation says 0.07–0.24, the discs 0.13–0.43 (mostly
above 0.25). So the real
inside face gives more than the kerf: a kerf wider at the inside, charred
walls crushing, the plies, or an offset in how the rig is read. The app keeps
the measured k = 0.27.

## 2. The bridge length

The bridge is the uncut wood between two cut pieces of a line, 3 mm on every
test strip. In the app the pieces get shorter as the bridge gets longer (two
pieces a line on a 50 mm strip), and so they do here.

T4 S2 L20 at R10, round laser ends (`relief.py --conn …`):

| Bridge | Piece | Peak, plain end | Peak, hole 0.6 | Strips | Moment |
|---|---|---|---|---|---|
| 1.5 mm | 22.9 | 536 MPa | 229 | 52 | 0.32 N·m |
| 2 mm | 22.1 | 513 | 214 | 47 | 0.33 |
| **3 mm** | 20.6 | 525 | 214 | 51 | 0.36 |
| 4 mm | 19.1 | 560 | 228 | 55 | 0.38 |
| 5 mm | 17.6 | 603 | 246 | 59 | 0.42 |

The same in bricks, at the radius each strip held, relative to 3 mm
(`series.py`):

| Bridge | T4 S2 at R8: strips / moment | T6 S3 at R25: strips / moment |
|---|---|---|
| 1 mm | 88 % / 86 % | 82 % / 82 % |
| 2 mm | 94 % / 94 % | 91 % / 92 % |
| 4 mm | 108 % / 108 % | 108 % / 109 % |
| 5 mm | 117 % / 118 % | 117 % / 119 % |

- From 1.5 to 3 mm the stress at the cut ends hardly changes; longer bridges
  make it worse, because the pieces left to twist are shorter.
- A shorter bridge bends a little more easily.
- So the 3 mm in use is right; 2 mm would be slightly better. How sturdy a
  short bridge is in real plywood (handling, cutting) uniform wood cannot say.
- The kerfs open the same whatever the bridge (1.7 mm on T4 S2 at R8).

## 3. Shapes at the ends of the cuts

The ends of the cuts are the weak point: about ten times the stress in the
strips, worst at the bridges by the strip's edges, on the outside face. Each
end of a cut inside the board (not where a cut runs out at an edge; two a line
with L20) was given one of

- **hole D**: a round hole, placed inside the cut's length so the bridge keeps
  its full length;
- **tee W**: a short cross-cut of the same kerf.

T4 S2 L20 at R10 (`relief.py`):

| End of the cut | Strip beside it | Peak | Strips | Moment |
|---|---|---|---|---|
| plain (laser, r 0.05) | 1.9 mm | 525 MPa | 51 | 100 % |
| hole 0.2 | 1.85 | 378 (−28 %) | same | 100 % |
| hole 0.3 | 1.8 | 308 (−41 %) | same | 100 % |
| hole 0.4 | 1.75 | 265 (−49 %) | same | 100 % |
| **hole 0.6** | 1.65 | **214 (−59 %)** | same | 99 % |
| **hole 0.8** | 1.55 | **183 (−65 %)** | same | 98 % |
| hole 1.0 | 1.45 | 163 (−69 %) | +5 % | 96 % |
| hole 1.2 | 1.35 | 152 (−71 %) | +11 % | 93 % |
| tee 0.4 | | 429 (−18 %) | same | 99 % |
| tee 0.6 | | 450 (−14 %) | same | 99 % |
| tee 1.0 | | 500 (−5 %) | same | 97 % |
| tee 1.4 | | 560 (+7 %) | +5 % | 95 % |

![Plain end, hole, tee](figures/cut-end-shapes.png)

- **Holes work**: −59 % at 0.6 mm, −65 % at 0.8.
- **Tees do not**: their own ends are as sharp as a plain one, and there are
  two of them.
- **The cost of a hole** is the wood beside it, in the two neighbouring
  strips; the bridge loses nothing. Up to 0.8 mm the strips carry no more and
  the wall is as stiff; from 1.0 mm the strips carry more (+5 %, +11 %) and the
  wall gets a little softer, while the gain at the end flattens (−69 %, −71 %).
  Even at 1.2 mm the hole's edge towards the bridge is still the weakest
  point, about three times the strips.
- **Rule of thumb**: a hole about a third of the spacing, 0.6–0.8 mm on S2.
  On close spacings it has to be smaller (a strip at S1 is 0.9 mm wide); S1 and
  S1.5 are not simulated yet.
- **On the laser** a hole costs no extra pierce: the cut can run on into its
  circle as one path.

![Holes along the strip](figures/holes-whole-strip.png)

![Hole sizes](figures/hole-sizes.png)

Wood forgives a notch more than metal does, and the char changes the edge, so
the real gain will be smaller than these numbers. Strips cut both ways and
bent until they snap will tell how much.

## 4. Spiral bends

An idea from a drawing (`spiralbend.png`): each cut line runs straight and,
instead of stopping short of a bridge, curls into a double spiral; the cut
from the other side curls into the same spiral between the turns of the
first, and both end in its middle. The wood between the two arms is a long
coiled strip, so the bridge becomes a spring and the ends of the cuts sit
where little load arrives. Lines run out through both edges; neighbouring
lines have their spirals half a step apart.

Sizes after the drawing, in line spacings S: spiral diameter 1.4, the two
arms' turns 0.164 apart, each arm about 1.65 turns, a spiral every 3.2 along
a line (fitted to the strip). Where a straight cut turns into a spiral the
corner is rounded (0.25 mm), as the laser goes. On 4 mm board:

- **S4**: spirals Ø5.6, 0.56 mm of wood between the arms, 4 a line.
- **S8**: spirals Ø11.2, 1.2 mm of wood between the arms, 2 a line.

Against straight lines (L20, 3 mm bridges) on the same board, all at R20,
linear, uniform wood:

| | Strips / wood between the arms | Cut ends / arm ends | Force to bend | 10 N stretches 80 mm by |
|---|---|---|---|---|
| straight S4 | 144 MPa | 1520 | 1.61 N·m | 0.8 mm |
| straight S8 | 660 | 6211 | 7.03 | 0.1 |
| **spirals S4** | **28** | 47 | **0.020** | **6.4** |
| spirals S8 | 52 | 197 | 0.055 | 6.7 |

(For scale: straight S2 L20 takes 0.18 N·m at R20.)

![Straight against spirals](figures/spiral-vs-straight.png)

![One spiral, inside face](figures/spiral-closeup.png)

- **Far less stress.** In the spiral the load sits along the inner turns and,
  less sharply than at a plain cut end, at the arm ends. The strips between
  the lines hardly twist (4–8 MPa): the spirals take the bend.
- **So it bends much tighter.** By the yardstick from the 4 mm strips (about
  135–140 MPa in the strips, a smooth stress like the wood between the arms),
  spirals S4 would reach it near R4, spirals S8 near R8, where straight S4
  held R20. A linear estimate: at radii that tight the turns may touch and the
  bend is no longer small.
- **But very soft.** It bends with about 80 times less force than straight S4
  (9 times less than straight S2), and stretches 8 times as easily. In a box
  the floor and the top hold the corners in shape; whether a corner that soft
  sits snug and true is for a test box to show.
- **Not seen in uniform wood**: the wood between the arms runs in every
  direction, so somewhere it always crosses a ply's grain; 0.56 mm of it
  (S4) will be fragile to cut, char and handle; 1.2 mm (S8) less so. The cut
  path is also several times longer.

Next for spirals: test strips in 4 mm, spirals at S6 and S8 against straight
S2 (which held R5): bend until they snap, pull, and look.

## Reading

- DefProc, *Lattice hinge design: choosing torsional stress*
  (defproc.co.uk/analysis/lattice-hinge-design-choosing-torsional-stress):
  the same twisting-link picture, for acrylic. The link length follows from an
  allowed stress chosen by design (36, 20, 10 MPa against a 60 MPa yield gave
  links of 8, 14, 28 mm): lower stress, longer links, robust but floppier.
  The plain torsion formula matches the simulation in the middle of a strip
  (about 70 against 50–60 MPa, T4 S4 at R20); near the bridges the simulation
  finds twice that and at the cut ends ten times, which the article does not
  cover.

## Next

- **Relief test sheet**: 4 mm, S3 and S4 (they snap within the forms; S4
  snapped at R16), each plain, hole 0.6 and hole 1.0. Bend until they snap;
  note the radius and where each broke: at the end of a cut or across a strip.
- **Future strip tests**: per strip and form, note whether it snapped, a photo
  with a ruler (how far it opens), and the push force (a kitchen scale pressed
  onto the form), so each limit can be calibrated on its own.
- **6 mm to snapping**: is thick plywood weaker than uniform wood says?
- **Plies**, as layers with their own grain direction, if it is.
- **Holes on close spacings** (S1, S1.5) and on 6 and 8 mm.
- **A viewer in the browser** (three.js, as the app uses): smooth colours,
  turn it with the mouse, step through the bend. The first step towards a
  stress view in the app itself.
- **In the app**, if the test sheet agrees: holes at the ends of the cuts,
  about a third of the spacing, as an option in the bend-cut settings.
