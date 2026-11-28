'use strict';

const byId = id => document.getElementById(id);
const format = new Intl.NumberFormat();
const short = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });
const localFile = location.protocol === 'file:';
const worker = createWorker();
const pageSizeControl = byId('page-size');
const pageSizeKey = 'name-atlas.page-size';
const sparklineControl = byId('show-sparklines');
const sparklineKey = 'name-atlas.show-sparklines';
const savedViewKey = 'name-atlas.saved-view.v1';
const picked = new Map();
const lineColors = ['#007457', '#3759b7', '#b03260', '#a45100', '#6843a4',
  '#007094', '#ae3724', '#536d10', '#8a367e', '#346270'];
let nextColor = 0;
let pageSize = readPageSize();
let showSparklines = readPreference(sparklineKey) === 'true';
let rankRange;
let sparklineRequest = 0;
let visibleSparklines;
let inspectedYear;
let selectFirstResult = true;
let years = [];
let ranking = [];
let yearSeries = [];
let chartYears = [];
let chartGeometry;
let page = 0;
let rankRequest = 0;
let seriesRequest = 0;
let searchTimer;
let scrollFrame;
let pendingFileName;
let pendingRestore;
let restoreRequest = 0;
const list = byId('list');
const archiveSelect = byId('server-archive');
const maxFrequencyInput = byId('max-frequency');
const minFrequencyInput = byId('min-frequency');
let minFrequency = null;
let maxFrequency = null;

function createWorker() {
  if (!localFile) return new Worker('worker.js');
  const source = new Blob(['(' + startNameWorker.toString() + ')();'], { type: 'text/javascript' });
  const url = URL.createObjectURL(source);
  try {
    return new Worker(url);
  } finally {
    URL.revokeObjectURL(url);
  }
}

function readPreference(key) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function readPageSize() {
  const saved = readPreference(pageSizeKey);
  return [...pageSizeControl.options].some(option => option.value === saved)
    ? Number(saved) : Number(pageSizeControl.value);
}

function savePreference(key, value) {
  let message = 'Saved for this browser.';
  try {
    localStorage.setItem(key, String(value));
  } catch {
    message = 'Updated for this session.';
  }
  byId('settings-status').textContent = message;
}

function readSavedView() {
  try {
    const view = JSON.parse(readPreference(savedViewKey));
    if (!view || !Number.isInteger(view.from) || !Number.isInteger(view.to) || view.from > view.to ||
      !['all', 'F', 'M'].includes(view.sex) || typeof view.search !== 'string' ||
      (view.minFrequency != null && (!Number.isInteger(view.minFrequency) || view.minFrequency < 0)) ||
      (view.maxFrequency !== null && (!Number.isInteger(view.maxFrequency) || view.maxFrequency < 0)) ||
      !['range', 'all'].includes(view.history) || !Array.isArray(view.names) ||
      !view.names.every(entry => entry && typeof entry.name === 'string' && typeof entry.enabled === 'boolean')) {
      return null;
    }
    return view;
  } catch {
    return null;
  }
}

function saveView() {
  if (!minFrequencyInput.reportValidity() || !maxFrequencyInput.reportValidity()) return;
  const view = {
    from: Number(byId('from').value),
    to: Number(byId('to').value),
    sex: byId('sex').value,
    search: byId('search').value,
    maxFrequency,
    minFrequency,
    history: byId('history').value,
    names: [...picked.values()].map(({ name, enabled }) => ({ name, enabled })),
  };
  try {
    localStorage.setItem(savedViewKey, JSON.stringify(view));
    byId('restore-view').disabled = false;
    byId('view-status').textContent = 'View saved in this browser.';
  } catch {
    byId('view-status').textContent = 'This browser could not save the view.';
  }
}

function restoreView() {
  const view = readSavedView();
  if (!view) {
    byId('restore-view').disabled = true;
    byId('view-status').textContent = 'No saved view is available.';
    return;
  }
  pendingRestore = view;
  byId('restore-view').disabled = true;
  byId('save-view').disabled = true;
  byId('view-status').textContent = 'Restoring saved view…';
  worker.postMessage({ type: 'resolve-names', request: ++restoreRequest, names: view.names });
}

function finishRestore(entries) {
  const view = pendingRestore;
  pendingRestore = undefined;
  const nearestYear = year => years.reduce((nearest, available) =>
    Math.abs(available - year) < Math.abs(nearest - year) ? available : nearest);
  const from = nearestYear(view.from);
  const to = nearestYear(view.to);
  byId('from').value = from;
  byId('to').value = to;
  byId('sex').value = view.sex;
  byId('search').value = view.search;
  minFrequency = view.minFrequency ?? null;
  minFrequencyInput.value = minFrequency ?? '';
  minFrequencyInput.removeAttribute('aria-invalid');
  maxFrequency = view.maxFrequency;
  maxFrequencyInput.value = maxFrequency ?? '';
  maxFrequencyInput.removeAttribute('aria-invalid');
  byId('history').value = view.history;
  inspectedYear = undefined;
  picked.clear();
  nextColor = 0;
  selectFirstResult = false;
  for (const entry of entries) addName(entry, entry.enabled);
  renderPicked();
  updateRankingSelection();
  refreshRanking();
  refreshChart();
  byId('restore-view').disabled = false;
  byId('save-view').disabled = false;
  const notes = ['View restored.'];
  if (entries.length < view.names.length) notes.push('Some saved names are unavailable in this dataset.');
  if (from !== view.from || to !== view.to) notes.push('The years were adjusted to fit this dataset.');
  byId('view-status').textContent = notes.join(' ');
}

function showPage(moveFocus) {
  const settings = location.hash === '#settings';
  byId('settings-page').hidden = !settings;
  byId('explore-page').hidden = settings;
  const current = byId(settings ? 'settings-link' : 'explore-link');
  byId(settings ? 'explore-link' : 'settings-link').removeAttribute('aria-current');
  current.setAttribute('aria-current', 'page');
  if (!settings && years.length) renderList();
  if (moveFocus) byId(settings ? 'settings-title' : 'explore-title').focus();
}

function setStatus(message) {
  byId('status').textContent = message;
  byId('status').hidden = !message;
}

async function offerServerArchives() {
  try {
    const response = await fetch('data/catalog.json', { cache: 'no-cache' });
    if (!response.ok) return;
    const catalog = await response.json();
    if (!Array.isArray(catalog)) return;
    for (const { file, first, last } of catalog) {
      if (typeof file !== 'string' || !/^[^/\\]+\.zip$/i.test(file) ||
        !Number.isInteger(first) || !Number.isInteger(last) || first > last) continue;
      archiveSelect.add(new Option(first + '–' + last + ' · ' + file, file));
    }
    byId('archive-form').hidden = !archiveSelect.options.length;
  } catch {
    // The catalog is optional. Local ZIP import is available without it.
  }
}

function setImportBusy(busy) {
  byId('upload').disabled = busy;
  byId('archive-controls').disabled = busy;
}

function refreshRanking() {
  clearTimeout(searchTimer);
  if (!years.length) return;
  byId('results').setAttribute('aria-busy', 'true');
  worker.postMessage({
    type: 'rank', request: ++rankRequest, from: Number(byId('from').value), to: Number(byId('to').value),
    sex: byId('sex').value, search: byId('search').value.trim().toLowerCase(), maxFrequency, minFrequency,
  });
}

function defaultFilters() {
  const lastYear = years.at(-1);
  byId('from').value = years.find(year => year >= lastYear - 9);
  byId('to').value = lastYear;
  byId('sex').value = 'all';
  byId('search').value = '';
  minFrequencyInput.value = '';
  minFrequencyInput.removeAttribute('aria-invalid');
  minFrequency = null;
  maxFrequencyInput.value = '';
  maxFrequencyInput.removeAttribute('aria-invalid');
  maxFrequency = null;
  refreshRanking();
  refreshChart();
}

function rankButton(entry, index, withTrend) {
  const button = document.createElement('button');
  button.className = 'row';
  button.dataset.index = index;
  button.setAttribute('aria-pressed', String(picked.has(entry.id)));
  const rank = document.createElement('span');
  rank.className = 'rank';
  rank.textContent = index + 1;
  const name = document.createElement('span');
  name.className = 'name';
  name.textContent = entry.name;
  const value = document.createElement('span');
  value.className = 'value';
  value.textContent = format.format(entry.count);
  const bar = document.createElement('span');
  bar.className = 'bar';
  bar.style.width = (entry.count / ranking[0].count * 100) + '%';
  bar.setAttribute('aria-hidden', 'true');
  value.prepend(bar);
  button.append(rank, name);
  if (withTrend) {
    const trend = document.createElement('span');
    trend.className = 'sparkline';
    button.append(trend);
  }
  button.append(value);
  return button;
}

function renderList() {
  const continuous = byId('view').value === 'scroll' && ranking.length > 0;
  const withTrend = showSparklines && byId('view').value === 'pages';
  byId('results').classList.toggle('show-sparklines', withTrend);
  byId('trend-heading').hidden = !withTrend;
  list.classList.toggle('continuous', continuous);
  byId('pager').hidden = continuous || !ranking.length;
  if (!ranking.length) {
    const empty = document.createElement('p');
    empty.className = 'empty';
    empty.textContent = 'No names match these filters.';
    list.replaceChildren(empty);
    return;
  }

  // Keep live DOM rows proportional to the viewport in continuous mode.
  const rowHeight = 47;
  const scrollTop = continuous ? list.scrollTop : 0;
  let start = page * pageSize;
  let end = start + pageSize;
  if (continuous) {
    start = Math.max(0, Math.floor(scrollTop / rowHeight) - 4);
    end = Math.ceil((scrollTop + list.clientHeight) / rowHeight) + 4;
  }
  end = Math.min(end, ranking.length);
  const fragment = document.createDocumentFragment();
  const spacer = rows => {
    const node = document.createElement('div');
    node.style.height = rows * rowHeight + 'px';
    node.setAttribute('aria-hidden', 'true');
    return node;
  };
  if (continuous) fragment.append(spacer(start));
  for (let i = start; i < end; i++) fragment.append(rankButton(ranking[i], i, withTrend));
  if (continuous) fragment.append(spacer(ranking.length - end));
  const focusedIndex = list.contains(document.activeElement) ? document.activeElement.dataset.index : undefined;
  list.replaceChildren(fragment);
  if (continuous) list.scrollTop = scrollTop;
  if (focusedIndex !== undefined) list.querySelector('[data-index="' + focusedIndex + '"]')?.focus({ preventScroll: true });

  const pages = Math.ceil(ranking.length / pageSize);
  byId('page').textContent = 'Page ' + format.format(page + 1) + ' of ' + format.format(pages);
  byId('prev').disabled = page === 0;
  byId('next').disabled = page + 1 === pages;
  if (withTrend) requestSparklines(start, end);
}

function requestSparklines(start, end) {
  const ids = ranking.slice(start, end).map(entry => entry.id);
  const key = JSON.stringify([rankRange, ids]);
  if (visibleSparklines?.key === key) {
    renderSparklines();
    return;
  }
  visibleSparklines = { key };
  worker.postMessage({ type: 'sparklines', request: ++sparklineRequest, ids, ...rankRange });
}

function renderSparklines() {
  if (!visibleSparklines?.series) return;
  for (const row of list.querySelectorAll('.row')) {
    const slot = row.querySelector('.sparkline');
    if (!slot) continue;
    const series = visibleSparklines.series.get(ranking[Number(row.dataset.index)].id);
    if (!series) continue;
    const svg = svgElement('svg', { viewBox: '0 0 88 24', 'aria-hidden': 'true' });
    const max = Math.max(...series, 1);
    let path = '';
    for (const [i, count] of series.entries()) {
      if (!count) continue;
      const x = series.length === 1 ? 44 : 3 + 82 * i / (series.length - 1);
      const y = 21 - 18 * count / max;
      path += (series[i - 1] ? 'L' : 'M') + x + ',' + y;
      if (!series[i - 1] && !series[i + 1]) svg.append(svgElement('circle', { cx: x, cy: y, r: 2 }));
    }
    svg.prepend(svgElement('path', { d: path }));
    slot.replaceChildren(svg);
  }
}

function updateRankingSelection() {
  for (const row of list.querySelectorAll('.row')) {
    const entry = ranking[Number(row.dataset.index)];
    row.setAttribute('aria-pressed', String(picked.has(entry.id)));
  }
}

function colorSwatch(color) {
  const swatch = document.createElement('span');
  swatch.className = 'series-swatch';
  swatch.style.backgroundColor = color;
  swatch.setAttribute('aria-hidden', 'true');
  return swatch;
}

function addName(entry, enabled = true) {
  const index = nextColor++;
  const color = lineColors[index] ?? 'hsl(' + ((index * 137.508) % 360).toFixed(4) + ' 70% 35%)';
  picked.set(entry.id, { name: entry.name, color, enabled });
}

function renderPicked() {
  const selectedList = byId('picked-list');
  const focused = selectedList.contains(document.activeElement) ? document.activeElement : null;
  const scrollTop = selectedList.scrollTop;
  const rows = document.createDocumentFragment();
  for (const [id, entry] of picked) {
    const row = document.createElement('li');
    const label = document.createElement('label');
    label.className = 'picked-name';
    label.dataset.legendSeries = id;
    const toggle = document.createElement('input');
    toggle.type = 'checkbox';
    toggle.checked = entry.enabled;
    toggle.dataset.enable = id;
    toggle.setAttribute('aria-label', 'Show ' + entry.name + ' on chart');
    const name = document.createElement('span');
    name.textContent = entry.name;
    label.append(toggle, colorSwatch(entry.color), name);
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'remove-name';
    remove.textContent = 'Remove';
    remove.setAttribute('aria-label', 'Remove ' + entry.name);
    remove.dataset.remove = id;
    row.append(label, remove);
    rows.append(row);
  }
  selectedList.replaceChildren(rows);
  selectedList.scrollTop = scrollTop;
  if (focused) {
    const selector = focused.dataset.enable === undefined
      ? '[data-remove="' + focused.dataset.remove + '"]'
      : '[data-enable="' + focused.dataset.enable + '"]';
    const nextFocus = selectedList.querySelector(selector) ??
      selectedList.querySelector('input') ?? list.querySelector('.row') ?? byId('search');
    nextFocus.focus({ preventScroll: true });
  }
}

function togglePicked(entry) {
  if (picked.has(entry.id)) picked.delete(entry.id);
  else addName(entry);
  renderPicked();
  updateRankingSelection();
  refreshChart();
}

function refreshChart() {
  const ids = [...picked].filter(([, entry]) => entry.enabled).map(([id]) => id);
  const request = ++seriesRequest;
  const trend = byId('trend');
  const status = byId('chart-status');
  byId('detail-title').textContent = ids.length === 1 ? picked.get(ids[0]).name : 'Name trends';
  byId('detail-sub').textContent = ids.length ? byId('sex').selectedOptions[0].textContent : '';
  byId('history').disabled = !ids.length;
  trend.setAttribute('aria-busy', String(ids.length > 0));
  if (ids.length) {
    worker.postMessage({ type: 'series', request, ids, sex: byId('sex').value });
    status.hidden = !trend.inert;
    status.textContent = 'Loading trends…';
  } else {
    yearSeries = [];
    chartYears = [];
    trend.inert = true;
    trend.classList.add('trend-concealed');
    status.hidden = false;
    status.textContent = picked.size
      ? 'Enable a selected name to show it on the chart.' : 'Choose names from the rankings to see their trends.';
  }
}

function svgElement(tag, attributes, content) {
  const element = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value);
  if (content !== undefined) element.textContent = content;
  return element;
}

function inspectYear(index) {
  const year = chartYears[index];
  if (year === undefined || chartGeometry.inspectedIndex === index) return;
  chartGeometry.inspectedIndex = index;
  inspectedYear = year;
  const { x, y, guide, lines } = chartGeometry;
  const inspect = byId('inspect');
  inspect.value = index;
  byId('point').textContent = year;
  guide.setAttribute('x1', x(year));
  guide.setAttribute('x2', x(year));

  const values = document.createDocumentFragment();
  const descriptions = [String(year)];
  for (const { id, entry, counts, marker } of lines) {
    const count = counts[index];
    marker.style.display = count ? '' : 'none';
    if (count) {
      marker.setAttribute('cx', x(year));
      marker.setAttribute('cy', y(count));
    }
    const value = document.createElement('li');
    value.dataset.legendSeries = id;
    const name = document.createElement('span');
    name.textContent = entry.name;
    const label = document.createElement('span');
    label.textContent = count ? format.format(count) : 'No published count';
    descriptions.push(entry.name + ' ' + label.textContent.toLowerCase());
    value.append(colorSwatch(entry.color), name, label);
    values.append(value);
  }
  byId('point-values').replaceChildren(values);
  inspect.setAttribute('aria-valuetext', descriptions.join(', '));
}

function renderChart() {
  if (!yearSeries.length) return;
  const from = Number(byId('from').value);
  const to = Number(byId('to').value);
  const full = byId('history').value === 'all';
  const start = full ? years[0] : from;
  const end = full ? years.at(-1) : to;
  chartYears = Array.from({ length: end - start + 1 }, (_, i) => start + i);
  const lines = yearSeries.map(([id, series]) => {
    const byYear = new Map(years.map((year, index) => [year, series[index]]));
    return { id, entry: picked.get(id), byYear, counts: chartYears.map(year => byYear.get(year) ?? 0) };
  });
  let peakYear = end;
  let peak = 0;
  for (const { counts } of lines) {
    for (const [index, count] of counts.entries()) {
      if (count > peak) {
        peak = count;
        peakYear = chartYears[index];
      }
    }
  }
  let total = 0;
  for (const { byYear } of lines) {
    for (const [year, count] of byYear) {
      if (year >= from && year <= to) total += count;
    }
  }
  byId('total').textContent = format.format(total);
  byId('peak').textContent = peak ? peakYear : '—';
  const trend = byId('trend');
  trend.setAttribute('aria-busy', 'false');
  trend.inert = false;
  trend.classList.remove('trend-concealed');
  byId('chart-status').hidden = true;

  const chart = byId('chart');
  chart.replaceChildren();
  chart.setAttribute('aria-label', 'Reported occurrences from ' + start + ' to ' + end + ' for ' +
    lines.map(({ entry }) => entry.name).join(', '));
  const x = year => end === start ? 290 : 44 + (year - start) / (end - start) * 483;
  const max = peak || 4;
  const unit = 10 ** Math.floor(Math.log10(max / 4));
  const step = Math.ceil(max / (4 * unit)) * unit;
  const y = count => 235 - 210 * count / (4 * step);
  chart.append(svgElement('title', {}, chart.getAttribute('aria-label')));

  for (let i = 0; i <= 4; i++) {
    const count = step * i;
    const position = y(count);
    chart.append(svgElement('line', { x1: 44, x2: 527, y1: position, y2: position, stroke: '#dce3d9' }));
    chart.append(svgElement('text', { x: 35, y: position + 5, 'text-anchor': 'end' }, short.format(count)));
  }
  const yearLabels = new Set(Array.from({ length: 5 }, (_, i) => Math.round(start + (end - start) * i / 4)));
  for (const year of yearLabels) {
    chart.append(svgElement('text', { x: x(year), y: 260, 'text-anchor': 'middle' }, year));
  }

  const guide = svgElement('line', { y1: 25, y2: 235, stroke: '#7a9d8e', 'stroke-dasharray': '4 4' });
  chart.append(guide);
  for (const [index, line] of lines.entries()) {
    drawSeries(chart, line, index, x, y);
  }
  for (const line of lines) {
    line.marker = svgElement('circle', { r: 5, fill: line.entry.color, stroke: 'white', 'stroke-width': 2 });
    chart.append(line.marker);
  }
  chartGeometry = { x, y, guide, lines };
  byId('inspect').min = 0;
  byId('inspect').max = chartYears.length - 1;
  byId('inspect').disabled = chartYears.length === 1;
  const yearToInspect = inspectedYear ?? peakYear;
  inspectYear(Math.max(0, Math.min(end, yearToInspect) - start));
}

function drawSeries(chart, { id, entry, counts }, index, x, y) {
  let path = '';
  const group = svgElement('g', { 'data-series': entry.name, 'data-series-id': id });
  for (const [i, count] of counts.entries()) {
    if (!count) continue;
    const cx = x(chartYears[i]);
    const cy = y(count);
    path += (counts[i - 1] ? 'L' : 'M') + cx + ',' + cy;
    if ((!counts[i - 1] && !counts[i + 1]) || counts.length <= 15) {
      group.append(svgElement('circle', { cx, cy, r: 3.2, fill: entry.color }));
    }
  }
  const line = svgElement('path', { d: path, fill: 'none', stroke: entry.color, 'stroke-width': 3, 'stroke-linejoin': 'round' });
  if (index > 0) line.setAttribute('stroke-dasharray', index % 2 ? '8 5' : '3 4');
  group.prepend(line);
  chart.append(group);
}

worker.onmessage = ({ data }) => {
  if (data.type === 'load') {
    years = data.years;
    for (const id of ['from', 'to']) byId(id).replaceChildren(...years.map(year => new Option(year, year)));
    byId('filters').hidden = false;
    byId('filters').disabled = false;
    byId('save-view').disabled = false;
    byId('restore-view').disabled = !readSavedView();
    byId('view-status').textContent = '';
    setImportBusy(false);
    byId('import-title').textContent = 'Load a different SSA data file';
    byId('loaded-file').textContent = pendingFileName;
    picked.clear();
    nextColor = 0;
    inspectedYear = undefined;
    sparklineRequest++;
    visibleSparklines = undefined;
    selectFirstResult = true;
    renderPicked();
    byId('coverage').textContent = 'U.S. Social Security Administration · ' + years[0] + '–' + years.at(-1);
    setStatus('');
    defaultFilters();
  } else if (data.type === 'resolve-names' && data.request === restoreRequest && pendingRestore) {
    finishRestore(data.entries);
  } else if (data.type === 'error' && data.operation === 'resolve-names' && data.request === restoreRequest) {
    pendingRestore = undefined;
    byId('restore-view').disabled = false;
    byId('save-view').disabled = false;
    byId('view-status').textContent = 'The saved view could not be restored.';
  } else if (data.type === 'rank' && data.request === rankRequest) {
    ranking = data.rows;
    rankRange = data.range;
    page = 0;
    list.scrollTop = 0;
    if (selectFirstResult && ranking.length) {
      addName(ranking[0]);
      selectFirstResult = false;
      refreshChart();
      renderPicked();
    }
    byId('summary').textContent = format.format(ranking.length) + ' names · ' + byId('from').value + '–' + byId('to').value;
    byId('results').hidden = false;
    byId('results').setAttribute('aria-busy', 'false');
    renderList();
  } else if (data.type === 'sparklines' && data.request === sparklineRequest) {
    visibleSparklines.series = new Map(data.series);
    renderSparklines();
  } else if (data.type === 'series' && data.request === seriesRequest) {
    yearSeries = data.series;
    renderChart();
  } else if (data.type === 'error' && (data.operation === 'load' ||
    (data.operation === 'sparklines' && data.request === sparklineRequest) ||
    (data.operation === 'rank' && data.request === rankRequest) ||
    (data.operation === 'series' && data.request === seriesRequest))) {
    byId('results').setAttribute('aria-busy', 'false');
    if (data.operation === 'load') {
      setImportBusy(false);
      byId('filters').disabled = !years.length;
    }
    if (data.operation === 'sparklines') visibleSparklines = undefined;
    if (data.operation === 'series') byId('trend').setAttribute('aria-busy', 'false');
    setStatus(data.message);
  }
};
worker.onerror = () => {
  byId('results').setAttribute('aria-busy', 'false');
  setImportBusy(false);
  setStatus('The data worker could not start. Try reloading the page in a current browser.');
};

function scheduleRanking() {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(refreshRanking, 130);
}

byId('search').addEventListener('input', scheduleRanking);
minFrequencyInput.addEventListener('input', () => {
  if (!minFrequencyInput.validity.valid) {
    minFrequencyInput.setAttribute('aria-invalid', 'true');
    return;
  }
  minFrequencyInput.removeAttribute('aria-invalid');
  minFrequency = minFrequencyInput.value === '' ? null : minFrequencyInput.valueAsNumber;
  scheduleRanking();
});
minFrequencyInput.addEventListener('change', () => minFrequencyInput.reportValidity());
maxFrequencyInput.addEventListener('input', () => {
  if (!maxFrequencyInput.validity.valid) {
    maxFrequencyInput.setAttribute('aria-invalid', 'true');
    return;
  }
  maxFrequencyInput.removeAttribute('aria-invalid');
  maxFrequency = maxFrequencyInput.value === '' ? null : maxFrequencyInput.valueAsNumber;
  scheduleRanking();
});
maxFrequencyInput.addEventListener('change', () => maxFrequencyInput.reportValidity());
for (const id of ['from', 'to', 'sex']) {
  byId(id).addEventListener('change', () => {
    if (Number(byId('from').value) > Number(byId('to').value)) {
      byId(id === 'from' ? 'to' : 'from').value = byId(id).value;
    }
    refreshRanking();
    refreshChart();
  });
}
byId('reset').addEventListener('click', defaultFilters);
byId('save-view').addEventListener('click', saveView);
byId('restore-view').addEventListener('click', restoreView);
byId('history').addEventListener('change', () => {
  if (byId('trend').getAttribute('aria-busy') !== 'true') renderChart();
});
byId('inspect').addEventListener('input', event => inspectYear(Number(event.target.value)));
for (const type of ['pointerover', 'pointerout']) {
  document.querySelector('.right-column').addEventListener(type, event => {
    const legend = event.target.closest('[data-legend-series]');
    if (!legend || legend.contains(event.relatedTarget)) return;
    const group = byId('chart').querySelector('[data-series-id="' + legend.dataset.legendSeries + '"]');
    group?.classList.toggle('series-highlight', type === 'pointerover');
  });
}
byId('chart').addEventListener('pointermove', event => {
  if (!chartYears.length) return;
  const rect = byId('chart').getBoundingClientRect();
  const position = (event.clientX - rect.left) / rect.width * 550;
  const index = Math.round((position - 44) / 483 * (chartYears.length - 1));
  inspectYear(Math.max(0, Math.min(index, chartYears.length - 1)));
});
list.addEventListener('click', event => {
  const row = event.target.closest('[data-index]');
  if (!row) return;
  togglePicked(ranking[Number(row.dataset.index)]);
});
byId('picked-list').addEventListener('change', event => {
  const toggle = event.target;
  if (toggle.dataset.enable === undefined) return;
  picked.get(Number(toggle.dataset.enable)).enabled = toggle.checked;
  refreshChart();
});
byId('picked-list').addEventListener('click', event => {
  const remove = event.target.closest('[data-remove]');
  if (!remove) return;
  picked.delete(Number(remove.dataset.remove));
  renderPicked();
  updateRankingSelection();
  refreshChart();
});
list.addEventListener('scroll', () => {
  if (byId('view').value !== 'scroll') return;
  cancelAnimationFrame(scrollFrame);
  scrollFrame = requestAnimationFrame(renderList);
});
byId('view').addEventListener('change', () => {
  page = 0;
  list.scrollTop = 0;
  renderList();
});
byId('prev').addEventListener('click', () => { page--; renderList(); });
byId('next').addEventListener('click', () => { page++; renderList(); });
byId('upload').addEventListener('change', event => {
  const file = event.target.files[0];
  if (!file) return;
  event.target.value = '';
  startLoad({ file, name: file.name });
});

byId('archive-form').addEventListener('submit', event => {
  event.preventDefault();
  const name = archiveSelect.value;
  if (name) startLoad({ url: 'data/' + encodeURIComponent(name), name });
});

function startLoad({ file, url, name }) {
  clearTimeout(searchTimer);
  rankRequest++;
  restoreRequest++;
  pendingRestore = undefined;
  byId('save-view').disabled = false;
  byId('restore-view').disabled = !readSavedView();
  byId('view-status').textContent = '';
  byId('filters').disabled = true;
  setImportBusy(true);
  pendingFileName = name;
  setStatus(file ? 'Reading the selected ZIP…' : 'Loading the selected dataset…');
  worker.postMessage({ type: 'load', file, url });
}

pageSizeControl.value = pageSize;
pageSizeControl.addEventListener('change', () => {
  pageSize = Number(pageSizeControl.value);
  page = 0;
  savePreference(pageSizeKey, pageSize);
});
sparklineControl.checked = showSparklines;
sparklineControl.addEventListener('change', () => {
  showSparklines = sparklineControl.checked;
  savePreference(sparklineKey, showSparklines);
});
window.addEventListener('hashchange', () => showPage(true));
showPage(false);
if (!localFile) offerServerArchives();
