'use strict';

const byId = id => document.getElementById(id);
const format = new Intl.NumberFormat();
const short = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });
const localFile = location.protocol === 'file:';
const worker = createWorker();
const pageSizeControl = byId('page-size');
const pageSizeKey = 'name-atlas.page-size';
const picked = new Map();
const lineColors = ['#007457', '#3759b7', '#b03260', '#a45100', '#6843a4',
  '#007094', '#ae3724', '#536d10', '#8a367e', '#346270'];
let nextColor = 0;
let pageSize = readPageSize();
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
const list = byId('list');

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

function readPageSize() {
  try {
    const saved = localStorage.getItem(pageSizeKey);
    if ([...pageSizeControl.options].some(option => option.value === saved)) return Number(saved);
  } catch {
    // Storage can be unavailable for local pages or private browsing.
  }
  return Number(pageSizeControl.value);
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

function refreshRanking() {
  clearTimeout(searchTimer);
  if (!years.length) return;
  byId('results').setAttribute('aria-busy', 'true');
  worker.postMessage({
    type: 'rank', request: ++rankRequest, from: Number(byId('from').value), to: Number(byId('to').value),
    sex: byId('sex').value, search: byId('search').value.trim().toLowerCase(),
  });
}

function defaultFilters() {
  const lastYear = years.at(-1);
  byId('from').value = years.find(year => year >= lastYear - 9);
  byId('to').value = lastYear;
  byId('sex').value = 'all';
  byId('search').value = '';
  refreshRanking();
  refreshChart();
}

function rankButton(entry, index) {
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
  button.append(rank, name, value);
  return button;
}

function renderList() {
  const continuous = byId('view').value === 'scroll' && ranking.length > 0;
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
  for (let i = start; i < end; i++) fragment.append(rankButton(ranking[i], i));
  if (continuous) fragment.append(spacer(ranking.length - end));
  const focusedIndex = list.contains(document.activeElement) ? document.activeElement.dataset.index : undefined;
  list.replaceChildren(fragment);
  if (continuous) list.scrollTop = scrollTop;
  if (focusedIndex !== undefined) list.querySelector('[data-index="' + focusedIndex + '"]')?.focus({ preventScroll: true });

  const pages = Math.ceil(ranking.length / pageSize);
  byId('page').textContent = 'Page ' + format.format(page + 1) + ' of ' + format.format(pages);
  byId('prev').disabled = page === 0;
  byId('next').disabled = page + 1 === pages;
}

function colorSwatch(color) {
  const swatch = document.createElement('span');
  swatch.className = 'series-swatch';
  swatch.style.backgroundColor = color;
  swatch.setAttribute('aria-hidden', 'true');
  return swatch;
}

function addName(entry) {
  const index = nextColor++;
  const color = lineColors[index] ?? 'hsl(' + ((index * 137.508) % 360).toFixed(4) + ' 70% 35%)';
  picked.set(entry.id, { name: entry.name, color, enabled: true });
}

function renderPicked() {
  const selectedList = byId('picked-list');
  const focused = selectedList.contains(document.activeElement) ? document.activeElement : null;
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
  selectedList.hidden = picked.size === 0;
  byId('picked-summary').textContent = picked.size
    ? 'Check the names you want to show on the chart.'
    : 'Choose names from the rankings to see their trends.';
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
  renderList();
  refreshChart();
}

function refreshChart() {
  const ids = [...picked].filter(([, entry]) => entry.enabled).map(([id]) => id);
  const request = ++seriesRequest;
  yearSeries = [];
  chartYears = [];
  byId('detail-title').textContent = ids.length === 1 ? picked.get(ids[0]).name : 'Name trends';
  byId('detail-sub').textContent = ids.length ? byId('sex').selectedOptions[0].textContent : '';
  byId('history').disabled = !ids.length;
  byId('trend').hidden = true;
  byId('chart-status').hidden = false;
  byId('chart-status').textContent = ids.length
    ? 'Loading trends…'
    : picked.size ? 'Enable a selected name to show it on the chart.' : 'Choose names from the rankings to see their trends.';
  if (ids.length) worker.postMessage({ type: 'series', request, ids, sex: byId('sex').value });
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
  byId('metrics').hidden = lines.length !== 1;
  if (lines.length === 1) {
    let total = 0;
    for (const [year, count] of lines[0].byYear) {
      if (year >= from && year <= to) total += count;
    }
    byId('total').textContent = format.format(total);
    byId('peak').textContent = peak ? peakYear : '—';
  }
  byId('chart-status').hidden = true;
  byId('trend').hidden = false;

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
  inspectYear(peakYear - start);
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
    byId('upload').disabled = false;
    byId('import-title').textContent = 'Load a different SSA data file';
    byId('loaded-file').textContent = pendingFileName;
    picked.clear();
    nextColor = 0;
    selectFirstResult = true;
    renderPicked();
    byId('coverage').textContent = 'U.S. Social Security Administration · ' + years[0] + '–' + years.at(-1);
    setStatus('');
    defaultFilters();
  } else if (data.type === 'rank' && data.request === rankRequest) {
    ranking = data.rows;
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
  } else if (data.type === 'series' && data.request === seriesRequest) {
    yearSeries = data.series;
    renderChart();
  } else if (data.type === 'error' && (data.operation === 'load' ||
    (data.operation === 'rank' && data.request === rankRequest) ||
    (data.operation === 'series' && data.request === seriesRequest))) {
    byId('results').setAttribute('aria-busy', 'false');
    byId('upload').disabled = false;
    byId('filters').disabled = !years.length;
    setStatus(data.message);
  }
};
worker.onerror = () => {
  byId('results').setAttribute('aria-busy', 'false');
  byId('upload').disabled = false;
  setStatus('The data worker could not start. Try reloading the page in a current browser.');
};

byId('search').addEventListener('input', () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(refreshRanking, 130);
});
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
byId('history').addEventListener('change', renderChart);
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
  renderList();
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
  startLoad(file);
});

function startLoad(file) {
  clearTimeout(searchTimer);
  rankRequest++;
  byId('filters').disabled = true;
  byId('upload').disabled = true;
  pendingFileName = file.name;
  setStatus('Reading the selected ZIP…');
  worker.postMessage({ type: 'load', file });
}

pageSizeControl.value = pageSize;
pageSizeControl.addEventListener('change', () => {
  pageSize = Number(pageSizeControl.value);
  page = 0;
  let message = 'Saved for this browser.';
  try {
    localStorage.setItem(pageSizeKey, String(pageSize));
  } catch {
    message = 'Updated for this session.';
  }
  byId('settings-status').textContent = message;
});
window.addEventListener('hashchange', () => showPage(true));
showPage(false);
