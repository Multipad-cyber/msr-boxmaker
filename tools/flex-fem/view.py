#!/usr/bin/env python3
"""
Pictures of one run (strip.py … --keep): the strip bent, in 3D, and laid
flat, coloured by the highest principal stress, light to dark blue.

Usage: view.py runs/<name> [--r 20] [--break 150] [--out picture.png]
  --r      show the increment nearest this inside radius (default: the last)
  --break  the stress the wood breaks at: colour as a share of it
"""
import argparse
import json
import re
from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np
from matplotlib.collections import PolyCollection
from matplotlib.colors import LinearSegmentedColormap, Normalize
from mpl_toolkits.mplot3d.art3d import Poly3DCollection

from strip import principal, read_frd

# one hue, light to dark: the reference sequential blue, steps 100 to 700
BLUES = ["#cce3fd", "#b6d5f8", "#9dc8f7", "#84b9f3", "#6aabf1", "#519ced", "#338ced",
         "#257de0", "#2370cd", "#1b64be", "#1757ac", "#0f4a96", "#0e3d7e"]
CMAP = LinearSegmentedColormap.from_list("blues", BLUES)
INK, INK2 = "#191919", "#666666"
FACES = [(0, 1, 2, 3), (4, 7, 6, 5), (0, 4, 5, 1), (1, 5, 6, 2), (2, 6, 7, 3), (3, 7, 4, 0)]


def read_inp(path):
    nodes, els, mode = {}, [], None
    for line in open(path):
        if line.startswith("*"):
            up = line.upper().split(",")[0].strip()
            mode = "n" if up == "*NODE" else \
                   "e" if line.upper().startswith("*ELEMENT") else None
            continue
        v = line.strip().split(",")
        if mode == "n":
            nodes[int(v[0])] = [float(x) for x in v[1:4]]
        elif mode == "e" and len(v) == 9:  # 8-node bricks; other elements are read where needed
            els.append([int(x) for x in v[1:9]])
    return nodes, np.array(els)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("run")
    ap.add_argument("--r", type=float)
    ap.add_argument("--break", dest="brk", type=float)
    ap.add_argument("--out")
    ap.add_argument("--elev", type=float, default=12)
    ap.add_argument("--azim", type=float, default=-95)
    a = ap.parse_args()
    run = Path(a.run)
    res = json.loads((run / "result.json").read_text())
    nodes, els = read_inp(run / "job.inp")
    n_max = max(nodes)
    X0 = np.zeros((n_max, 3))
    for n, c in nodes.items():
        X0[n - 1] = c
    steps = read_frd(run / "job.frd", n_max)
    rows = res["rows"]
    i = len(steps) - 1 if a.r is None else int(np.argmin([abs(r["r_in"] - a.r) for r in rows]))
    tm, U, S = steps[i]
    row = rows[i]
    p1 = np.clip(principal(S)[:, 2], 0, None)
    scale = a.brk or float(np.percentile(p1[els.ravel() - 1], 99.5))
    norm = Normalize(0, 1 if a.brk else scale)
    val = p1 / scale if a.brk else p1

    X = X0 + U
    H = float(X0[:, 1].max()) * (2 if res.get("half") else 1)

    # boundary faces: those only one brick has
    count = {}
    for e in els:
        for f in FACES:
            key = tuple(sorted(e[list(f)]))
            count[key] = count.get(key, 0) + 1
    polys, cols = [], []
    for e in els:
        for f in FACES:
            ids = e[list(f)]
            if count[tuple(sorted(ids))] == 1:
                polys.append(ids - 1)
                cols.append(val[ids - 1].mean())
    polys, cols = np.array(polys), np.array(cols)
    mirror = [False, True] if res.get("half") else [False]

    fig = plt.figure(figsize=(13, 6.4), facecolor="white")
    ax = fig.add_axes([-0.02, 0.0, 0.66, 0.9], projection="3d")
    for m in mirror:
        P = X[polys].copy()
        if m:
            P[..., 1] = H - P[..., 1]
        pc = Poly3DCollection(P, facecolors=CMAP(norm(cols)), edgecolors="none", linewidths=0)
        ax.add_collection3d(pc)
    lo, hi = X[els.ravel() - 1].min(0), X[els.ravel() - 1].max(0)
    hi[1] = max(hi[1], H)
    ax.set_xlim(lo[0], hi[0]); ax.set_ylim(lo[1], hi[1]); ax.set_zlim(lo[2], hi[2])
    ax.set_box_aspect(hi - lo, zoom=1.35)
    ax.set_proj_type("ortho")
    ax.view_init(elev=a.elev, azim=a.azim)
    ax.set_axis_off()

    # laid flat: the highest stress through the board, brick by brick
    ax2 = fig.add_axes([0.66, 0.1, 0.22, 0.74])
    e_val = val[els - 1].mean(1)
    col = {}
    for e, v in zip(els, e_val):
        x0, y0 = X0[e[0] - 1][:2]
        x1, y1 = X0[e[6] - 1][:2]
        k = (round(x0, 5), round(y0, 5))
        if k not in col or v > col[k][2]:
            col[k] = ((x0, y0), (x1, y1), v)
    rects, rv = [], []
    for (x0, y0), (x1, y1), v in col.values():
        for m in mirror:
            ya, yb = (H - y1, H - y0) if m else (y0, y1)
            rects.append([(x0, ya), (x1, ya), (x1, yb), (x0, yb)])
            rv.append(v)
    ax2.add_collection(PolyCollection(rects, facecolors=CMAP(norm(rv)), edgecolors="none"))
    ax2.set_xlim(X0[:, 0].min(), X0[:, 0].max()); ax2.set_ylim(0, H)
    ax2.set_aspect("equal")
    for s in ("top", "right"):
        ax2.spines[s].set_visible(False)
    for s in ("left", "bottom"):
        ax2.spines[s].set_color(INK2)
    ax2.tick_params(colors=INK2, labelsize=9)
    ax2.set_xlabel("along the strip, mm", color=INK2, fontsize=9)
    ax2.set_ylabel("across, mm", color=INK2, fontsize=9)
    ax2.set_title("laid flat, the most through the board", color=INK2, fontsize=9, loc="left")

    cax = fig.add_axes([0.92, 0.1, 0.012, 0.74])
    cb = fig.colorbar(plt.cm.ScalarMappable(norm=norm, cmap=CMAP), cax=cax)
    cb.outline.set_visible(False)
    cb.ax.tick_params(colors=INK2, labelsize=9)
    cb.set_label("share of breaking stress" if a.brk else "highest principal stress, MPa", color=INK2, fontsize=9)

    t, Sp, L = res["t"], res["S"], res["L"]
    fig.text(0.03, 0.96, f"T{t:g} S{Sp:g} L{L:g}, bent to R{row['r_in']:.1f}", color=INK, fontsize=14, weight="bold")
    fig.text(0.03, 0.925, ("with the kerf walls touching" if res.get("contact") else "kerf walls free to pass")
             + f"; inside face {row['inside']:.3f} of its flat length. Simulated, uniform wood.",
             color=INK2, fontsize=10)
    out = Path(a.out) if a.out else run / f"view-R{row['r_in']:.0f}.png"
    fig.savefig(out, dpi=130)
    print(out)


if __name__ == "__main__":
    main()
