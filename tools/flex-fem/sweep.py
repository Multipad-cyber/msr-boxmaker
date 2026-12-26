#!/usr/bin/env python3
"""
Bend every strip that was bent on the forms (results.md), then ask: is there
one stress the wood breaks at that sits, for every strip, between the stress
at the form it held and at the next smaller one (where it snapped, or felt
about to)? Prints, per stress measure, the window each strip leaves and the
radius each strip would then be predicted to hold.

Usage: sweep.py [--contact] [--only t4s2l20,…] [--rerun]
"""
import argparse
import json
import subprocess
import sys
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
FORMS = [5, 8, 12, 16, 20, 25, 30, 35, 40, 50, 60, 70]

# (board, spacing, piece setting, smallest form held, whether the next smaller failed)
# A strip that held R5 has no smaller form to fail on: only a lower bound.
TESTS = [
    (4, 1, 20, 5, False), (4, 1.5, 20, 5, False), (4, 2, 20, 5, False),
    (4, 3, 20, 12, True), (4, 4, 20, 20, True),
    (4, 2, 10, 12, True), (4, 2, 40, 5, False),
    (6, 1.5, 20, 8, True), (6, 2, 20, 12, True), (6, 3, 20, 25, True),
    (6, 4, 20, 30, True), (6, 6, 20, 70, True),
    (8, 2, 20, 16, True), (8, 3, 20, 25, True), (8, 2, 40, 8, True),
]
MEASURES = ["body", "body_vm", "hot", "moment"]


def failed_of(t, S, L):
    return next(f for tt, ss, ll, _, f in TESTS if (tt, ss, ll) == (t, S, L))


def smaller(r):
    i = FORMS.index(r)
    return FORMS[i - 1] if i > 0 else None


def name(t, S, L, contact):
    return f"t{t:g}s{S:g}l{L:g}{'-c' if contact else ''}"


def at(rows, key, r):
    """The measure at inside radius r, interpolated on curvature."""
    k = np.array([1 / x["r_in"] for x in rows])
    v = np.array([x[key] for x in rows])
    o = np.argsort(k)
    if 1 / r > k[o][-1] * 1.0001:
        return None  # not bent that far
    return float(np.interp(1 / r, np.r_[0, k[o]], np.r_[0, v[o]]))


def radius_at(rows, key, s):
    """The inside radius where the measure reaches s."""
    k = np.r_[0, [1 / x["r_in"] for x in rows]]
    v = np.r_[0, [x[key] for x in rows]]
    o = np.argsort(k)
    if s > v[o][-1]:
        return None
    return float(1 / np.interp(s, v[o], k[o]))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--contact", action="store_true")
    ap.add_argument("--only")
    ap.add_argument("--rerun", action="store_true")
    a = ap.parse_args()
    only = set(a.only.split(",")) if a.only else None

    results = {}
    for t, S, L, held, failed in TESTS:
        n = name(t, S, L, a.contact)
        if only and n not in only:
            continue
        f = HERE / "runs" / n / "result.json"
        if a.rerun or not f.exists():
            low = smaller(held) if failed else held
            target = 0.8 * (low or held) if low else 3.5
            cmd = [sys.executable, str(HERE / "strip.py"), "--t", str(t), "--s", str(S), "--l", str(L),
                   "--r", f"{target:.2f}", "--name", n] + (["--contact"] if a.contact else [])
            out = subprocess.run(cmd, capture_output=True, text=True)
            print(out.stdout.splitlines()[0] if out.stdout else out.stderr[-400:], flush=True)
        if f.exists():
            results[(t, S, L)] = json.loads(f.read_text())

    for key in MEASURES:
        lo, hi, wins = 0.0, float("inf"), []
        for t, S, L, held, failed in TESTS:
            r = results.get((t, S, L))
            if not r or r["rows"][0].get(key) is None:
                continue
            a_ = at(r["rows"], key, held)
            b_ = at(r["rows"], key, smaller(held)) if failed else None
            wins.append((t, S, L, held, a_, b_))
            if a_ is not None:
                lo = max(lo, a_)
            if b_ is not None:
                hi = min(hi, b_)
        print(f"\n== {key}: the wood must break above {lo:.0f} and below {hi:.0f} MPa"
              + ("  — one value fits every strip" if lo <= hi else "  — no one value fits"))
        # the value that leaves every strip least wrong, in log terms
        cands = np.exp(np.linspace(np.log(20), np.log(2000), 4000))
        def miss(s):
            m = 0.0
            for *_, a_, b_ in wins:
                if a_ is not None and s < a_:
                    m = max(m, np.log(a_ / s))
                if b_ is not None and s > b_:
                    m = max(m, np.log(s / b_))
            return m
        best = min(cands, key=miss)
        print(f"   best single value {best:.0f} MPa (worst strip off by {np.exp(miss(best)) - 1:.0%} in stress)")
        print("   strip          held   window (MPa)      predicted R at best")
        for t, S, L, held, a_, b_ in wins:
            pr = radius_at(results[(t, S, L)]["rows"], key, best)
            f_ = lambda v: "   n/b" if v is None else f"{v:6.0f}"  # n/b: not bent that far
            w = f"{f_(a_)} – {f_(b_)}" if failed_of(t, S, L) else f"{f_(a_)} –    …  "
            ok = (a_ is None or best >= a_) and (b_ is None or best <= b_)
            print(f"   T{t:g} S{S:<3g} L{L:<3g}  R{held:<4g} {w}   "
                  + (f"R{pr:5.1f}" if pr else "  < bent") + ("" if ok else "   ✗"))


if __name__ == "__main__":
    main()
