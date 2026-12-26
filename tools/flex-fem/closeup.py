#!/usr/bin/env python3
"""
The outside face round one end of a cut, for several relief runs side by
side (relief.py … --keep), the same colour scale for all, smooth over the
real mesh.

Usage: closeup.py runs/relief-a runs/relief-b … [--x 7 --y 2.85 --w 3]
"""
import argparse
import json
from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
import matplotlib.tri as mtri
import numpy as np
from matplotlib.colors import Normalize

from strip import principal, read_frd
from view import CMAP, INK, INK2, read_inp


def face(run, which="outside"):
    nodes, _ = read_inp(run / "job.inp")
    els = []
    mode = None
    for line in open(run / "job.inp"):
        if line.startswith("*"):
            mode = "e" if line.upper().startswith("*ELEMENT") else None
            continue
        if mode == "e":
            v = [int(x) for x in line.replace(",", " ").split()]
            if len(v) == 11:
                cur = v
            elif len(v) == 5:
                els.append(cur[1:] + v)
    N = max(nodes)
    tm, U, S = read_frd(run / "job.frd", N)[-1]
    res = json.loads((run / "result.json").read_text())
    X0 = np.zeros((N, 3))
    for n, c in nodes.items():
        X0[n - 1] = c
    t = X0[:, 2].max()
    # the wedges' top triangles, corners 4-6, on the outside face
    tris = np.array([e[3:6] for e in els]) - 1
    z = t if which == "outside" else 0.0
    if which == "inside":
        tris = np.array([e[0:3] for e in els]) - 1
    top = np.all(np.abs(X0[tris, 2] - z) < 1e-6, axis=1)
    p1 = np.clip(principal(S)[:, 2], 0, None)
    # the same scaling to R(at) that relief.py used
    p1 *= res["peak"] / p1[np.argmin(np.linalg.norm(X0 - np.array(res["peak_at"]), axis=1))]
    return X0, tris[top], p1, res


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("runs", nargs="+")
    ap.add_argument("--x", type=float, default=7.0)
    ap.add_argument("--y", type=float, default=2.85)
    ap.add_argument("--w", type=float, default=3.0)
    ap.add_argument("--out", default="runs/closeup.png")
    ap.add_argument("--whole", action="store_true", help="the whole strip, mirrored to its full width")
    ap.add_argument("--face", choices=["outside", "inside"], default="outside")
    ap.add_argument("--vmax", type=float, help="top of the colour scale, MPa (default: the highest peak)")
    a = ap.parse_args()
    data = [face(Path(r), a.face) for r in a.runs]
    if a.whole:
        mirrored = []
        for X0, tris, p1, res in data:
            W = X0[:, 1].max()
            if W > 49:  # the whole width was modelled already
                mirrored.append((X0, tris, p1, res))
                continue
            Xm = X0.copy()
            Xm[:, 1] = 2 * W - Xm[:, 1]
            mirrored.append((np.vstack([X0, Xm]), np.vstack([tris, tris + len(X0)]), np.r_[p1, p1], res))
        data = mirrored
    vmax = a.vmax or max(d[3]["peak"] for d in data)
    norm = Normalize(0, vmax)
    n = len(data)
    fig, axs = plt.subplots(1, n, figsize=((3.2 if a.whole else 4.2) * n + (2.6 if n == 1 else 1.2), 7.4 if a.whole else 5.2),
                            facecolor="white")
    axs = np.atleast_1d(axs)
    for ax, (X0, tris, p1, res) in zip(axs, data):
        tri = mtri.Triangulation(X0[:, 0], X0[:, 1], tris)
        ax.tripcolor(tri, p1, shading="gouraud", cmap=CMAP, norm=norm)
        if a.whole:
            ax.set_xlim(X0[:, 0].min(), X0[:, 0].max())
            ax.set_ylim(X0[:, 1].min(), X0[:, 1].max())
        else:
            ax.set_xlim(a.x - a.w / 2, a.x + a.w / 2)
            ax.set_ylim(a.y - a.w / 2 + 0.4, a.y + a.w / 2 + 0.4)
        ax.set_aspect("equal")
        ax.set_facecolor("white")
        for s in ("top", "right"):
            ax.spines[s].set_visible(False)
        for s in ("left", "bottom"):
            ax.spines[s].set_color(INK2)
        ax.tick_params(colors=INK2, labelsize=8)
        if "dia" in res:
            lab = f"spirals Ø{res['dia']:g}, S{res['S']:g}"
        elif res["shape"] == "plain":
            lab = f"straight, S{res['S']:g}" if a.whole else "plain laser end"
        else:
            lab = f"{res['shape']} {res['size']:g} mm"
        ax.set_title(f"{lab}\npeak {res['peak']:.0f} MPa", color=INK, fontsize=11, loc="left")
    cax = fig.add_axes([0.93, 0.15, 0.012, 0.7])
    cb = fig.colorbar(plt.cm.ScalarMappable(norm=norm, cmap=CMAP), cax=cax)
    cb.outline.set_visible(False)
    cb.ax.tick_params(colors=INK2, labelsize=8)
    cb.set_label("highest principal stress, MPa", color=INK2, fontsize=9)
    r = data[0][3]
    what = f"T{r['t']:g}" if a.whole else f"T{r['t']:g} S{r['S']:g}" + (f" L{r['L']:g}" if "L" in r else "")
    fig.text(0.01, 0.01, f"{what}, {a.face} face, bent to R{r['at']:g}. "
             + ("White: the cuts. " if a.whole or "dia" in r else "White: the kerf. Bridge to the strip's edge below. ")
             + "Simulated, uniform wood, linear.",
             color=INK2, fontsize=9)
    fig.subplots_adjust(left=0.05, right=0.91, top=0.86, bottom=0.12, wspace=0.25)
    fig.savefig(a.out, dpi=130)
    print(a.out)


if __name__ == "__main__":
    main()
