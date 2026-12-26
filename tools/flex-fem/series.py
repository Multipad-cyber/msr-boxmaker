#!/usr/bin/env python3
"""
One strip, one setting varied, everything read at the same inside radius.

Usage: series.py --t 4 --s 2 --l 20 --vary conn=1,1.5,2,3,4,5 --at 8
"""
import argparse
import json
import subprocess
import sys
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
KEYS = ["body", "hot", "moment", "open", "inside"]


def at(rows, key, r):
    k = np.array([1 / x["r_in"] for x in rows])
    v = np.array([x[key] for x in rows])
    o = np.argsort(k)
    return float(np.interp(1 / r, np.r_[0, k[o]], np.r_[v[o][0] if key == "inside" else 0, v[o]]))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--t", type=float, required=True)
    ap.add_argument("--s", type=float, required=True)
    ap.add_argument("--l", type=float, default=20)
    ap.add_argument("--vary", required=True, help="name=v1,v2,… (any strip.py option)")
    ap.add_argument("--at", type=float, required=True, help="inside radius to compare at")
    ap.add_argument("--extra", default="", help="more strip.py options")
    a = ap.parse_args()
    key, vals = a.vary.split("=")
    out = []
    for v in vals.split(","):
        name = f"t{a.t:g}s{a.s:g}l{a.l:g}-{key}{v}"
        f = HERE / "runs" / name / "result.json"
        if not f.exists():
            cmd = [sys.executable, str(HERE / "strip.py"), "--t", str(a.t), "--s", str(a.s), "--l", str(a.l),
                   f"--{key}", v, "--r", str(0.8 * a.at), "--contact", "--name", name] + a.extra.split()
            subprocess.run(cmd, capture_output=True, text=True)
        if not f.exists():
            print(f"{key}={v}: failed")
            continue
        rows = json.loads(f.read_text())["rows"]
        out.append((v, {k: at(rows, k, a.at) for k in KEYS}))
    base = next((d for v, d in out if float(v) == 3), out[0][1])
    print(f"T{a.t:g} S{a.s:g} L{a.l:g} at R{a.at:g}, {key} varied (relative to {key}=3 where run)")
    print(f"  {key:>6}  {'stress':>14}  {'at cut ends':>14}  {'moment N·m':>14}  {'opens mm':>8}  inside")
    for v, d in out:
        print(f"  {v:>6}  {d['body']:6.0f} ({d['body'] / base['body']:4.0%})  {d['hot']:6.0f} ({d['hot'] / base['hot']:4.0%})"
              f"  {d['moment'] / 1000:6.2f} ({d['moment'] / base['moment']:4.0%})  {d['open']:8.2f}  {d['inside']:.3f}")


if __name__ == "__main__":
    main()
