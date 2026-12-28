'use strict';
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { test } = require('node:test');
const { parseCSV, validDate, describeDataset, selectRows, summarize, groupRows, rateGeometry, ciGeometry,
  trendGeometry, MAX_FILE_BYTES, MAX_SOURCE_ROWS, PAGE_SIZE } = require('./app.js');

const read = name => fs.readFileSync(path.join(__dirname, name), 'utf8');
const fixture = read('fixture.csv');
const html = read('index.html');
const css = read('styles.css');
const code = read('app.js');
const caseCSV = name => read('../data/test-cases/' + name + '.csv');
const embedded = html.match(/<script id="fixture" type="text\/csv">([\s\S]*?)<\/script>/)[1];
const exact = (actual, expected, eps = 1e-9) => assert(Math.abs(actual - expected) < eps, actual + ' != ' + expected);

/* Minimal DOM double; evaluates the same app.js used by the shipped HTML and calls
   its actual registered change/click/File.text() handlers. It is NOT a browser,
   so does not prove real rendering, accessibility, native file picker or viewport. */
function harness() {
  const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map(([, id]) => id);
  assert.equal(new Set(ids).size, ids.length, 'HTML IDs must be unique');
  const nodes = Object.fromEntries(ids.map(id => [id, {
    id, textContent: '', value: '', attrs: {}, style: {}, innerHTML: '', className: '',
    hidden: false, disabled: false, handlers: {}, files: [], validity: { badInput: false },
    addEventListener(type, handler) { this.handlers[type] = handler; },
    setAttribute(name, value) { this.attrs[name] = value; }
  }]));
  const doc = { getElementById(id) {
    assert(nodes[id], 'Unknown DOM ID: ' + id);
    return nodes[id];
  }};
  nodes.fixture.textContent = embedded;
  vm.runInNewContext(code, { document: doc });
  return {
    nodes,
    text(id) { return nodes[id].textContent; },
    change(id, value) { nodes[id].value = value; return nodes[id].handlers.change(); },
    click(id) { return nodes[id].handlers.click(); },
    upload(name, text, extras = {}) {
      nodes.csv.files = [{ name, size: Buffer.byteLength(text), text: async () => text, ...extras }];
      return nodes.csv.handlers.change();
    },
    snap() {
      const ids = ['source', 'scope', 'total', 'a-rate', 'b-rate', 'a-count', 'b-count', 'effect', 'lift',
        'table-an', 'table-ak', 'table-ar', 'table-bn', 'table-bk', 'table-br', 'interval', 'verdict',
        'record-count', 'group-count', 'trend-first', 'trend-last', 'trend-note'];
      return {
        values: ids.map(id => [id, nodes[id].textContent]),
        filters: ['device', 'from', 'to'].map(id => nodes[id].value),
        chart: ['a-bar', 'b-bar', 'ci-zero', 'ci-band', 'ci-point'].map(id => ({ ...nodes[id].style })),
        paths: ['trend-a', 'trend-b'].map(id => nodes[id].attrs.d),
        detail: nodes['strata-rows'].innerHTML,
        unavailable: nodes['ci-graphic'].hidden
      };
    }
  };
}

function noInvalidDisplay(h) {
  for (const node of Object.values(h.nodes)) {
    if (node.id === 'fixture') continue;
    const contents = JSON.stringify([node.textContent, node.innerHTML, node.style, node.attrs]);
    assert(!/NaN|Infinity|undefined%/.test(contents), node.id + ' displayed invalid value');
  }
}

function fmtModel(m) { return [m.effect, m.relative, m.lo, m.hi].map(n => n === null ? null : n.toFixed(2)); }
function assertN1(h) {
  assert.equal(h.text('table-an'), '2,000'); assert.equal(h.text('table-ak'), '220');
  assert.equal(h.text('table-bn'), '2,000'); assert.equal(h.text('table-bk'), '260');
  assert.equal(h.text('a-rate'), '11.00%'); assert.equal(h.text('b-rate'), '13.00%');
  assert.equal(h.text('effect'), '+2.00 pp'); assert.equal(h.text('lift'), '+18.18%');
  assert.equal(h.text('interval'), '约 95% CI：−0.01 至 +4.01 pp');
  assert.equal(h.text('verdict'), '尚未确立差异');
  assert.equal(h.text('total'), '4,000'); assert.match(h.text('record-count'), /16 条/);
}

test('P1/N1: shipped files, embedded fixture match, no online dependencies, default exact inputs', () => {
  assert.equal(embedded.trim(), fixture.trim());
  assert.equal(fixture, read('../data/experiment.csv'));
  assert.match(html, /<html lang="zh-CN">/);
  assert.match(html, /结账页 A\/B 实验/);
  assert(!/(?:src|href)\s*=\s*["'](?:https?:|\/\/)/i.test(html));
  assert(!/@import|url\(\s*["']?(?:https?:|\/\/)/i.test(css));
  assert(!/\b(?:fetch\s*\(|XMLHttpRequest|WebSocket|EventSource|navigator\.sendBeacon|localStorage|indexedDB)\b/.test(code));
  const data = parseCSV(fixture);
  assert.equal(data.length, 16);
  assert.deepEqual(describeDataset(data), {
    from: '2026-12-01', to: '2026-12-04', devices: ['desktop', 'mobile']
  });
  const m = summarize(data);
  assert.deepEqual(m.arms, [{ n: 2000, k: 220, p: .11 }, { n: 2000, k: 260, p: .13 }]);
  assert.deepEqual(fmtModel(m), ['2.00', '18.18', '-0.01', '4.01']);
  assert.equal(m.kind, 'neutral');
  const h = harness();
  assertN1(h);
  assert.match(h.text('meaning'), /包含 0/);
  assert.equal(h.nodes['ci-graphic'].hidden, false);
  assert.equal(h.nodes['ci-zero'].style.left, '50%');
  const l = parseFloat(h.nodes['ci-band'].style.left), w = parseFloat(h.nodes['ci-band'].style.width);
  assert(l < 50 && l + w > 50, 'CI should straddle its zero reference');
  exact(parseFloat(h.nodes['a-bar'].style.width), 11 / 15 * 100);
  exact(parseFloat(h.nodes['b-bar'].style.width), 13 / 15 * 100);
  assert.equal((h.nodes['strata-rows'].innerHTML.match(/<tr>/g) || []).length, 8);
  assert.equal(h.nodes['trend-frame'].hidden, false);
  assert.equal(h.text('trend-first'), '2026-12-01'); assert.equal(h.text('trend-last'), '2026-12-04');
  noInvalidDisplay(h);
});

test('F2/N2: both date boundaries included; filter drives every chart, register and input total', () => {
  const h = harness(), before = h.snap();
  h.change('device', 'mobile');
  assert.equal(h.text('effect'), '+3.00 pp');
  h.change('from', '2026-12-02');
  h.change('to', '2026-12-03');
  assert.equal(h.text('table-an'), '600'); assert.equal(h.text('table-ak'), '57');
  assert.equal(h.text('table-bn'), '600'); assert.equal(h.text('table-bk'), '74');
  assert.equal(h.text('a-rate'), '9.50%'); assert.equal(h.text('b-rate'), '12.33%');
  assert.equal(h.text('effect'), '+2.83 pp'); assert.equal(h.text('lift'), '+29.82%');
  assert.equal(h.text('interval'), '约 95% CI：−0.69 至 +6.36 pp');
  assert.equal(h.text('verdict'), '尚未确立差异');
  assert.equal(h.text('total'), '1,200'); assert.match(h.text('record-count'), /4 条/);
  assert.equal(h.text('trend-first'), '2026-12-02'); assert.equal(h.text('trend-last'), '2026-12-03');
  assert.notEqual(h.nodes['trend-a'].attrs.d, before.paths[0]);
  assert.notEqual(h.nodes['ci-band'].style.width, before.chart[3].width);
  assert.notEqual(h.nodes['a-bar'].style.width, before.chart[0].width);
  const table = h.nodes['strata-rows'].innerHTML;
  assert.match(table, /2026-12-02/); assert.match(table, /2026-12-03/);
  assert(!/2026-12-01|2026-12-04|desktop/.test(table));
  assert.equal((table.match(/<tr>/g) || []).length, 2);
  const m = summarize(parseCSV(fixture), { device: 'mobile', from: '2026-12-02', to: '2026-12-03' });
  assert.deepEqual(fmtModel(m), ['2.83', '29.82', '-0.69', '6.36']);
  const daily = groupRows(m.rows, 'daily');
  assert.deepEqual(daily.map(day => day.arms.map(a => [a.n, a.k])), [[[300, 27], [300, 36]], [[300, 30], [300, 38]]]);
  h.click('reset'); assert.deepEqual(h.snap(), before);
  h.change('device', 'desktop'); assert.equal(h.text('effect'), '+0.50 pp');
  noInvalidDisplay(h);
});

test('Geometry: zero-baseline rates, truthful CI positions and discontinuous daily observations', () => {
  const data = parseCSV(fixture);
  const m = summarize(data), ci = ciGeometry(m);
  assert(ci.start < ci.zero && ci.start + ci.width > ci.zero);
  assert(ci.point > ci.zero && ci.point < ci.start + ci.width);
  exact(ci.start, 50 + 50 * m.lo / ci.span);
  exact(ci.start + ci.width, 50 + 50 * m.hi / ci.span);
  assert.deepEqual(rateGeometry([{ p: 0 }, { p: 1 }]), { ceiling: 100, widths: [0, 100] });
  assert.deepEqual(rateGeometry([{ p: null }, { p: null }]), { ceiling: 5, widths: [0, 0] });
  const gaps = parseCSV([
    'date,device,variant,shoppers,buyers',
    '2026-12-01,mobile,A,20,0',
    '2026-12-01,mobile,B,20,2',
    '2026-12-03,mobile,A,20,2',
    '2026-12-03,mobile,B,0,0',
    '2026-12-04,mobile,A,20,3',
    '2026-12-04,mobile,B,20,4'
  ].join('\n'));
  const g = trendGeometry(groupRows(gaps, 'daily'));
  assert.equal(g.series[0].n, 3); assert.equal(g.series[1].n, 2);
  assert.equal((g.series[0].path.match(/M/g) || []).length, 2); // missing day breaks path
  assert.equal((g.series[1].path.match(/M/g) || []).length, 2); // zero-denominator day breaks path
  assert.match(g.series[0].path, /M8\.00,172\.00/); // actual zero rate at zero baseline
  assert.equal((g.series[1].pointPath.match(/M/g) || []).length, 2); // unavailable arm omitted
  assert.equal(trendGeometry([]), null);
  const single = trendGeometry(groupRows(selectRows(gaps, { from: '2026-12-01', to: '2026-12-01' }), 'daily'));
  assert.match(single.series[0].pointPath, /^M300\.00,/);
});

test('F6: empty, reversed, incomplete and open-ended date ranges clear stale plots/safely recover', () => {
  const h = harness();
  h.change('from', '2026-12-20'); h.change('to', '2026-12-21');
  assert.equal(h.text('effect'), '—'); assert.equal(h.text('lift'), '—');
  assert.equal(h.text('a-rate'), '—'); assert.equal(h.text('b-rate'), '—');
  assert.match(h.text('meaning'), /没有匹配记录/);
  assert.equal(h.nodes['ci-graphic'].hidden, true);
  assert.equal(h.nodes['trend-frame'].hidden, true);
  assert.equal(h.nodes['trend-a'].attrs.d, ''); assert.equal(h.nodes['trend-b'].attrs.d, '');
  assert.equal(h.nodes['a-bar'].style.width, '0%'); assert.equal(h.nodes['b-bar'].style.width, '0%');
  assert.match(h.nodes['strata-rows'].innerHTML, /没有匹配/);
  h.change('to', '2026-12-19'); assert.match(h.text('filter-error'), /不能晚于/);
  assert.equal(h.nodes['filter-error'].hidden, false);
  h.click('reset'); assertN1(h); assert.equal(h.nodes['filter-error'].hidden, true);
  h.nodes.from.validity.badInput = true; h.change('from', '');
  assert.match(h.text('filter-error'), /有效日期/); assert.equal(h.text('effect'), '—');
  h.nodes.from.validity.badInput = false; h.change('from', ''); h.change('to', '');
  assertN1(h); noInvalidDisplay(h);
});

test('F4/F5/N3: import BOM + CRLF; atomic rejection preserves legal replacement and nondefault filter', async () => {
  const h = harness();
  await h.upload('valid-replacement.csv', '\uFEFF' + caseCSV('valid-replacement').trim().replaceAll('\n', '\r\n'));
  assert.match(h.text('source'), /valid-replacement.csv/);
  assert.equal(h.nodes.from.value, '2026-12-05'); assert.equal(h.nodes.to.value, '2026-12-06');
  assert.equal(h.text('table-an'), '200'); assert.equal(h.text('table-ak'), '30');
  assert.equal(h.text('table-bn'), '200'); assert.equal(h.text('table-bk'), '40');
  assert.equal(h.text('a-rate'), '15.00%'); assert.equal(h.text('b-rate'), '20.00%');
  assert.equal(h.text('effect'), '+5.00 pp'); assert.equal(h.text('lift'), '+33.33%');
  assert.equal(h.text('interval'), '约 95% CI：−2.43 至 +12.43 pp');
  assert.equal(h.nodes['import-error'].hidden, true);
  h.change('device', 'mobile'); h.change('to', '2026-12-05');
  assert.equal(h.text('table-an'), '100'); assert.equal(h.text('table-ak'), '20');
  assert.equal(h.text('table-bn'), '100'); assert.equal(h.text('table-bk'), '25');
  const before = h.snap();
  const cases = [['invalid-buyers', /购买人数不能大于/], ['invalid-duplicate', /重复/], ['invalid-date', /日期须为有效/]];
  for (const [name, expected] of cases) {
    await h.upload(name + '.csv', caseCSV(name));
    assert.match(h.text('import-error'), expected);
    assert.match(h.text('import-error'), /保持不变/);
    assert.equal(h.nodes['import-error'].hidden, false);
    assert.deepEqual(h.snap(), before, 'rejecting ' + name + ' must preserve state and all charts');
  }
  h.change('device', 'desktop');
  assert.equal(h.text('effect'), '—'); assert.match(h.text('meaning'), /没有匹配记录/);
  h.click('reset');
  assert.equal(h.text('effect'), '+5.00 pp');
  assert.equal(h.nodes.from.value, '2026-12-05'); assert.equal(h.nodes.to.value, '2026-12-06');
  assert.match(h.text('source'), /valid-replacement.csv/);
  h.click('restore'); assertN1(h); assert.match(h.text('source'), /fixture.csv/);
  noInvalidDisplay(h);
});

test('F7/F8/N4/N5: zero denominators, missing arm, sparse and zero control rate rendered safely', async () => {
  const h = harness();
  await h.upload('zero-denominator.csv', caseCSV('zero-denominator'));
  assert.equal(h.text('table-an'), '0'); assert.equal(h.text('table-ak'), '0');
  assert.equal(h.text('a-rate'), '—'); assert.equal(h.text('b-rate'), '12.00%');
  assert.equal(h.text('effect'), '—'); assert.equal(h.text('lift'), '—');
  assert.equal(h.nodes['ci-graphic'].hidden, true);
  assert.match(h.nodes['a-track'].className, /is-missing/);
  assert.equal(h.nodes['trend-a'].attrs.d, '');
  noInvalidDisplay(h);
  await h.upload('missing-variant.csv', caseCSV('missing-variant'));
  assert.equal(h.text('a-rate'), '10.00%'); assert.equal(h.text('b-rate'), '—');
  assert.equal(h.text('effect'), '—'); assert.equal(h.nodes['ci-graphic'].hidden, true);
  await h.upload('sparse.csv', caseCSV('sparse'));
  assert.equal(h.text('a-rate'), '5.00%'); assert.equal(h.text('b-rate'), '10.00%');
  assert.equal(h.text('effect'), '+5.00 pp'); assert.equal(h.text('lift'), '+100.00%');
  assert.match(h.text('meaning'), /不足 5/); assert.match(h.text('verdict'), /仅描述性/);
  assert.equal(h.nodes['ci-graphic'].hidden, true); assert.equal(h.text('interval'), '约 95% CI：不可用');
  noInvalidDisplay(h);
  await h.upload('baseline-zero-rate.csv', caseCSV('baseline-zero-rate'));
  assert.equal(h.text('a-rate'), '0.00%'); assert.equal(h.text('b-rate'), '10.00%');
  assert.equal(h.text('effect'), '+10.00 pp'); assert.equal(h.text('lift'), '—');
  assert.match(h.text('lift-note'), /A 转化率为 0/);
  assert(!h.nodes['a-track'].className.includes('is-missing'), 'observed zero must not look missing');
  assert.equal(h.nodes['ci-graphic'].hidden, true);
  noInvalidDisplay(h);
  // Exactly five successes and failures meet the stated minimum, not suppressed.
  const threshold = summarize(parseCSV('date,device,variant,shoppers,buyers\n2026-12-01,mobile,A,10,5\n2026-12-01,mobile,B,10,5'));
  assert.equal(threshold.kind, 'neutral'); assert(threshold.lo < 0 && threshold.hi > 0);
  const sparseFailures = summarize(parseCSV('date,device,variant,shoppers,buyers\n2026-12-01,mobile,A,10,9\n2026-12-01,mobile,B,10,8'));
  assert.equal(sparseFailures.kind, 'sparse'); assert.equal(sparseFailures.lo, null);
});

test('CSV validation and escape handling: schema, dates, group labels, counts, duplicate key and safe limits', () => {
  const header = 'date,device,variant,shoppers,buyers\n';
  const row = '2026-12-01,mobile,A,10,3';
  const invalidRows = [
    ['2026-02-30,mobile,A,10,1', /日期/],
    ['2026-12-01,all,A,10,1', /设备/],
    ['2026-12-01,<script>,A,10,1', /设备/],
    ['2026-12-01,mobile,C,10,1', /实验组/],
    ['2026-12-01,mobile,A,-1,0', /非负安全整数/],
    ['2026-12-01,mobile,A,1.5,1', /非负安全整数/],
    ['2026-12-01,mobile,A,9007199254740992,1', /安全整数/],
    ['2026-12-01,mobile,A,10,11', /购买人数不能大于/],
    ['2026-12-01,mobile,A,10', /五列/],
    ['2026-12-01,mobile,A,10,1,extra', /五列/],
    [',,,,', /日期/],
    [row + '\n' + row, /重复/],
    ['"2026-12-01,mobile,A,10,1', /引号未闭合/],
    ['"2026-12-01"x,mobile,A,10,1', /引号闭合后/],
    ['2026-12-01,mobile,A,9007199254740991,0\n2026-12-01,mobile,B,1,0', /总和超出/]
  ];
  for (const [input, expected] of invalidRows) assert.throws(() => parseCSV(header + input), expected);
  assert.throws(() => parseCSV(''), /文件为空/);
  assert.throws(() => parseCSV(header), /没有数据行/);
  assert.throws(() => parseCSV('device,date,variant,shoppers,buyers\nmobile,2026-12-01,A,10,1'), /表头/);
  assert.throws(() => parseCSV(header + (row + '\n').repeat(MAX_SOURCE_ROWS + 1)), /不得超过/);
  assert(validDate('2028-02-29')); assert(!validDate('2026-02-29')); assert(!validDate('0000-01-01'));
  const qualified = parseCSV('\uFEFF' + header.replace('\n', '\r\n') + '\r\n"2026-12-01","tablet","B","10","2"\r\n');
  assert.deepEqual(qualified, [{ date: '2026-12-01', device: 'tablet', variant: 'B', n: 10, k: 2 }]);
  assert.throws(() => selectRows(qualified, { from: '2026-02-30' }), /有效日期/);
});

test('Local import size/read failures and async race: latest selection wins; restore cancels pending file', async () => {
  const h = harness();
  const before = h.snap();
  await h.upload('oversize.csv', '', { size: MAX_FILE_BYTES + 1 });
  assert.match(h.text('import-error'), /2 MB/); assert.deepEqual(h.snap(), before);
  await h.upload('unreadable.csv', '', { text: async () => { throw new Error('读取失败'); } });
  assert.match(h.text('import-error'), /读取失败/); assert.deepEqual(h.snap(), before);
  let release;
  const slow = h.upload('slow.csv', '', { text: () => new Promise(resolve => { release = resolve; }) });
  await h.upload('new.csv', caseCSV('valid-replacement'));
  release(caseCSV('sparse')); await slow;
  assert.match(h.text('source'), /new.csv/); assert.equal(h.text('effect'), '+5.00 pp');
  const pending = h.upload('pending.csv', '', { text: () => new Promise(resolve => { release = resolve; }) });
  h.click('restore'); release(caseCSV('sparse')); await pending;
  assertN1(h);
});

test('Detailed groups paginate only the register; filter change resets pagination without changing totals incorrectly', async () => {
  const h = harness();
  const rows = ['date,device,variant,shoppers,buyers'];
  for (let day = 1; day <= PAGE_SIZE + 1; day++) {
    const date = '2026-12-' + String(day).padStart(2, '0');
    rows.push(date + ',mobile,A,100,10', date + ',mobile,B,100,20');
  }
  await h.upload('many-dates.csv', rows.join('\n'));
  assert.equal(h.nodes.pager.hidden, false);
  assert.equal((h.nodes['strata-rows'].innerHTML.match(/<tr>/g) || []).length, PAGE_SIZE);
  assert.equal(h.nodes['prev-page'].disabled, true);
  assert.equal(h.text('table-an'), '1,300');
  const before = h.text('effect'), pathA = h.nodes['trend-a'].attrs.d;
  h.click('next-page');
  assert.equal((h.nodes['strata-rows'].innerHTML.match(/<tr>/g) || []).length, 1);
  assert.equal(h.nodes['next-page'].disabled, true);
  assert.equal(h.text('effect'), before);
  assert.equal(h.nodes['trend-a'].attrs.d, pathA);
  h.change('to', '2026-12-02');
  assert.equal(h.nodes.pager.hidden, true);
  assert.equal(h.text('table-an'), '200');
  assert.equal(h.text('effect'), '+10.00 pp');
  noInvalidDisplay(h);
});

test('Positive/negative evidence only from unrounded interval; neutral exact equality not victory', () => {
  const m = (a, b) => summarize(parseCSV('date,device,variant,shoppers,buyers\n2026-12-01,mobile,A,10000,' + a + '\n2026-12-01,mobile,B,10000,' + b));
  assert.equal(m(1000, 2000).kind, 'up');
  assert.equal(m(2000, 1000).kind, 'down');
  assert.equal(m(1000, 1000).kind, 'neutral');
  assert(m(1000, 2000).lo > 0 && m(2000, 1000).hi < 0);
});
