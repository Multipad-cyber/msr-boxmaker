# Bend-cut test results

Strips from `make.ts`: 120 × 50 mm, an 80 mm pattern, gap 3 mm, beam ≈ 0.1 mm.
S = line spacing (mm), L = cut-piece setting (mm). All poplar plywood (Pappel):
4 mm has 3 plies, 6 mm 6, 8 mm 5. Raw sheets: `t4-results.xlsx`, `t6-results.xlsx`.
The same strips simulated, and what the tests leave open: `../flex-fem/README.md`.

## Smallest radius (90° round the corner forms)

"Holds to" is the smallest form that went; the next smaller one felt like it
would snap (6 mm: stopped there, not snapped). Forms: R5, 8, 12, 16, 20, 25, 30,
35, 40, 50, 60, 70; R5 is the smallest, so "R5" means at least that tight.

How "held" was judged: only T4 S4 actually snapped (at R16). The others were
stopped by feel, at whichever came first: it felt close to snapping, the push
got heavy (bad for building boxes), or the bend looked too twisted and opened
up. The three were not noted apart. So these are comfortable limits rather
than breaking points, which is what the app wants; but no single physical
limit fits them all (the simulation shows as much). Next time, note per strip
and form whether it snapped, a photo with a ruler, and the push force.

| S (L20) | 4 mm | 6 mm | 8 mm |
|---|---|---|---|
| 1 | R5, easy | – | – |
| 1.5 | R5 | R8 | – |
| 2 | R5, just | R12 | R16 |
| 3 | R12 | R25 | R25 |
| 4 | R20 (snapped R16) | R30 | – |
| 6 | – | R70 | – |

4 mm, S2 with other cut lengths: L10 → R12, L40 → R5 easy.
8 mm, S2 L40 → R8 (S2 L20: R16): twice the cut length, half the radius, as the fit says.

### Fit

The strips between two cut lines twist, with strain going roughly as
spacing² / (radius × cut length), so

    R_min ≈ k · S² / L

- 4 mm: k ≈ 20–25 fits every strip, the L10 and L40 ones included.
- 6 mm: k ≈ 45–55 for S1.5–S3, ≈ 35 for S4 and S6. Thicker needs about twice
  the radius at the same spacing; the exponent on S looks nearer 1.6–1.8 than 2
  (the forms' steps are coarse, so wait for 3 and 8 mm before fixing it).
- 8 mm: S2 → R16, S3 → R25: hardly more than 6 mm needs. Going from 4
  to 6 mm doubles the radius, 6 to 8 mm barely moves it. Fits the twist
  picture: once the board is several times deeper than the strips between
  the cuts are wide, its depth stops mattering much; at 4 mm with S2–S3 the
  strips are nearly square in section and twist more easily.

## Pulled by hand to near snapping (pattern lengthwise)

| S (L20) | 4 mm | 6 mm | 8 mm |
|---|---|---|---|
| 1 | snapped at +100 | – | – |
| 1.5 | +55 | +20 | – |
| 2 | +15 | +13 | +10 |
| 3 | +15 | +4 | +3 |
| 4 | +5 | +2 | – |
| 6 | – | +1 | – |

4 mm, S2: L10 +4, L40 +85. 8 mm, S2 L40: +30. A limit and a measure of floppiness, not the
stretch a bend takes in a box.

## Stretch on the disc rig (6 mm, loose but touching)

Strip notched onto the disc's tooth, wrapped round, the last cut line read on
the rim scale (mm of arc from where the cuts start). The first line sits at
1.0 (S1.5, S2), 2.5 (S3), 2.0 (S4); flat, first to last line is 78 (S1.5, S2),
75 (S3), 76 (S4).

| Disc | S1.5 | S2 | S3 | S4 |
|---|---|---|---|---|
| R40 | 74.5 | 75 | 73 | 74 |
| R30 | 73 | 73 | 72 | 73 |
| R25 | 73 | 75 | 72 | – |
| R20 | 76 | 75 | – | – |

"–": too stiff to wrap that disc (S6 went round none of them).

Inside face ÷ flat length:

| Disc | S1.5 | S2 | S3 | S4 | mean |
|---|---|---|---|---|---|
| R40 | 0.942 | 0.949 | 0.940 | 0.947 | 0.945 |
| R30 | 0.923 | 0.923 | 0.927 | 0.934 | 0.927 |
| R25 | 0.923 | 0.949 | 0.927 | – | 0.933 |
| R20 | 0.962 | 0.949 | – | – | 0.955 |

The inside face comes out about 6 % shorter than cut, 0.94 ± 0.01, whatever
the radius or spacing (the spread is what ±1 mm of reading gives). Not the
kerf: S1.5 has 53 cuts, S4 20, and they shrink alike.

On the outside face, which is what the code sizes bends by, that is
0.94 · (R + t) / R: 1.09 at R40, 1.11 at R30, 1.16 at R25, 1.24 at R20 —
against the fixed 1.05 the code assumes. So the code cuts bends too long, the
more so the tighter the corner: the loose first box.

    flat bend length ≈ inside arc / 0.94      (instead of outside arc / 1.05)

### 8 mm (two strips, on the 6 mm discs)

Same reading. First line at 1.0 (S2), 2.5 (S3); flat 78 (S2), 75 (S3).

| Disc | S2 | S3 | S2 ratio | S3 ratio | mean |
|---|---|---|---|---|---|
| R40 | 74 | 74 | 0.936 | 0.953 | 0.945 |
| R30 | 73 | 73 | 0.923 | 0.940 | 0.932 |
| R25 | 72 | 72 | 0.910 | 0.927 | 0.919 |

S2 L40 (first line 1.0, flat 78): R40 75, R30 75, R25 75, R20 74 → 0.949,
0.949, 0.949, 0.936: the long cuts keep closer to 0.95 and show no trend.

Agrees with 6 mm, perhaps dropping a little at tighter radii (about 2 mm of
reading from R40 to R25, close to the reading error). For now 0.935 for both;
outside stretch at 8 mm is then 1.13 (R40), 1.18 (R30), 1.21 (R25).

### In the app: a K-factor

A constant inside/cut ratio fits these readings best (±1.0 mm), but it cannot
be right outside them: on a thin board round a gentle bend it would cut the
strip longer than its outside arc. So the app cuts a bend as long as the arc of
the layer that keeps its length, k of the board out from the inside face (as
sheet metal's K-factor):

    cut length = angle · (inside radius + k · t)

Least squares over all 6 and 8 mm disc readings: k = 0.26 (6 mm alone 0.30,
8 mm alone 0.24), ±1.3–1.5 mm; the app's default is 0.27. The 3 mm strips tell
the two apart: at R20 a constant says inside/cut 0.94, k = 0.27 says 0.96.

To check: 3 and 4 mm, and beech. The simulation reproduces the "whatever the
radius" but only about half the shortening (2–3.5 %), and less on wide
spacings: see `../flex-fem/README.md`.
