'use strict';

/* Pure data functions; shared by the dashboard and its offline verification. */
const CSV_HEADER = ['date', 'device', 'variant', 'shoppers', 'buyers'];
const DEVICE_PATTERN = /^[a-z][a-z0-9_-]{0,31}$/;
const MAX_FILE_BYTES = 2 * 1024 * 1024;
const MAX_SOURCE_ROWS = 20000;
const SPARSE_MIN = 5;
const PAGE_SIZE = 12;
const DAY_MS = 86400000;
const intFormat = new Intl.NumberFormat('en-US');
const fmtInt = n => intFormat.format(n);
const fmtRate = p => p === null ? '—' : (p * 100).toFixed(2) + '%';
const fmtSigned = (n, digits = 2) => {
  const fixed = Math.abs(n).toFixed(digits);
  return (Number(fixed) === 0 ? '' : n < 0 ? '−' : '+') + fixed;
};
const showPP = n => n === null ? '—' : fmtSigned(n) + ' pp';
const DEVICE_LABELS = { all: '全部设备', mobile: '移动端（mobile）', desktop: '桌面端（desktop）', tablet: '平板（tablet）' };
const labelDevice = value => Object.hasOwn(DEVICE_LABELS, value) ? DEVICE_LABELS[value] : value;
const dateMillis = value => Date.parse(value + 'T00:00:00Z');
const shortDate = value => value;

/**
 * Parse standard comma CSV, honoring BOM, CRLF/LF and escaped quoted fields.
 * Blank physical lines are allowed; a comma-delimited empty record is not.
 * Keep the starting physical line for actionable validation errors.
 */
function csvRecords(raw) {
  const text = String(raw).replace(/^\uFEFF/, '');
  const records = [];
  let line = 1, rowLine = 1, fields = [], field = '', quoted = false;
  let afterQuote = false, hasDelimiter = false, touched = false;
  const pushField = () => { fields.push(field.trim()); field = ''; afterQuote = false; };
  const pushRow = () => {
    pushField();
    if (hasDelimiter || touched || fields.some(s => s !== '')) {
      records.push({ line: rowLine, values: fields });
    }
    fields = [];
    hasDelimiter = false;
    touched = false;
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; }
        else { quoted = false; afterQuote = true; }
      } else {
        field += c;
        if (c === '\n' || (c === '\r' && text[i + 1] !== '\n')) line++;
      }
      continue;
    }
    if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      pushRow();
      line++;
      rowLine = line;
    } else if (c === ',') {
      hasDelimiter = true;
      pushField();
    } else if (c === '"' && field.length === 0 && !afterQuote) {
      quoted = true;
      touched = true;
    } else if (c === '"') {
      throw new Error('第 ' + line + ' 行：CSV 引号位置错误。');
    } else if (afterQuote) {
      if (!/\s/.test(c)) throw new Error('第 ' + line + ' 行：引号闭合后有非法字符。');
    } else {
      field += c;
      if (!/\s/.test(c)) touched = true;
    }
  }
  if (quoted) throw new Error('第 ' + rowLine + ' 行：CSV 引号未闭合。');
  pushRow();
  return records;
}

function validDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000')) return false;
  const date = new Date(dateMillis(value));
  return Number.isFinite(date.valueOf()) && date.toISOString().slice(0, 10) === value;
}

function parseCount(value, line) {
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value))) {
    throw new Error('第 ' + line + ' 行：结账人数和购买人数必须是非负安全整数。');
  }
  return Number(value);
}

function parseCSV(raw) {
  const records = csvRecords(raw);
  if (!records.length) throw new Error('CSV 文件为空。');
  const header = records[0].values;
  if (header.length !== CSV_HEADER.length || header.some((field, i) => field !== CSV_HEADER[i])) {
    throw new Error('CSV 表头应为：' + CSV_HEADER.join(','));
  }
  if (records.length === 1) throw new Error('CSV 没有数据行。');
  if (records.length - 1 > MAX_SOURCE_ROWS) {
    throw new Error('CSV 数据行不得超过 ' + fmtInt(MAX_SOURCE_ROWS) + ' 条。');
  }
  const seen = new Set();
  let total = 0;
  return records.slice(1).map(record => {
    const { values, line } = record;
    if (values.length !== CSV_HEADER.length) {
      throw new Error('第 ' + line + ' 行：应有五列。');
    }
    const [date, device, variant, nText, kText] = values;
    if (!validDate(date)) throw new Error('第 ' + line + ' 行：日期须为有效的 YYYY-MM-DD。');
    if (!DEVICE_PATTERN.test(device) || device === 'all') {
      throw new Error('第 ' + line + ' 行：设备标签不合法（小写字母开头、非保留值 all）。');
    }
    if (variant !== 'A' && variant !== 'B') throw new Error('第 ' + line + ' 行：实验组只能为 A 或 B。');
    const n = parseCount(nText, line), k = parseCount(kText, line);
    if (k > n) throw new Error('第 ' + line + ' 行：购买人数不能大于结账人数。');
    const key = [date, device, variant].join('|');
    if (seen.has(key)) throw new Error('第 ' + line + ' 行：日期、设备、实验组组合键重复。');
    seen.add(key);
    total += n;
    if (!Number.isSafeInteger(total)) throw new Error('结账人数总和超出安全整数范围。');
    return { date, device, variant, n, k };
  });
}

function describeDataset(rows) {
  const dates = [...new Set(rows.map(row => row.date))].sort();
  return {
    from: dates[0],
    to: dates.at(-1),
    devices: [...new Set(rows.map(row => row.device))].sort()
  };
}

function selectRows(data, { device = 'all', from = '', to = '' } = {}) {
  if ((from && !validDate(from)) || (to && !validDate(to))) {
    throw new Error('请输入有效日期，或留空表示不限。');
  }
  if (from && to && from > to) throw new Error('开始日期不能晚于结束日期。');
  return data.filter(row =>
    (device === 'all' || row.device === device) &&
    (!from || row.date >= from) &&
    (!to || row.date <= to)
  );
}

function aggregateArms(rows) {
  const arms = [{ n: 0, k: 0 }, { n: 0, k: 0 }];
  for (const row of rows) {
    const arm = arms[row.variant === 'A' ? 0 : 1];
    arm.n += row.n;
    arm.k += row.k;
  }
  return arms.map(arm => ({ ...arm, p: arm.n > 0 ? arm.k / arm.n : null }));
}

/** Unpooled two-proportion normal approximation; descriptive only when sparse. */
function summarizeRows(rows) {
  const [a, b] = aggregateArms(rows);
  const result = {
    arms: [a, b], rows, rowCount: rows.length, total: a.n + b.n,
    effect: null, relative: null, lo: null, hi: null, kind: 'missing', reason: ''
  };
  if (!rows.length) {
    result.reason = '当前筛选没有匹配记录。请扩大日期范围或切换设备。';
    return result;
  }
  if (a.p === null || b.p === null) {
    result.reason = 'A、B 两组均需有结账用户才能比较。缺组或分母为 0 时转化率不可用，不代表 0% 转化率。';
    return result;
  }
  result.effect = 100 * (b.p - a.p);
  result.relative = a.p === 0 ? null : 100 * (b.p / a.p - 1);
  if ([a, b].some(arm => arm.k < SPARSE_MIN || arm.n - arm.k < SPARSE_MIN)) {
    result.kind = 'sparse';
    result.reason = '稀疏样本：至少一组的购买人数或未购买人数不足 5。仅显示描述性差异，不计算正态近似置信区间。';
    return result;
  }
  const margin = 1.96 * 100 * Math.sqrt(a.p * (1 - a.p) / a.n + b.p * (1 - b.p) / b.n);
  result.lo = result.effect - margin;
  result.hi = result.effect + margin;
  result.kind = result.lo > 0 ? 'up' : result.hi < 0 ? 'down' : 'neutral';
  const messages = {
    up: '当前筛选的区间高于 0。在实验假设成立时，数据支持该范围内更高的转化率；不能仅凭某个子组决定上线。',
    down: '当前筛选的区间低于 0。在实验假设成立时，数据支持该范围内更低的转化率；决策前应核对预先设定的实验。',
    neutral: '区间跨越或包含 0，当前数据尚不足以确认存在转化率差异；这也不能证明两组等效。'
  };
  result.reason = messages[result.kind];
  return result;
}

function summarize(data, filters = {}) {
  return summarizeRows(selectRows(data, filters));
}

function groupRows(rows, kind) {
  const groups = new Map();
  for (const row of rows) {
    const key = kind === 'daily' ? row.date : row.date + '|' + row.device;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }
  return [...groups.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([key, members]) => {
    const [date, device] = key.split('|');
    const arms = aggregateArms(members);
    const [a, b] = arms;
    return {
      date, device, arms,
      effect: a.p === null || b.p === null ? null : 100 * (b.p - a.p)
    };
  });
}

function rateCeiling(rates) {
  // All axes have a zero baseline; minimum visible span is five points.
  // A tiny epsilon avoids a floating-point value just above a 5% tick.
  const peak = rates.reduce((max, rate) => Math.max(max, rate === null ? 0 : rate * 100), 0);
  return Math.min(100, Math.max(5, Math.ceil((peak - 1e-10) / 5) * 5));
}

function rateGeometry(arms) {
  const ceiling = rateCeiling(arms.map(arm => arm.p));
  return {
    ceiling,
    widths: arms.map(arm => arm.p === null ? 0 : 100 * arm.p * 100 / ceiling)
  };
}

function ciGeometry(result) {
  if (result.lo === null || result.hi === null || result.effect === null) return null;
  const span = Math.max(1, Math.ceil(Math.max(Math.abs(result.lo), Math.abs(result.hi), Math.abs(result.effect))));
  const position = x => 50 + x / (2 * span) * 100;
  const start = position(result.lo), end = position(result.hi);
  return { span, zero: 50, start, width: end - start, point: position(result.effect) };
}

/** Each point uses its actual calendar position. Break the path over missing days/arms. */
function trendGeometry(daily) {
  const samples = daily.filter(day => day.arms.some(arm => arm.p !== null));
  if (samples.length === 0) return null;
  const first = daily[0].date, last = daily.at(-1).date;
  const start = dateMillis(first);
  const duration = (dateMillis(last) - start) / DAY_MS;
  const ceiling = rateCeiling(daily.flatMap(day => day.arms.map(arm => arm.p)));
  const series = [0, 1].map(variant => {
    const path = [], markers = [];
    let prevDay = null, prevRate = null, n = 0;
    for (const day of daily) {
      const offset = (dateMillis(day.date) - start) / DAY_MS;
      const p = day.arms[variant].p;
      if (p !== null) {
        const x = duration === 0 ? 300 : 8 + 584 * offset / duration;
        const y = 172 - 164 * (100 * p) / ceiling;
        const continued = prevDay !== null && offset - prevDay === 1 && prevRate !== null;
        path.push((continued ? 'L' : 'M') + x.toFixed(2) + ',' + y.toFixed(2));
        // A very short stroked segment forms a marker with non-scaling round caps.
        markers.push('M' + x.toFixed(2) + ',' + y.toFixed(2) + 'h0.01');
        n++;
      }
      prevDay = offset;
      prevRate = p;
    }
    // Suppress dense markers for large series, but preserve every data point in the path.
    // Isolated observations still need a mark, even in a dense dataset.
    const pointPath = n <= 80 ? markers.join(' ') :
      path.filter(command => command.startsWith('M')).map(command => command + 'h0.01').join(' ');
    return { path: path.join(' '), pointPath, n };
  });
  return { first, last, days: daily.length, ceiling, series };
}

/* Browser integration. All views are derived from one immutable filtered readout. */
function boot(doc) {
  const q = id => doc.getElementById(id);
  const write = (id, text) => { q(id).textContent = text; };
  const visible = (id, yes) => { q(id).hidden = !yes; };
  const className = (id, value) => { q(id).className = value; };
  const attr = (id, name, value) => q(id).setAttribute(name, value);
  const controls = { device: q('device'), from: q('from'), to: q('to') };
  const fixture = parseCSV(q('fixture').textContent);
  let data = fixture, meta = describeDataset(data);
  let source = { label: '内置示例 · fixture.csv', sample: true };
  let importGeneration = 0;
  let page = 0;
  let register = [];

  function notify(id, text = '') {
    write(id, text);
    visible(id, Boolean(text));
  }

  function setFilters() {
    controls.device.innerHTML = '<option value="all">全部设备</option>' +
      meta.devices.map(device => '<option value="' + device + '">' + labelDevice(device) + '</option>').join('');
    controls.device.value = 'all';
    controls.from.value = meta.from;
    controls.to.value = meta.to;
    write('source', source.label);
    write('source-meta', fmtInt(data.length) + ' 条聚合记录 · ' + meta.from + ' 至 ' + meta.to +
      (source.sample ? ' · 虚构结账数据' : ' · 本地导入'));
  }

  function readFilters() {
    return { device: controls.device.value, from: controls.from.value, to: controls.to.value };
  }

  function paintMetrics(result) {
    const [a, b] = result.arms;
    const counts = [a, b].map(arm => fmtInt(arm.k) + ' / ' + fmtInt(arm.n) + '（购买 / 结账）');
    for (const [i, key] of ['a', 'b'].entries()) {
      const arm = result.arms[i];
      write(key + '-rate', fmtRate(arm.p));
      write(key + '-count', counts[i] + (arm.p === null ? ' · 转化率不可用' : ''));
      write('chart-' + key + '-rate', fmtRate(arm.p));
      write('chart-' + key + '-count', counts[i] + (arm.p === null ? ' · 无结账用户' : ''));
    }
    write('total', fmtInt(result.total));
    write('record-count', fmtInt(result.rowCount) + ' 条匹配 CSV 记录');
    write('effect', showPP(result.effect));
    write('lift', result.relative === null ? '—' : fmtSigned(result.relative) + '%');
    write('lift-note', result.relative !== null ? '以 A 原版为基准' :
      a.p === 0 && b.p !== null ? '不可用：A 转化率为 0' : '需两组转化率均有效');

    ['a', 'b'].forEach((key, i) => {
      const arm = result.arms[i];
      write('table-' + key + 'n', fmtInt(arm.n));
      write('table-' + key + 'k', fmtInt(arm.k));
      write('table-' + key + 'r', fmtRate(arm.p));
    });
  }

  function paintRates(result) {
    const g = rateGeometry(result.arms);
    const [a, b] = result.arms;
    q('a-bar').style.width = g.widths[0] + '%';
    q('b-bar').style.width = g.widths[1] + '%';
    className('a-track', 'rate-track' + (a.p === null ? ' is-missing' : ''));
    className('b-track', 'rate-track' + (b.p === null ? ' is-missing' : ''));
    write('axis-mid', (g.ceiling / 2) + '%');
    write('axis-max', g.ceiling + '%');
    attr('rate-chart', 'aria-label', 'A 原版 ' + (a.p === null ? '不可用' : fmtRate(a.p)) +
      '；B 候选 ' + (b.p === null ? '不可用' : fmtRate(b.p)) + '。横轴单位为百分比，范围 0 至 ' + g.ceiling + '%。');
  }

  function paintCI(result) {
    const verdicts = {
      neutral: '尚未确立差异', up: '当前筛选：区间高于 0', down: '当前筛选：区间低于 0',
      sparse: '稀疏样本 · 仅描述性比较', missing: '当前无法比较', invalid: '请修正日期范围'
    };
    className('verdict', 'verdict ' + result.kind);
    write('verdict', verdicts[result.kind]);
    write('meaning', result.reason);
    const g = ciGeometry(result);
    visible('ci-graphic', Boolean(g));
    visible('ci-unavailable', !g);
    if (!g) {
      write('interval', '约 95% CI：不可用');
      attr('ci-graphic', 'aria-label', '置信区间不可用。');
      return;
    }
    write('interval', '约 95% CI：' + fmtSigned(result.lo) + ' 至 ' + fmtSigned(result.hi) + ' pp');
    q('ci-zero').style.left = g.zero + '%';
    q('ci-band').style.left = g.start + '%';
    q('ci-band').style.width = g.width + '%';
    q('ci-point').style.left = g.point + '%';
    write('ci-left', '−' + g.span + ' pp');
    write('ci-right', '+' + g.span + ' pp');
    attr('ci-graphic', 'aria-label', '估计提升 ' + showPP(result.effect) + '。约 95% 置信区间 ' +
      showPP(result.lo) + ' 至 ' + showPP(result.hi) + '。虚线为无差异零参考线。');
  }

  function paintTrend(result) {
    const days = groupRows(result.rows, 'daily');
    const g = trendGeometry(days);
    visible('trend-frame', Boolean(g));
    visible('trend-empty', !g);
    if (!g) {
      attr('trend-a', 'd', ''); attr('trend-b', 'd', '');
      q('trend-a-points').innerHTML = ''; q('trend-b-points').innerHTML = '';
      attr('trend-plot', 'aria-label', '逐日转化率不可用。');
      write('trend-note', '计算某日转化率需该日有至少一名结账用户。');
      return;
    }
    write('trend-max', g.ceiling + '%');
    write('trend-mid', (g.ceiling / 2) + '%');
    write('trend-first', shortDate(g.first));
    write('trend-last', g.first === g.last ? '' : shortDate(g.last));
    ['a', 'b'].forEach((key, i) => {
      attr('trend-' + key, 'd', g.series[i].path);
      const marker = g.series[i].pointPath;
      q('trend-' + key + '-points').innerHTML = marker ?
        (key === 'a' ? '<path class="point-outline" d="' + marker + '"></path><path class="point-center" d="' + marker + '"></path>'
          : '<path d="' + marker + '"></path>') : '';
    });
    write('trend-note', fmtInt(g.days) + ' 个有记录日期 · A：' + fmtInt(g.series[0].n) + ' 日转化率有效 · B：' + fmtInt(g.series[1].n) +
      ' 日有效。逐日转化率仅作描述，具体人数见下表。');
    attr('trend-plot', 'aria-label', '逐日转化率：' + g.first + ' 至 ' + g.last +
      '；A 有效日期 ' + g.series[0].n + ' 天，B 有效日期 ' + g.series[1].n +
      ' 天。纵轴范围 0 至 ' + g.ceiling + '%。');
  }

  function paintRegister() {
    const pages = Math.max(1, Math.ceil(register.length / PAGE_SIZE));
    page = Math.min(Math.max(0, page), pages - 1);
    const from = page * PAGE_SIZE, rows = register.slice(from, from + PAGE_SIZE);
    write('group-count', fmtInt(register.length) + ' 个日期 / 设备组合');
    q('strata-rows').innerHTML = rows.length ? rows.map(row => {
      const [a, b] = row.arms;
      const armCell = arm => '<td><strong>' + fmtRate(arm.p) + '</strong><small>' +
        fmtInt(arm.k) + ' / ' + fmtInt(arm.n) + '</small></td>';
      const className = row.effect === null || row.effect === 0 ? '' : row.effect > 0 ? 'positive' : 'negative';
      // Date and device are validated at parse time; numbers and labels are generated locally.
      return '<tr><th scope="row"><strong>' + shortDate(row.date) + '</strong><small>' +
        labelDevice(row.device) + '</small></th>' + armCell(a) + armCell(b) +
        '<td class="' + className + '"><strong>' + showPP(row.effect) + '</strong></td></tr>';
    }).join('') : '<tr><td colspan="4" class="empty-row">当前没有匹配的日期 / 设备组合。</td></tr>';
    visible('pager', pages > 1);
    write('page-status', register.length ? '第 ' + fmtInt(from + 1) + '–' + fmtInt(from + rows.length) +
      ' 条 / 共 ' + fmtInt(register.length) + ' 条' : '暂无分组');
    q('prev-page').disabled = page === 0;
    q('next-page').disabled = page === pages - 1;
  }

  function render() {
    const filters = readFilters();
    const begin = filters.from || '不限开始', end = filters.to || '不限结束';
    write('scope', labelDevice(filters.device) + ' · ' + begin + ' 至 ' + end);
    let result;
    try {
      if (controls.from.validity?.badInput || controls.to.validity?.badInput) {
        throw new Error('请输入有效日期，或留空表示不限。');
      }
      result = summarize(data, filters);
      notify('filter-error');
    } catch (err) {
      result = summarizeRows([]);
      result.kind = 'invalid';
      result.reason = err.message + ' 修正筛选后可重新查看结果。';
      notify('filter-error', err.message);
    }
    paintMetrics(result);
    paintRates(result);
    paintCI(result);
    paintTrend(result);
    register = groupRows(result.rows, 'strata');
    page = 0;
    paintRegister();
    write('announcement', labelDevice(filters.device) + '，' + fmtInt(result.total) +
      ' 名结账用户；绝对提升 ' + (result.effect === null ? '不可用' : showPP(result.effect)) +
      '。' + q('verdict').textContent + '。');
  }

  for (const control of Object.values(controls)) control.addEventListener('change', render);
  q('reset').addEventListener('click', () => { setFilters(); render(); });
  q('prev-page').addEventListener('click', () => { page--; paintRegister(); });
  q('next-page').addEventListener('click', () => { page++; paintRegister(); });
  q('restore').addEventListener('click', () => {
    importGeneration++;
    q('csv').value = '';
    data = fixture;
    meta = describeDataset(fixture);
    source = { label: '内置示例 · fixture.csv', sample: true };
    setFilters();
    notify('import-error');
    notify('import-status', '已恢复内置示例。');
    render();
  });

  q('csv').addEventListener('change', async () => {
    const file = q('csv').files?.[0];
    if (!file) return;
    const token = ++importGeneration;
    notify('import-error');
    notify('import-status', '正在读取本地 CSV…');
    try {
      if (file.size > MAX_FILE_BYTES) throw new Error('请选择不超过 2 MB 的 CSV。');
      const next = parseCSV(await file.text());
      if (token !== importGeneration) return;
      data = next;
      meta = describeDataset(next);
      source = { label: '本地导入 · ' + file.name, sample: false };
      setFilters();
      render();
      notify('import-status', 'CSV 导入成功，全部图表及明细已更新。');
    } catch (err) {
      if (token !== importGeneration) return;
      notify('import-status');
      notify('import-error', '导入失败：' + err.message + ' 当前数据和筛选保持不变。');
    } finally {
      if (token === importGeneration) q('csv').value = '';
    }
  });

  setFilters();
  render();
}

if (typeof module === 'object' && module.exports) {
  module.exports = {
    parseCSV, csvRecords, validDate, describeDataset, selectRows, aggregateArms,
    summarize, summarizeRows, groupRows, rateGeometry, ciGeometry, trendGeometry, boot,
    MAX_FILE_BYTES, MAX_SOURCE_ROWS, SPARSE_MIN, PAGE_SIZE
  };
}
if (typeof document === 'object' && document.getElementById('fixture')) boot(document);
