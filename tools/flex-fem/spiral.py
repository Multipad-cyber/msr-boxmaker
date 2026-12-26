#!/usr/bin/env python3
"""
Spiral bends: cut lines that run straight and, instead of stopping short of a
bridge, curl into a double spiral; the cut from the other side curls into the
same spiral between the turns of the first. The wood left between the two
arms is a long coiled strip: the bridge becomes a spring, and the ends of the
cuts sit at the spiral's middle.

Every line runs out through both edges of the strip; neighbouring lines have
their spirals half a step apart. All sizes are in line spacings S, after the
drawing it came from (spiralbend.png): spiral diameter 1.4, turns 0.164 apart,
arms ending 0.16 from the middle, a spiral every 3.2 along a line (fitted to
the strip's width).

Meshed and solved as relief.py does (quadratic wedges, small linear bend):

  peak     the highest principal stress, anywhere between the second line and
           the last but one, and where it is (in a spiral or in a strip)
  spiral   the highest within the spirals
  strips   the highest outside them
  moment   what holding the bend takes, N·mm, the whole strip's width

Usage: spiral.py --t 4 --s 4 [--at 20] [--keep]
"""
import argparse
import json
import math
from pathlib import Path

import gmsh
import numpy as np

from relief import extrude_and_mesh, solve

HERE = Path(__file__).resolve().parent


def arm(c, ro, ri, turn, hand, start, n=400):
    """One spiral arm from its outer start inwards: points (n, 2)."""
    phi = np.linspace(0, turn, n)
    r = ro - (ro - ri) * phi / turn
    th = start + hand * phi
    return np.c_[c[0] + r * np.cos(th), c[1] + r * np.sin(th)]


def round_corner(P, i, rf):
    """Replace the corner at P[i] by a curve from rf before it to rf after."""
    s = np.r_[0, np.cumsum(np.linalg.norm(np.diff(P, axis=0), axis=1))]
    a = np.array([np.interp(s[i] - rf, s, P[:, 0]), np.interp(s[i] - rf, s, P[:, 1])])
    b = np.array([np.interp(s[i] + rf, s, P[:, 0]), np.interp(s[i] + rf, s, P[:, 1])])
    t = np.linspace(0, 1, 24)[:, None]
    bez = (1 - t) ** 2 * a + 2 * (1 - t) * t * P[i] + t ** 2 * b
    keep_lo, keep_hi = s < s[i] - rf, s > s[i] + rf
    return np.vstack([P[keep_lo], bez, P[keep_hi]])


def thin(P, step):
    """Points at least `step` apart along the path, ends kept."""
    out = [P[0]]
    for p in P[1:-1]:
        if np.linalg.norm(p - out[-1]) >= step:
            out.append(p)
    out.append(P[-1])
    return np.array(out)


def kerf_face(P, k, round_start, round_end):
    """The kerf round a cut's centre line P: a face, round where a cut ends."""
    occ = gmsh.model.occ
    T = np.gradient(P, axis=0)
    T /= np.linalg.norm(T, axis=1)[:, None]
    Nrm = np.c_[-T[:, 1], T[:, 0]] * k / 2
    L, R = P + Nrm, P - Nrm
    pl = [occ.addPoint(x, y, 0) for x, y in L]
    pr = [occ.addPoint(x, y, 0) for x, y in R]
    curves = [occ.addSpline(pl)]
    if round_end:
        c = occ.addPoint(*P[-1], 0)
        tip = occ.addPoint(*(P[-1] + T[-1] * k / 2), 0)
        curves += [occ.addCircleArc(pl[-1], c, tip), occ.addCircleArc(tip, c, pr[-1])]
    else:
        curves.append(occ.addLine(pl[-1], pr[-1]))
    curves.append(occ.addSpline(pr[::-1]))
    if round_start:
        c = occ.addPoint(*P[0], 0)
        tip = occ.addPoint(*(P[0] - T[0] * k / 2), 0)
        curves += [occ.addCircleArc(pr[0], c, tip), occ.addCircleArc(tip, c, pl[0])]
    else:
        curves.append(occ.addLine(pr[0], pl[0]))
    return occ.addPlaneSurface([occ.addCurveLoop(curves)])


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--t", type=float, required=True, help="board, mm")
    ap.add_argument("--s", type=float, required=True, help="line spacing, mm")
    ap.add_argument("--h", type=float, default=50)
    ap.add_argument("--kerf", type=float, default=0.1)
    ap.add_argument("--lines", type=int, default=4)
    ap.add_argument("--handle", type=float, default=4.0)
    ap.add_argument("--dia", type=float, default=1.4, help="spiral diameter, in spacings")
    ap.add_argument("--pitch", type=float, default=0.164, help="turn to turn, in spacings")
    ap.add_argument("--inner", type=float, default=0.16, help="where the arms end, radius in spacings")
    ap.add_argument("--period", type=float, default=3.2, help="spiral to spiral along a line, in spacings")
    ap.add_argument("--hand", type=int, default=1, choices=[1, -1])
    ap.add_argument("--corner", type=float, default=0.25, help="radius where a cut turns into a spiral, mm")
    ap.add_argument("--fine", type=float, default=0.03, help="mesh size at the ends of the cuts")
    ap.add_argument("--coarse", type=float, default=0.5)
    ap.add_argument("--hz", type=float, default=1.0)
    ap.add_argument("--at", type=float, default=20, help="report stress at this inside radius")
    ap.add_argument("--name")
    ap.add_argument("--keep", action="store_true")
    a = ap.parse_args()

    S, k, H = a.s, a.kerf, a.h
    ro, ri = a.dia * S / 2, a.inner * S
    pitch = a.pitch * S  # between neighbouring turns, one of each arm
    turn = math.pi * (ro - ri) / pitch  # radians each arm winds
    n_sp = max(1, round(H / (a.period * S)))
    P_along = H / n_sp
    lig = pitch - k  # the wood between the arms
    span = a.lines * S
    name = a.name or f"spiral-t{a.t:g}s{a.s:g}"
    run = HERE / "runs" / name
    run.mkdir(parents=True, exist_ok=True)

    gmsh.initialize()
    gmsh.option.setNumber("General.Terminal", 0)
    gmsh.model.add("spiral")
    occ = gmsh.model.occ
    base = occ.addRectangle(-a.handle, 0, 0, span + 2 * a.handle, H)
    faces, centres, ends = [], [], []
    for li in range(a.lines):
        u = (li + 0.5) * S
        ys = [(j + 0.5) * P_along for j in range(n_sp)] if li % 2 == 0 else [j * P_along for j in range(1, n_sp)]
        centres += [(li, u, y) for y in ys]
        # each cut: from the edge or out of a spiral, straight, into the next spiral or out the far edge
        stops = [None] + ys + [None]
        for y_from, y_to in zip(stops[:-1], stops[1:]):
            parts, corners = [], []
            if y_from is None:
                parts.append(np.array([[u, -1.0]]))
            else:  # out of the spiral below: its upper arm, from the middle outwards
                parts.append(arm((u, y_from), ro, ri, turn, a.hand, math.pi / 2)[::-1])
            if y_to is None:
                parts.append(np.array([[u, H + 1.0]]))
            else:  # into the spiral above: its lower arm, inwards
                parts.append(arm((u, y_to), ro, ri, turn, a.hand, -math.pi / 2))
            a0, a1 = parts
            y0 = a0[-1, 1]
            y1 = a1[0, 1]
            straight = np.c_[np.full(60, u), np.linspace(y0, y1, 62)[1:-1]]
            P = np.vstack([a0, straight, a1])
            if y_from is not None:
                corners.append(len(a0) - 1)
            if y_to is not None:
                corners.append(len(a0) + len(straight))
            for i in sorted(corners, reverse=True):
                P = round_corner(P, i, a.corner)
            P = thin(P, min(0.05, lig / 4))
            faces.append((2, kerf_face(P, k, y_from is not None, y_to is not None)))
            if y_from is not None:
                ends.append((li, *P[0]))
            if y_to is not None:
                ends.append((li, *P[-1]))
    occ.cut([(2, base)], faces)
    end_pts = [occ.addPoint(x, y, 0) for _, x, y in ends]
    ctr_pts = [occ.addPoint(x, y, 0) for _, x, y in centres]
    occ.synchronize()

    f = gmsh.model.mesh.field
    d_end = f.add("Distance")
    f.setNumbers(d_end, "PointsList", end_pts)
    t_end = f.add("Threshold")
    f.setNumber(t_end, "InField", d_end)
    f.setNumber(t_end, "SizeMin", a.fine)
    f.setNumber(t_end, "SizeMax", a.coarse)
    f.setNumber(t_end, "DistMin", 0.1)
    f.setNumber(t_end, "DistMax", 1.0)
    d_ctr = f.add("Distance")
    f.setNumbers(d_ctr, "PointsList", ctr_pts)
    t_ctr = f.add("Threshold")  # four quadratic elements across the wood between the arms
    f.setNumber(t_ctr, "InField", d_ctr)
    f.setNumber(t_ctr, "SizeMin", min(lig / 4, a.coarse))
    f.setNumber(t_ctr, "SizeMax", a.coarse)
    f.setNumber(t_ctr, "DistMin", ro + 0.3)
    f.setNumber(t_ctr, "DistMax", ro + 1.5)
    both = f.add("Min")
    f.setNumbers(both, "FieldsList", [t_end, t_ctr])
    f.setAsBackgroundMesh(both)
    gmsh.option.setNumber("Mesh.MeshSizeExtendFromBoundary", 0)
    gmsh.option.setNumber("Mesh.MeshSizeFromPoints", 0)
    gmsh.option.setNumber("Mesh.MeshSizeFromCurvature", 12)
    gmsh.option.setNumber("Mesh.MeshSizeMin", a.fine)
    gmsh.option.setNumber("Mesh.MeshSizeMax", a.coarse)
    nz = max(3, math.ceil(a.t / a.hz))
    nodes, els = extrude_and_mesh(a.t, nz, run)

    lo_u, hi_u = 1 * S, (a.lines - 1) * S  # the middle lines, a half spacing either side
    sol = solve(run, nodes, els, a.t, H, a.handle, span, False, H, lo_u, hi_u, a.at, "spiral bend")
    if "error" in sol:
        print(json.dumps({"name": name, "error": sol["error"]}))
        return
    X0, p1, mid = sol["X0"], sol["p1"], sol["mid"]
    C = np.array([(x, y) for _, x, y in centres])
    d_c = np.min(np.hypot(X0[:, 0, None] - C[None, :, 0], X0[:, 1, None] - C[None, :, 1]), 1)
    in_sp = mid & (d_c < ro + 0.15)
    out_sp = mid & (d_c >= ro + 0.15)
    i_peak = int(np.argmax(np.where(mid, p1, -np.inf)))
    out = {
        "name": name, "t": a.t, "S": S, "dia": 2 * ro, "wood_between_arms": round(lig, 3),
        "turns_each_arm": round(turn / (2 * math.pi), 2), "spirals_a_line": n_sp, "at": a.at,
        "elements": len(els), "nodes": sol["nodes"], "seconds": sol["seconds"],
        "peak": float(p1[i_peak]), "peak_at": [round(float(v), 3) for v in X0[i_peak]],
        "peak_in": "spiral" if in_sp[i_peak] else "strip",
        "spiral": float(p1[in_sp].max()), "strips": float(p1[out_sp].max()), "moment": sol["moment"],
    }
    (run / "result.json").write_text(json.dumps(out, indent=1))
    if not a.keep:
        (run / "job.frd").unlink(missing_ok=True)
    print(json.dumps(out))


if __name__ == "__main__":
    main()
