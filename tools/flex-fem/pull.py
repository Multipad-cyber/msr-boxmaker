#!/usr/bin/env python3
"""
Pull a run's strip lengthwise instead of bending it: the same mesh (job.inp of
a relief.py or spiral.py run), the far end moved 0.1 mm along the strip and
held straight. Prints how hard it pulls, for the whole width, and what that is
over an 80 mm pattern (the test strips'), lines acting as springs in a row.

Usage: pull.py runs/<name> [--pattern 80]
"""
import argparse
import os
import re
import subprocess
from pathlib import Path

from strip import CCX

D = 0.1  # mm


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("run")
    ap.add_argument("--pattern", type=float, default=80)
    a = ap.parse_args()
    run = Path(a.run)
    deck = (run / "job.inp").read_text()
    qr = int(re.search(r"\*NSET, NSET=QRN\n(\d+)", deck).group(1))
    rr, ql, rl = qr - 1, qr - 2, qr - 3
    half = "NSET=SYM" in deck
    head, _ = deck.split("*BOUNDARY\n", 1)
    out = head + f"*NSET, NSET=RRN\n{rr}\n*BOUNDARY\n{rl},1,3\n{ql},1,3\n{qr},1,3\n{rr},2,3\n"
    if half:
        out += "SYM,2,2\n"
    out += f"*STEP\n*STATIC\n*BOUNDARY\n{rr},1,1,{D}\n*NODE PRINT, NSET=RRN\nRF\n*END STEP\n"
    pdir = run / "pull"
    pdir.mkdir(exist_ok=True)
    if not (pdir / "job.dat").exists() or (pdir / "job.inp").read_text() != out:
        (pdir / "job.inp").write_text(out)
        env = dict(os.environ, OMP_NUM_THREADS="6", CCX_NPROC_STIFFNESS="6", CCX_NPROC_EQUATION_SOLVER="6")
        subprocess.run([CCX, "-i", "job"], cwd=pdir, env=env, capture_output=True, text=True)
    fx = None
    lines = (pdir / "job.dat").read_text().splitlines()
    for i, l in enumerate(lines):
        if "forces (fx,fy,fz) for set RRN" in l:
            fx = abs(float(lines[i + 2].split()[1]))
    k = fx / D * (2 if half else 1)  # N/mm, the whole width
    node_block = deck.split("*NODE, NSET=NALL\n", 1)[1].split("*", 1)[0]
    xs = [float(l.split(",")[1]) for l in node_block.splitlines() if l.strip()]
    length = max(xs) + min(xs)  # the pattern: from x = 0 to the far end's solid wood, which starts at -min(x)
    print(f"{run.name}: {k:,.0f} N/mm over {length:.0f} mm modelled; over {a.pattern:g} mm of pattern "
          f"{k * length / a.pattern:,.0f} N/mm, so 10 N stretches it {10 / (k * length / a.pattern):.3f} mm")


if __name__ == "__main__":
    main()
