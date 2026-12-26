#!/usr/bin/env python3
"""
One stretch of bend pattern, bent in CalculiX.

Uniform wood, no grain: E and Poisson only. The cut lines come from the app's
own flexLines (pattern.mjs), the kerf is cut out of a mesh of bricks, and the
two ends are turned against each other, free to move otherwise: a pure moment,
as the strip lies loose on its form. At every increment it reads back

  r_in    the inside radius: a circle through the inside edges of the strips
          between the cuts, which is what rests on a form
  inside  how long the inside face comes out, over its flat length, between
          the second and the last-but-one line (the disc rig's reading)
  hot     the highest principal stress anywhere in the middle lines, ends of
          the cuts included (where it is sharpest, and mesh-bound)
  body    the same, but a little away from the ends of the cuts: the strips
          themselves twisting
  gap     the narrowest kerf on the inside face (negative: the strips run
          into each other, which they may only without --contact)
  open    the widest kerf on the outside face: how far the cuts open up
  moment  what it takes to hold the bend, N·mm, the whole strip's width

Where the pattern is the same mirrored about the middle of the strip (an even
number of pieces a line), only half its width is modelled.

Usage: strip.py --t 4 --s 2 --l 20 [--r 5] [--contact] [--name t4s2l20]
"""
import argparse
import json
import math
import os
import subprocess
import time
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
CCX = os.environ.get("CCX", "/Applications/FreeCAD.app/Contents/Resources/bin/ccx")
E, NU = 8000.0, 0.3  # MPa. Imposed bend: stress scales with E, so only ratios matter.


# ---------------------------------------------------------------- pattern ---

def pattern(S, conn, piece, H, lines, overhang):
    """[(u, [(y0, y1), …]), …] for every line, pieces clipped to the strip."""
    out = subprocess.run(
        ["node", str(HERE / "pattern.mjs"), *map(str, [S, conn, piece, H, lines, overhang])],
        capture_output=True, text=True, check=True,
    )
    d = json.loads(out.stdout)
    cuts = {}
    for a, b in d["cuts"]:
        u = round(a[0], 6)
        y0, y1 = sorted((a[1], b[1]))
        cuts.setdefault(u, []).append((max(y0, 0.0), min(y1, H)))
    return [(u, sorted(cuts[u])) for u in sorted(cuts)]


# ------------------------------------------------------------------- mesh ---

def grade(a, b, h0, hmax):
    """Points from a to b, h0 apart at both ends, up to hmax in the middle."""
    L = b - a
    n = max(1, math.ceil(L / hmax))
    for _ in range(4):
        beta = min(1.0, max(0.15, h0 * n / L))
        n = max(1, math.ceil((2 - beta) * L / hmax))
    beta = min(1.0, max(0.15, h0 * n / L))
    s = np.linspace(0, 1, n + 1)
    return a + L * (s - (1 - beta) * np.sin(2 * np.pi * s) / (2 * np.pi))


def uniq(points, tol=1e-6):
    pts = np.sort(np.asarray(points, float))
    keep = [pts[0]]
    for p in pts[1:]:
        if p - keep[-1] > tol:
            keep.append(p)
    return np.array(keep)


def mirrored(cuts, H):
    """Whether every line is the same flipped end for end across the strip."""
    for _, ps in cuts:
        flip = sorted((round(H - b, 6), round(H - a, 6)) for a, b in ps)
        if flip != sorted((round(a, 6), round(b, 6)) for a, b in ps):
            return False
    return True


class Mesh:
    def __init__(self, t, S, kerf, H, cuts, handle, hx, hy0, hy, nz, half):
        span = cuts[-1][0] + cuts[0][0]  # the lines sit half a spacing in from each end
        W = H / 2 if half else H  # the width modelled; with half, y = W is the plane of symmetry
        cuts = [(u, [(a, min(b, W)) for a, b in ps if a < W - 1e-9]) for u, ps in cuts]
        self.t, self.S, self.kerf, self.H, self.W, self.half = t, S, kerf, H, W, half
        self.cuts, self.span = cuts, span

        # x: handle, then strip / kerf / strip …, then handle. A kerf is one brick wide.
        xb = [-handle, 0.0]
        for u, _ in cuts:
            xb += [u - kerf / 2, u + kerf / 2]
        xb += [span, span + handle]
        xs, self.kerf_col = [xb[0]], {}
        for i in range(len(xb) - 1):
            a, b = xb[i], xb[i + 1]
            if i >= 2 and i % 2 == 0 and (i - 2) // 2 < len(cuts):  # the kerf of line (i - 2) / 2
                self.kerf_col[len(xs) - 1] = (i - 2) // 2
                xs.append(b)
                continue
            h = max(hx, 1.0) if i in (0, len(xb) - 2) else hx  # the handles stay straight: coarse
            n = max(1, math.ceil((b - a) / h - 1e-9))
            xs += list(np.linspace(a, b, n + 1)[1:])
        self.xs = np.array(xs)

        # y: graded towards every end of a cut
        yb = uniq([0.0, W] + [y for _, ps in cuts for p in ps for y in p if 0 < y < W])
        ys = [0.0]
        for a, b in zip(yb[:-1], yb[1:]):
            ys += list(grade(a, b, hy0, hy)[1:])
        self.ys = np.array(ys)
        self.yends = yb
        self.zs = np.linspace(0, t, nz + 1)

        nx, ny, nzz = len(self.xs), len(self.ys), len(self.zs)
        self.shape = (nx, ny, nzz)
        X, Y, Z = np.meshgrid(self.xs, self.ys, self.zs, indexing="ij")
        self.coords = np.stack([X.ravel(), Y.ravel(), Z.ravel()], 1)  # node id = index + 1

        els, self.eid, self.cut_rows = [], {}, {}
        yc = (self.ys[:-1] + self.ys[1:]) / 2
        for i in range(nx - 1):
            cut_here = None
            if i in self.kerf_col:
                pieces = cuts[self.kerf_col[i]][1]
                cut_here = np.array([any(y0 < c < y1 for y0, y1 in pieces) for c in yc])
                self.cut_rows[self.kerf_col[i]] = np.nonzero(cut_here)[0]
            for j in range(ny - 1):
                if cut_here is not None and cut_here[j]:
                    continue
                for k in range(nzz - 1):
                    n = [self.nid(i, j, k), self.nid(i + 1, j, k), self.nid(i + 1, j + 1, k), self.nid(i, j + 1, k)]
                    n += [self.nid(a, b, k + 1) for a, b in ((i, j), (i + 1, j), (i + 1, j + 1), (i, j + 1))]
                    els.append(n)
                    self.eid[(i, j, k)] = len(els)
        self.els = np.array(els)
        self.col_of = {l: i for i, l in self.kerf_col.items()}

    def nid(self, i, j, k):
        nx, ny, nzz = self.shape
        return 1 + (i * ny + j) * nzz + k

    def node_ijk(self):
        nx, ny, nzz = self.shape
        idx = np.arange(nx * ny * nzz)
        return idx // (ny * nzz), (idx // nzz) % ny, idx % nzz


# ------------------------------------------------------------------- deck ---

def write_set(f, card, name, ids):
    f.write(f"*{card}, {card}={name}\n")
    for a in range(0, len(ids), 16):
        f.write(",".join(map(str, ids[a:a + 16])) + "\n")


def write_deck(m, path, theta, mode, pull, contact, slope, dt):
    nx, ny, nzz = m.shape
    used = np.zeros(len(m.coords) + 1, bool)
    used[m.els.ravel()] = True
    I, J, K = m.node_ijk()
    ids = np.arange(1, len(m.coords) + 1)
    left = ids[(I == 0) & used[1:]]
    right = ids[(I == nx - 1) & used[1:]]
    N = len(m.coords)
    RL, QL, RR, QR = N + 1, N + 2, N + 3, N + 4

    with open(path, "w") as f:
        f.write("*HEADING\nbend pattern strip\n*NODE, NSET=NALL\n")
        for n in ids[used[1:]]:
            x, y, z = m.coords[n - 1]
            f.write(f"{n},{x:.6f},{y:.6f},{z:.6f}\n")
        mid = (m.H / 2, m.t / 2)
        f.write(f"{RL},{m.xs[0]:.6f},{mid[0]:.6f},{mid[1]:.6f}\n{QL},{m.xs[0]:.6f},{mid[0]:.6f},{mid[1]:.6f}\n")
        f.write(f"{RR},{m.xs[-1]:.6f},{mid[0]:.6f},{mid[1]:.6f}\n{QR},{m.xs[-1]:.6f},{mid[0]:.6f},{mid[1]:.6f}\n")
        f.write("*ELEMENT, TYPE=C3D8I, ELSET=EALL\n")
        for e, n in enumerate(m.els, 1):
            f.write(f"{e}," + ",".join(map(str, n)) + "\n")
        write_set(f, "NSET", "QRN", [QR])
        write_set(f, "NSET", "LEFT", left)
        write_set(f, "NSET", "RIGHT", right)
        if m.half:
            # The plane of symmetry stays put across the strip; the rigid ends
            # are held there through their reference nodes instead.
            sym = ids[(J == ny - 1) & used[1:] & (I > 0) & (I < nx - 1)]
            write_set(f, "NSET", "SYM", sym)
        if contact:
            # Each kerf's two walls, where it is cut: the strips may press on
            # each other but not pass through.
            for l, rows in m.cut_rows.items():
                i = m.col_of[l]
                f.write(f"*SURFACE, NAME=W{l}A, TYPE=ELEMENT\n")
                f.writelines(f"{m.eid[(i - 1, j, k)]}, S4\n" for j in rows for k in range(nzz - 1))
                f.write(f"*SURFACE, NAME=W{l}B, TYPE=ELEMENT\n")
                f.writelines(f"{m.eid[(i + 1, j, k)]}, S6\n" for j in rows for k in range(nzz - 1))
        f.write(f"*MATERIAL, NAME=WOOD\n*ELASTIC\n{E},{NU}\n")
        f.write("*SOLID SECTION, ELSET=EALL, MATERIAL=WOOD\n")
        f.write(f"*RIGID BODY, NSET=LEFT, REF NODE={RL}, ROT NODE={QL}\n")
        f.write(f"*RIGID BODY, NSET=RIGHT, REF NODE={RR}, ROT NODE={QR}\n")
        if contact:
            for l in m.cut_rows:
                f.write(f"*CONTACT PAIR, INTERACTION=KERF, TYPE=SURFACE TO SURFACE\nW{l}A, W{l}B\n")
            f.write(f"*SURFACE INTERACTION, NAME=KERF\n*SURFACE BEHAVIOR, PRESSURE-OVERCLOSURE=LINEAR\n{slope:g}\n")
        f.write(f"*BOUNDARY\n{RL},1,3\n{QL},1,3\n")
        if m.half:
            f.write("SYM,2,2\n")
        if mode == "bend":
            # The far end turns about y and is otherwise free to go where it goes,
            # but neither twists nor swings sideways: the form holds it flat.
            f.write(f"{QR},1,1\n{QR},3,3\n{RR},2,2\n")
        else:
            f.write(f"{QR},1,3\n{RR},2,3\n")
        f.write(f"*STEP, NLGEOM, INC=400\n*STATIC\n{dt:g}, 1.0, 1e-6, {dt:g}\n*BOUNDARY\n")
        if mode == "bend":
            f.write(f"{QR},2,2,{theta:.8f}\n")
        else:
            f.write(f"{RR},1,1,{pull:.6f}\n")
        # the moment it takes, about y (and in pull mode, the force), at the far end
        f.write("*NODE PRINT, NSET=QRN\nRF\n*NODE FILE\nU\n*EL FILE\nS\n*END STEP\n")


# ---------------------------------------------------------------- results ---

def read_frd(path, n_nodes):
    """[(time, U (N,3), S (N,6)), …] by increment, indexed by node id - 1."""
    steps, cur, block, ncomp, arr = [], None, None, 0, None
    with open(path) as f:
        for line in f:
            if line.startswith("  100C"):
                tm = float(line.split()[2])
                if cur is None or cur[0] != tm:
                    cur = [tm, None, None]
                    steps.append(cur)
                continue
            if line.startswith(" -4"):
                name = line.split()[1]
                block = name if name in ("DISP", "STRESS") else None
                ncomp = 3 if name == "DISP" else 6
                arr = np.zeros((n_nodes, ncomp)) if block else None
                continue
            if block and line.startswith(" -1"):
                n = int(line[3:13])
                if n <= n_nodes:
                    arr[n - 1] = [float(line[13 + 12 * c:25 + 12 * c]) for c in range(ncomp)]
                continue
            if block and line.startswith(" -3"):
                if block == "DISP":
                    cur[1] = arr
                else:
                    cur[2] = arr
                block = None
    return [tuple(s) for s in steps if s[1] is not None and s[2] is not None]


def read_moment(path):
    """{time: moment about y, N·mm} at the far end's rotation node, from the .dat."""
    out, tm = {}, None
    for line in open(path):
        if "forces (fx,fy,fz) for set QRN" in line:
            tm = float(line.split()[-1])
            continue
        v = line.split()
        if tm is not None and len(v) == 4:
            out[tm] = float(v[2])
            tm = None
    return out


def principal(S):
    T = np.zeros((len(S), 3, 3))
    T[:, 0, 0], T[:, 1, 1], T[:, 2, 2] = S[:, 0], S[:, 1], S[:, 2]
    T[:, 0, 1] = T[:, 1, 0] = S[:, 3]
    T[:, 1, 2] = T[:, 2, 1] = S[:, 4]
    T[:, 2, 0] = T[:, 0, 2] = S[:, 5]
    return np.linalg.eigvalsh(T)  # ascending


def circle(P):
    """Least-squares circle through points (x, z): centre, radius."""
    A = np.c_[2 * P[:, 0], 2 * P[:, 1], np.ones(len(P))]
    b = (P ** 2).sum(1)
    cx, cz, c = np.linalg.lstsq(A, b, rcond=None)[0]
    return np.array([cx, cz]), math.sqrt(c + cx * cx + cz * cz)


def regions(m):
    """Nodes between the second and the last-but-one line; and of those, the
    ones more than 1 mm from the end of any cut."""
    used = np.zeros(len(m.coords) + 1, bool)
    used[m.els.ravel()] = True
    used = used[1:]
    X0 = m.coords
    lo_u = m.cuts[1][0] - m.kerf / 2
    hi_u = m.cuts[-2][0] + m.kerf / 2
    middle = used & (X0[:, 0] >= lo_u - 1e-9) & (X0[:, 0] <= hi_u + 1e-9)
    ends = m.yends[1:-1]
    dy = np.min(np.abs(X0[:, 1][:, None] - ends[None, :]), 1) if len(ends) else np.full(len(X0), 99.0)
    return middle, middle & (dy > 1.0)


def analyse(m, steps, theta):
    n_lines = len(m.cuts)
    X0 = m.coords
    middle, body = regions(m)

    # inside-face nodes on the walls of every kerf, where it is cut
    walls = []  # (line index, left wall node ids, right wall node ids)
    for l, (u, pieces) in enumerate(m.cuts):
        i = m.col_of[l]
        cutrow = np.array([any(y0 + 1e-9 < y < y1 - 1e-9 for y0, y1 in pieces) for y in m.ys])
        js = np.nonzero(cutrow)[0]
        top = m.shape[2] - 1
        walls.append((l, np.array([m.nid(i, j, 0) for j in js]), np.array([m.nid(i + 1, j, 0) for j in js]),
                      np.array([m.nid(i, j, top) for j in js]), np.array([m.nid(i + 1, j, top) for j in js])))

    rows = []
    for tm, U, S in steps:
        X = X0 + U
        p = principal(S)
        p1 = p[:, 2]
        vm = np.sqrt(0.5 * ((p[:, 0] - p[:, 1]) ** 2 + (p[:, 1] - p[:, 2]) ** 2 + (p[:, 2] - p[:, 0]) ** 2))
        pts, ang_pts = [], []
        gap = 9.0
        for l, a, b, _, _ in walls:
            if not (1 <= l <= n_lines - 2) or len(a) == 0:
                continue
            Pa, Pb = X[a - 1][:, [0, 2]], X[b - 1][:, [0, 2]]
            pts += [Pa, Pb]
            ang_pts.append((l, (Pa + Pb) / 2))
        P = np.vstack(pts)
        c, r = circle(P)
        # the strip bends towards -z: the centre must lie on the inside
        angles = {l: np.mean(np.arctan2(Q[:, 1] - c[1], Q[:, 0] - c[0])) for l, Q in ang_pts}
        ls = sorted(angles)
        flat = m.cuts[ls[-1]][0] - m.cuts[ls[0]][0]
        arc = abs(angles[ls[-1]] - angles[ls[0]]) * r
        # kerf width on the inside face, along the circle (the way the lines run)
        d = np.sign(angles[ls[-1]] - angles[ls[0]])
        opening = 0.0
        for l, a, b, ta_, tb_ in walls:
            if not (1 <= l <= n_lines - 2) or len(a) == 0:
                continue
            opening = max(opening, float(np.max(np.linalg.norm(X[tb_ - 1] - X[ta_ - 1], axis=1))))
            Pa, Pb = X[a - 1][:, [0, 2]], X[b - 1][:, [0, 2]]
            ta = np.arctan2(Pa[:, 1] - c[1], Pa[:, 0] - c[0])
            tb = np.arctan2(Pb[:, 1] - c[1], Pb[:, 0] - c[0])
            ra = np.hypot(Pa[:, 0] - c[0], Pa[:, 1] - c[1])
            gap = min(gap, float(np.min((tb - ta) * d * ra)))
        rows.append({
            "time": tm, "theta": tm * theta, "r_in": r, "inside": arc / flat if flat else None,
            "hot": float(p1[middle].max()), "body": float(p1[body].max()) if body.any() else None,
            "hot_vm": float(vm[middle].max()), "body_vm": float(vm[body].max()) if body.any() else None,
            "gap": gap, "open": opening,
        })
    return rows


# -------------------------------------------------------------------- run ---

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--t", type=float, required=True, help="board, mm")
    ap.add_argument("--s", type=float, required=True, help="line spacing, mm")
    ap.add_argument("--l", type=float, default=20, help="cut-piece setting, mm")
    ap.add_argument("--conn", type=float, default=3)
    ap.add_argument("--h", type=float, default=50, help="strip height, mm")
    ap.add_argument("--kerf", type=float, default=0.1)
    ap.add_argument("--lines", type=int, help="default: 6, more on close spacings")
    ap.add_argument("--r", type=float, default=5, help="bend down to about this inside radius")
    ap.add_argument("--hx", type=float, default=0.7)
    ap.add_argument("--hy", type=float, default=1.5)
    ap.add_argument("--hy0", type=float, default=0.3)
    ap.add_argument("--hz", type=float, default=1.0)
    ap.add_argument("--dt", type=float, default=0.1, help="largest increment, of the whole bend")
    ap.add_argument("--contact", action="store_true", help="kerf walls may touch but not pass")
    ap.add_argument("--slope", type=float, default=1e5, help="contact penalty, MPa/mm")
    ap.add_argument("--full", action="store_true", help="model the whole width even if mirrored")
    ap.add_argument("--mode", choices=["bend", "pull"], default="bend")
    ap.add_argument("--pull", type=float, default=2.0, help="pull mode: stretch, mm")
    ap.add_argument("--name")
    ap.add_argument("--keep", action="store_true", help="keep the .frd")
    a = ap.parse_args()

    name = a.name or f"t{a.t:g}s{a.s:g}l{a.l:g}-{a.mode}"
    run = HERE / "runs" / name
    run.mkdir(parents=True, exist_ok=True)

    lines = a.lines or max(6, 2 * math.ceil(6 / a.s))
    cuts = pattern(a.s, a.conn, a.l, a.h, lines, 0.1)
    hx = min(a.hx, (a.s - a.kerf) / 3)
    nz = max(3, math.ceil(a.t / a.hz))
    half = not a.full and mirrored(cuts, a.h)
    m = Mesh(a.t, a.s, a.kerf, a.h, cuts, handle=3.0, hx=hx, hy0=a.hy0, hy=a.hy, nz=nz, half=half)
    theta = 1.3 * m.span / (a.r + a.t / 2)  # the handles take a little of the turn: overshoot
    write_deck(m, run / "job.inp", theta, a.mode, a.pull, a.contact, a.slope, a.dt)

    env = dict(os.environ, OMP_NUM_THREADS="6", CCX_NPROC_STIFFNESS="6", CCX_NPROC_EQUATION_SOLVER="6")
    t0 = time.time()
    res = subprocess.run([CCX, "-i", "job"], cwd=run, env=env, capture_output=True, text=True)
    (run / "ccx.log").write_text(res.stdout + res.stderr)
    took = time.time() - t0
    if "Job finished" not in res.stdout:
        tail = "\n".join((res.stdout + res.stderr).splitlines()[-15:])
        print(json.dumps({"name": name, "error": tail, "seconds": took}))
        return
    steps = read_frd(run / "job.frd", len(m.coords))
    if a.mode == "bend":
        rows = analyse(m, steps, theta)
        mom = read_moment(run / "job.dat")
        for r in rows:  # the whole strip's width, N·mm
            r["moment"] = abs(mom.get(r["time"], float("nan"))) * (2 if half else 1)
    else:
        middle, body = regions(m)
        rows = [{"time": tm, "stretch": tm * a.pull, "hot": float(principal(S)[middle, 2].max()),
                 "body": float(principal(S)[body, 2].max())} for tm, U, S in steps]
    out = {"name": name, "t": a.t, "S": a.s, "L": a.l, "lines": len(cuts), "span": m.span,
           "half": half, "contact": a.contact,
           "elements": len(m.els), "nodes": int(len(np.unique(m.els))), "seconds": round(took, 1), "rows": rows}
    (run / "result.json").write_text(json.dumps(out, indent=1))
    if not a.keep:
        (run / "job.frd").unlink(missing_ok=True)
    print(json.dumps({k: v for k, v in out.items() if k != "rows"}))
    for r in rows[:: max(1, len(rows) // 8)] + rows[-1:]:
        print("  " + "  ".join(f"{k}={v:.4g}" if isinstance(v, float) else f"{k}={v}" for k, v in r.items()))


if __name__ == "__main__":
    main()
