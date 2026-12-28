"""Independent acceptance oracle: Python standard library only, no application code.
Run from any directory. All inputs come from the delivered package.
"""
import csv
import hashlib
import math
from collections import defaultdict
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
D = ROOT / 'data'
H = ['date', 'device', 'variant', 'shoppers', 'buyers']

def read_rows(path):
    with path.open(encoding='utf-8-sig', newline='') as f:
        reader = csv.DictReader(f)
        assert reader.fieldnames == H, (path, reader.fieldnames)
        rows = list(reader)
    assert rows
    seen = set()
    for row in rows:
        assert set(row) == set(H) and None not in row.values(), row
        assert date.fromisoformat(row['date']).isoformat() == row['date']
        assert row['device'] and row['variant'] in ('A','B')
        assert row['shoppers'].isdigit() and row['buyers'].isdigit()
        n, k = map(int, (row['shoppers'], row['buyers']))
        assert 0 <= k <= n
        key = tuple(row[c] for c in H[:3])
        assert key not in seen, key
        seen.add(key)
    return rows

def oracle(rows, device=None, start=None, end=None):
    tally = defaultdict(lambda: [0,0])
    daily = defaultdict(lambda: [0,0])
    selected = 0
    for row in rows:
        d, dev, arm = (row[k] for k in H[:3])
        if (device and dev != device) or (start and d < start) or (end and d > end):
            continue
        selected += 1
        n, k = int(row['shoppers']), int(row['buyers'])
        tally[arm][0] += k; tally[arm][1] += n
        daily[(d,arm)][0] += k; daily[(d,arm)][1] += n
    a, b = tally['A'], tally['B']
    p = a[0]/a[1] if a[1] else None
    q = b[0]/b[1] if b[1] else None
    delta = 100*(q-p) if p is not None and q is not None else None
    relative = 100*(q-p)/p if p and q is not None else None
    ci = None
    if delta is not None and min(a[0],a[1]-a[0],b[0],b[1]-b[0]) >= 5:
        # Independently apply count-based variance, algebraically equivalent to description.
        var = a[0]*(a[1]-a[0])/a[1]**3 + b[0]*(b[1]-b[0])/b[1]**3
        margin = 196*math.sqrt(var)
        ci = (delta-margin,delta+margin)
    return tuple(a+b),p,q,delta,relative,ci,selected,dict(daily)

def near(got, expected, tol=0.0051):
    if expected is None: assert got is None, (got,expected)
    else: assert got is not None and abs(got-expected) <= tol, (got,expected)

def check(label, rows, expected, **filters):
    counts, pa, pb, delta, rel, ci, selected, daily = oracle(rows, **filters)
    ec, ed, er, eci, es = expected
    assert counts == ec, (label,counts,ec)
    assert selected == es
    near(delta, ed); near(rel, er)
    if eci is None: assert ci is None
    else:
        assert ci is not None
        near(ci[0],eci[0]); near(ci[1],eci[1]); assert ci[0] <= delta <= ci[1]
    # Aggregate counts must equal the sum of the daily trend counts.
    assert counts == tuple(sum(c[i] for (d, arm),c in daily.items() if arm == a) for a in ('A','B') for i in (0,1))
    fmt = lambda x: 'N/A' if x is None else f'{x:.6f}'
    print(label, 'counts', counts, 'rates',fmt(pa),fmt(pb),'pp',fmt(delta),'relative%',fmt(rel), 'CI',ci, 'rows',selected)
    return daily

basefile = D / 'experiment.csv'
base = read_rows(basefile)
assert hashlib.sha256(basefile.read_bytes()).hexdigest() == 'af9c227438223b73b2de703ec16e06267a2ee78bfa6e77172a0d4a675aff32aa'
assert basefile.read_bytes() == (ROOT/'reference'/'fixture.csv').read_bytes()
assert len(base) == 16
check('N1 all',base,((220,2000,260,2000),2,18.18,(-.01,4.01),16))
daily = check('N2 mobile days 2-3',base,((57,600,74,600),2.83,29.82,(-.69,6.36),4),device='mobile',start='2026-12-02',end='2026-12-03')
assert daily == {('2026-12-02','A'):[27,300],('2026-12-02','B'):[36,300],('2026-12-03','A'):[30,300],('2026-12-03','B'):[38,300]}
check('mobile all',base,((108,1200,144,1200),3,33.33,(.55,5.45),8),device='mobile')
check('desktop all',base,((112,800,116,800),.5,3.57,(-2.93,3.93),8),device='desktop')
check('all days 2-3',base,((116,1000,132,1000),1.6,13.79,(-1.29,4.49),8),start='2026-12-02',end='2026-12-03')
rep=read_rows(D/'test-cases'/'valid-replacement.csv')
check('N3 replacement',rep,((30,200,40,200),5,33.33,(-2.43,12.43),4))
check('F4 replacement mobile day 5',rep,((20,100,25,100),5,25,(-6.55,16.55),2),device='mobile',start='2026-12-05',end='2026-12-05')
check('F6 empty',rep,((0,0,0,0),None,None,None,0),device='desktop',start='2026-12-05',end='2026-12-05')
for label, fn, expected in [
 ('N4 zero denominator','zero-denominator.csv',((0,0,12,100),None,None,None,2)),
 ('N4 missing arm','missing-variant.csv',((10,100,0,0),None,None,None,1)),
 ('N5 sparse','sparse.csv',((1,20,2,20),5,100,None,2)),
 ('N5 zero base','baseline-zero-rate.csv',((0,100,10,100),10,None,None,2)),
]: check(label,read_rows(D/'test-cases'/fn),expected)
for fn in ('invalid-buyers.csv','invalid-date.csv','invalid-duplicate.csv'):
    try: read_rows(D/'test-cases'/fn)
    except (AssertionError,ValueError): print('independent invalid fixture rejected:', fn)
    else: raise AssertionError(fn)
print('PASS: 12 independent numeric cases and 3 deliberately invalid CSV fixtures; all use original package CSV; no app code used.')
