#!/usr/bin/env python3
"""
What a shape at the end of each cut does to the stress there.

The strip is drawn as the laser cuts it, kerf and round ends included, and
meshed by Gmsh: fine round the ends of the cuts, coarser elsewhere, quadratic
wedges through the board. At each end of a cut inside the board (not where a
cut runs out through the edge) one of

  plain     the laser's own round end, half the kerf across
  hole D    a round hole of diameter D, inside the cut's length, so the bridge
            beyond it stays as long as it was
  tee W     a cross-cut W long, the same kerf, at the cut's end

The bend is small and linear (no contact): enough to compare shapes, which is
all this is for. Every variant is turned by the same angle, so all see the
same bend, and the stress is scaled to an inside radius of --at.

  peak    the highest principal stress within 1.5 mm of an end of a cut
  body    the highest further away: the strips twisting
  moment  what holding the bend takes, N·mm, the whole strip's width

Usage: relief.py --t 4 --s 2 --l 20 --shape hole --size 0.6 [--at 10]
"""
import argparse
import json
import math
import os
import subprocess
import time
from pathlib import Path

import gmsh
import numpy as np

from strip import CCX, E, NU, mirrored, pattern, principal, read_frd, read_moment, write_set

HERE = Path(__file__).resolve().parent


def build(a, cuts, half, run):
    """Mesh the strip; return node coords by id, C3D15 elements, inner cut ends."""
    W = a.h / 2 if half else a.h
    span = cuts[-1][0] + cuts[0][0]
    k = a.kerf
    gmsh.initialize()
    gmsh.option.setNumber("General.Terminal", 0)
    gmsh.model.add("strip")
    occ = gmsh.model.occ
    base = occ.addRectangle(-a.handle, 0, 0, span + 2 * a.handle, W)

    tools, ends = [], []

    def slot(x0, y0, x1, y1):
        """A laser path from (x0, y0) to (x1, y1), kerf wide, round at both ends."""
        L = math.hypot(x1 - x0, y1 - y0)
        r = occ.addRectangle(0, -k / 2, 0, L, k)
        occ.rotate([(2, r)], 0, 0, 0, 0, 0, 1, math.atan2(y1 - y0, x1 - x0))
        occ.translate([(2, r)], x0, y0, 0)
        return [(2, r), (2, occ.addDisk(x0, y0, 0, k / 2, k / 2)), (2, occ.addDisk(x1, y1, 0, k / 2, k / 2))]

    for li, (u, pieces) in enumerate(cuts):
        for y0, y1 in pieces:
            if half and y0 >= W - 1e-6:
                continue  # wholly in the mirrored half
            lo_in, hi_in = y0 > 1e-6, y1 < a.h - 1e-6 and not (half and y1 > W - 1e-6)
            ya = y0 if lo_in else -1.0
            yb = y1 if hi_in else W + 1.0
            tools += slot(u, ya, u, yb)
            for yend, inner, side in ((y0, lo_in, -1), (y1, hi_in, 1)):
                if not inner:
                    continue
                ends.append((li, u, yend))
                if a.shape == "hole":
                    # tangent to where the plain kerf ended: the bridge keeps its length
                    c = yend + side * (k / 2 - a.size / 2)
                    tools.append((2, occ.addDisk(u, c, 0, a.size / 2, a.size / 2)))
                elif a.shape == "tee":
                    tools += slot(u - a.size / 2, yend, u + a.size / 2, yend)
    occ.cut([(2, base)], tools)
    pts = [occ.addPoint(u, y, 0) for _, u, y in ends]
    occ.synchronize()

    f_d = gmsh.model.mesh.field.add("Distance")
    gmsh.model.mesh.field.setNumbers(f_d, "PointsList", pts)
    f_t = gmsh.model.mesh.field.add("Threshold")
    gmsh.model.mesh.field.setNumber(f_t, "InField", f_d)
    gmsh.model.mesh.field.setNumber(f_t, "SizeMin", a.fine)
    gmsh.model.mesh.field.setNumber(f_t, "SizeMax", a.coarse)
    gmsh.model.mesh.field.setNumber(f_t, "DistMin", max(0.15, a.size / 2 + 0.1))
    gmsh.model.mesh.field.setNumber(f_t, "DistMax", 2.0)
    gmsh.model.mesh.field.setAsBackgroundMesh(f_t)
    gmsh.option.setNumber("Mesh.MeshSizeExtendFromBoundary", 0)
    gmsh.option.setNumber("Mesh.MeshSizeFromPoints", 0)
    gmsh.option.setNumber("Mesh.MeshSizeFromCurvature", 20)
    gmsh.option.setNumber("Mesh.MeshSizeMin", a.fine)
    gmsh.option.setNumber("Mesh.MeshSizeMax", a.coarse)

    nz = max(4, math.ceil(a.t / a.hz))
    nodes, els = extrude_and_mesh(a.t, nz, run)
    return nodes, els, ends, span, W, nz


def extrude_and_mesh(t, nz, run):
    """Extrude the meshed-to-be face through the board in nz layers of
    quadratic wedges, mesh, and read nodes and C3D15 elements back."""
    occ = gmsh.model.occ
    surfs = gmsh.model.getEntities(2)
    vols = occ.extrude(surfs, 0, 0, t, numElements=[nz], recombine=True)
    occ.synchronize()
    gmsh.model.addPhysicalGroup(3, [v[1] for v in vols if v[0] == 3], name="WOOD")
    gmsh.option.setNumber("Mesh.ElementOrder", 2)
    gmsh.option.setNumber("Mesh.SecondOrderIncomplete", 1)
    gmsh.option.setNumber("Mesh.SaveAll", 0)
    gmsh.model.mesh.generate(3)
    gmsh.write(str(run / "mesh.inp"))
    gmsh.finalize()

    nodes, els, mode = {}, [], None
    for line in open(run / "mesh.inp"):
        if line.startswith("*"):
            up = line.upper()
            mode = "n" if up.startswith("*NODE") else "e" if up.startswith("*ELEMENT") and "C3D15" in up else None
            continue
        v = [x for x in line.strip().split(",") if x.strip()]
        if mode == "n" and v:
            nodes[int(v[0])] = [float(x) for x in v[1:4]]
        elif mode == "e" and v:
            els.append([int(x) for x in v[1:]])
    return nodes, els


def solve(run, nodes, els, t, h, handle, span, half, W, lo_u, hi_u, at, title="bend"):
    """Turn the strip's ends by a small angle (linear), as strip.py does.
    Returns X0, the highest principal stress p1 and the moment, both scaled to
    an inside radius of `at`, and which nodes are used and in the middle
    (lo_u < x < hi_u); or {"error": …}."""
    ids = np.array(sorted(nodes))
    N = int(ids.max())
    X0 = np.zeros((N, 3))
    for n, c in nodes.items():
        X0[n - 1] = c
    x_lo, x_hi = -handle, span + handle
    left = [n for n in ids if abs(nodes[n][0] - x_lo) < 1e-6]
    right = [n for n in ids if abs(nodes[n][0] - x_hi) < 1e-6]
    sym = [n for n in ids if half and abs(nodes[n][1] - W) < 1e-6 and x_lo + 1e-6 < nodes[n][0] < x_hi - 1e-6]
    RL, QL, RR, QR = N + 1, N + 2, N + 3, N + 4
    theta = 0.02  # small: a linear look

    with open(run / "job.inp", "w") as f:
        f.write(f"*HEADING\n{title}\n*NODE, NSET=NALL\n")
        for n in ids:
            f.write(f"{n},{nodes[n][0]:.7f},{nodes[n][1]:.7f},{nodes[n][2]:.7f}\n")
        for r, x in ((RL, x_lo), (QL, x_lo), (RR, x_hi), (QR, x_hi)):
            f.write(f"{r},{x:.6f},{h / 2:.6f},{t / 2:.6f}\n")
        f.write("*ELEMENT, TYPE=C3D15, ELSET=EALL\n")
        for e, n in enumerate(els, 1):
            f.write(f"{e}," + ",".join(map(str, n[:10])) + ",\n" + ",".join(map(str, n[10:])) + "\n")
        write_set(f, "NSET", "QRN", [QR])
        write_set(f, "NSET", "LEFT", left)
        write_set(f, "NSET", "RIGHT", right)
        if half:
            write_set(f, "NSET", "SYM", sym)
        f.write(f"*MATERIAL, NAME=WOOD\n*ELASTIC\n{E},{NU}\n*SOLID SECTION, ELSET=EALL, MATERIAL=WOOD\n")
        f.write(f"*RIGID BODY, NSET=LEFT, REF NODE={RL}, ROT NODE={QL}\n")
        f.write(f"*RIGID BODY, NSET=RIGHT, REF NODE={RR}, ROT NODE={QR}\n")
        f.write(f"*BOUNDARY\n{RL},1,3\n{QL},1,3\n{QR},1,1\n{QR},3,3\n{RR},2,2\n")
        if half:
            f.write("SYM,2,2\n")
        f.write(f"*STEP\n*STATIC\n*BOUNDARY\n{QR},2,2,{theta}\n")
        f.write("*NODE PRINT, NSET=QRN\nRF\n*NODE FILE\nU\n*EL FILE\nS\n*END STEP\n")

    env = dict(os.environ, OMP_NUM_THREADS="6", CCX_NPROC_STIFFNESS="6", CCX_NPROC_EQUATION_SOLVER="6")
    t0 = time.time()
    res = subprocess.run([CCX, "-i", "job"], cwd=run, env=env, capture_output=True, text=True)
    (run / "ccx.log").write_text(res.stdout + res.stderr)
    if "Job finished" not in res.stdout:
        return {"error": "\n".join((res.stdout + res.stderr).splitlines()[-12:])}
    tm, U, S = read_frd(run / "job.frd", N)[-1]
    moment = abs(read_moment(run / "job.dat")[tm]) * (2 if half else 1)

    # the bend it got: a circle through the inside face of the middle
    used = np.zeros(N, bool)
    used[np.array(els).ravel() - 1] = True
    mid = used & (X0[:, 0] > lo_u) & (X0[:, 0] < hi_u)
    face = mid & (np.abs(X0[:, 2]) < 1e-6)
    P = (X0 + U)[face][:, [0, 2]]
    A = np.c_[2 * P[:, 0], 2 * P[:, 1], np.ones(len(P))]
    cx, cz, c = np.linalg.lstsq(A, (P ** 2).sum(1), rcond=None)[0]
    r_in = math.sqrt(c + cx * cx + cz * cz)
    scale = r_in / at  # linear: stress goes with the curvature
    return {"X0": X0, "p1": principal(S)[:, 2] * scale, "moment": moment * scale, "used": used, "mid": mid,
            "nodes": len(ids), "seconds": round(time.time() - t0, 1)}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--t", type=float, required=True)
    ap.add_argument("--s", type=float, required=True)
    ap.add_argument("--l", type=float, default=20)
    ap.add_argument("--conn", type=float, default=3)
    ap.add_argument("--h", type=float, default=50)
    ap.add_argument("--kerf", type=float, default=0.1)
    ap.add_argument("--lines", type=int, default=6)
    ap.add_argument("--handle", type=float, default=3.0)
    ap.add_argument("--shape", choices=["plain", "hole", "tee"], default="plain")
    ap.add_argument("--size", type=float, default=0.0, help="hole diameter / tee length, mm")
    ap.add_argument("--fine", type=float, default=0.02, help="mesh size at the cut ends")
    ap.add_argument("--coarse", type=float, default=0.4)
    ap.add_argument("--hz", type=float, default=1.0)
    ap.add_argument("--at", type=float, default=10, help="report stress at this inside radius")
    ap.add_argument("--name")
    ap.add_argument("--keep", action="store_true", help="keep the .frd, for closeup.py")
    a = ap.parse_args()

    name = a.name or f"relief-t{a.t:g}s{a.s:g}l{a.l:g}-{a.shape}{a.size:g}"
    run = HERE / "runs" / name
    run.mkdir(parents=True, exist_ok=True)
    cuts = pattern(a.s, a.conn, a.l, a.h, a.lines, 0.1)
    half = mirrored(cuts, a.h)
    nodes, els, ends, span, W, nz = build(a, cuts, half, run)

    lo_u, hi_u = cuts[1][0] - a.s / 2, cuts[-2][0] + a.s / 2
    sol = solve(run, nodes, els, a.t, a.h, a.handle, span, half, W, lo_u, hi_u, a.at, "cut-end relief")
    if "error" in sol:
        print(json.dumps({"name": name, "error": sol["error"]}))
        return
    X0, p1, used, mid = sol["X0"], sol["p1"], sol["used"], sol["mid"]
    mid_ends = np.array([(u, y) for li, u, y in ends if 1 <= li <= len(cuts) - 2])
    all_ends = np.array([(u, y) for _, u, y in ends])
    d_mid = np.min(np.hypot(X0[:, 0, None] - mid_ends[None, :, 0], X0[:, 1, None] - mid_ends[None, :, 1]), 1)
    d_all = np.min(np.hypot(X0[:, 0, None] - all_ends[None, :, 0], X0[:, 1, None] - all_ends[None, :, 1]), 1)
    peak_mask = used & (d_mid < 1.5)
    body_mask = mid & (d_all > 1.5)
    i_peak = np.argmax(np.where(peak_mask, p1, -np.inf))
    out = {
        "name": name, "t": a.t, "S": a.s, "L": a.l, "shape": a.shape, "size": a.size, "at": a.at,
        "elements": len(els), "nodes": sol["nodes"], "seconds": sol["seconds"],
        "peak": float(p1[i_peak]), "peak_at": [round(float(v), 3) for v in X0[i_peak]],
        "body": float(p1[body_mask].max()), "moment": sol["moment"],
    }
    (run / "result.json").write_text(json.dumps(out, indent=1))
    if not a.keep:
        (run / "job.frd").unlink(missing_ok=True)
    print(json.dumps(out))


if __name__ == "__main__":
    main()
