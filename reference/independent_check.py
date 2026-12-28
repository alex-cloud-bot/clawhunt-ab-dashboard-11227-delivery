"""Independent calculation: Python standard library only, no dashboard code imported."""
from pathlib import Path
import csv
import math

ROOT = Path(__file__).resolve().parent
FIXTURE = ROOT / "fixture.csv"
CASES = ROOT.parent / "data" / "test-cases"


def count(path, *, device=None, start=None, end=None):
    with path.open(encoding="utf-8-sig", newline="") as f:
        selected = [
            r for r in csv.DictReader(f)
            if (device is None or r["device"] == device)
            and (start is None or start <= r["date"])
            and (end is None or r["date"] <= end)
        ]
    return tuple(
        (
            sum(int(r["buyers"]) for r in selected if r["variant"] == arm),
            sum(int(r["shoppers"]) for r in selected if r["variant"] == arm),
        )
        for arm in ("A", "B")
    )


def compute(arms):
    (a, na), (b, nb) = arms
    pa = a / na if na else None
    pb = b / nb if nb else None
    if pa is None or pb is None:
        return pa, pb, None, None, None, None
    difference = (pb - pa) * 100
    relative = (pb - pa) / pa * 100 if pa else None
    if min(a, na - a, b, nb - b) < 5:
        return pa, pb, difference, relative, None, None
    standard_error = math.sqrt(pa * (1 - pa) / na + pb * (1 - pb) / nb)
    radius = 1.96 * standard_error * 100
    return pa, pb, difference, relative, difference - radius, difference + radius


def check(case, source, expected_counts, expected_metrics, **filters):
    actual_counts = count(source, **filters)
    assert actual_counts == expected_counts, (case, actual_counts, expected_counts)
    pa, pb, diff, relative, lo, hi = compute(actual_counts)
    display = tuple(
        f"{value:+.2f}" if value is not None else None
        for value in (diff, relative, lo, hi)
    )
    assert display == expected_metrics, (case, display, expected_metrics)
    print(f"PASS {case}: A {actual_counts[0]} B {actual_counts[1]}, "
          f"rates {pa!r}/{pb!r}; pp/lift%/CI {display}")


if __name__ == "__main__":
    assert FIXTURE.read_bytes() == (ROOT.parent / "data" / "experiment.csv").read_bytes()
    check("N1 all", FIXTURE, ((220, 2000), (260, 2000)),
          ("+2.00", "+18.18", "-0.01", "+4.01"))
    check("N2 mobile 12/2–3", FIXTURE, ((57, 600), (74, 600)),
          ("+2.83", "+29.82", "-0.69", "+6.36"),
          device="mobile", start="2026-12-02", end="2026-12-03")
    check("N3 replacement", CASES / "valid-replacement.csv", ((30, 200), (40, 200)),
          ("+5.00", "+33.33", "-2.43", "+12.43"))
    check("F6 empty selection", CASES / "valid-replacement.csv", ((0, 0), (0, 0)),
          (None, None, None, None), device="desktop", start="2026-12-05", end="2026-12-05")
    check("N4 zero denominator", CASES / "zero-denominator.csv", ((0, 0), (12, 100)),
          (None, None, None, None))
    check("N4 missing variant", CASES / "missing-variant.csv", ((10, 100), (0, 0)),
          (None, None, None, None))
    check("N5 sparse", CASES / "sparse.csv", ((1, 20), (2, 20)),
          ("+5.00", "+100.00", None, None))
    check("N5 zero control rate", CASES / "baseline-zero-rate.csv", ((0, 100), (10, 100)),
          ("+10.00", None, None, None))
