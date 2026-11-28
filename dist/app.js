'use strict';

const byId = id => document.getElementById(id);
const format = new Intl.NumberFormat();
const short = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });
const localFile = location.protocol === 'file:';
const worker = createWorker();
const pageSize = 10;
let years = [];
let ranking = [];
let selection;
let yearSeries = [];
let chartPoints = [];
let chartGeometry;
let page = 0;
let rankRequest = 0;
let seriesRequest = 0;
let searchTimer;
let scrollFrame;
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

function loadLocalArchive() {
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'names-data.js';
    script.onload = () => {
      const archive = globalThis.ssaArchiveBase64;
      delete globalThis.ssaArchiveBase64;
      script.remove();
      if (archive) resolve(archive);
      else reject(new Error('The bundled data is missing.'));
    };
    script.onerror = () => {
      script.remove();
      reject(new Error('Keep names-data.js beside index.html, or load an SSA ZIP.'));
    };
    document.head.append(script);
  });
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
}

function rankButton(entry, index) {
  const button = document.createElement('button');
  button.className = 'row';
  button.dataset.index = index;
  button.setAttribute('aria-pressed', String(entry.id === selection?.id));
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

function selectName(entry) {
  selection = entry;
  yearSeries = [];
  byId('detail-title').textContent = entry?.name ?? 'Select a name';
  byId('detail-sub').textContent = entry ? byId('sex').selectedOptions[0].textContent : '';
  byId('history').disabled = !entry;
  byId('trend').hidden = true;
  if (entry) worker.postMessage({ type: 'series', request: ++seriesRequest, id: entry.id, sex: byId('sex').value });
  else seriesRequest++;
}

function svgElement(tag, attributes, content) {
  const element = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value);
  if (content !== undefined) element.textContent = content;
  return element;
}

function inspectYear(index) {
  const point = chartPoints[index];
  if (!point) return;
  const [year, count] = point;
  const { x, y, marker, guide } = chartGeometry;
  byId('inspect').value = index;
  byId('inspect').setAttribute('aria-valuetext', year + ', ' + (count === null ? 'no published count' : format.format(count)));
  byId('point').textContent = year + ' · ' + (count === null ? 'No published count' : format.format(count) + ' occurrences');
  guide.setAttribute('x1', x(year));
  guide.setAttribute('x2', x(year));
  marker.style.display = count === null ? 'none' : '';
  if (count !== null) {
    marker.setAttribute('cx', x(year));
    marker.setAttribute('cy', y(count));
  }
}

function renderChart() {
  if (!selection || !yearSeries.length) return;
  const from = Number(byId('from').value);
  const to = Number(byId('to').value);
  const full = byId('history').value === 'all';
  const start = full ? years[0] : from;
  const end = full ? years.at(-1) : to;
  const byYear = new Map(yearSeries);
  chartPoints = Array.from({ length: end - start + 1 }, (_, i) => [start + i, byYear.get(start + i) ?? null]);
  const peak = chartPoints.reduce((best, point) => point[1] > best[1] ? point : best, [null, 0]);
  byId('total').textContent = format.format(selection.count);
  byId('peak').textContent = peak[0] ?? '—';
  byId('trend').hidden = false;
  const chart = byId('chart');
  chart.replaceChildren();
  chart.setAttribute('aria-label', selection.name + ' reported occurrences by year, ' + start + ' to ' + end);
  const x = year => end === start ? 290 : 44 + (year - start) / (end - start) * 483;
  const max = peak[1] || 1;
  const unit = 10 ** Math.floor(Math.log10(max / 4));
  const step = Math.ceil(max / (4 * unit)) * unit;
  const ceiling = 4 * step;
  const y = count => 235 - 210 * count / ceiling;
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

  let path = '';
  let connected = false;
  for (const [year, count] of chartPoints) {
    if (count === null) {
      connected = false;
      continue;
    }
    path += (connected ? 'L' : 'M') + x(year) + ',' + y(count);
    connected = true;
  }
  chart.append(svgElement('path', { d: path, fill: 'none', stroke: '#007457', 'stroke-width': 3, 'stroke-linejoin': 'round' }));
  for (const [i, [year, count]] of chartPoints.entries()) {
    if (count === null) continue;
    const isolated = chartPoints[i - 1]?.[1] == null && chartPoints[i + 1]?.[1] == null;
    if (isolated || chartPoints.length <= 15) {
      chart.append(svgElement('circle', { cx: x(year), cy: y(count), r: 3.2, fill: '#007457' }));
    }
  }
  const guide = svgElement('line', { y1: 25, y2: 235, stroke: '#7a9d8e', 'stroke-dasharray': '4 4' });
  const marker = svgElement('circle', { r: 5, fill: '#007457', stroke: 'white', 'stroke-width': 2 });
  chart.append(guide, marker);
  chartGeometry = { x, y, guide, marker };
  byId('inspect').min = 0;
  byId('inspect').max = chartPoints.length - 1;
  byId('inspect').disabled = chartPoints.length === 1;
  inspectYear((peak[0] ?? end) - start);
}

worker.onmessage = ({ data }) => {
  if (data.type === 'load') {
    years = data.years;
    for (const id of ['from', 'to']) byId(id).replaceChildren(...years.map(year => new Option(year, year)));
    byId('filters').disabled = false;
    byId('upload').disabled = false;
    selection = undefined;
    byId('coverage').textContent = 'U.S. Social Security Administration · ' + years[0] + '–' + years.at(-1);
    setStatus('');
    defaultFilters();
  } else if (data.type === 'rank' && data.request === rankRequest) {
    ranking = data.rows;
    page = 0;
    list.scrollTop = 0;
    selectName(ranking.find(entry => entry.id === selection?.id) ?? ranking[0]);
    byId('summary').textContent = format.format(ranking.length) + ' names · ' + byId('from').value + '–' + byId('to').value;
    byId('results').hidden = false;
    byId('results').setAttribute('aria-busy', 'false');
    renderList();
  } else if (data.type === 'series' && data.request === seriesRequest) {
    yearSeries = data.points;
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
  });
}
byId('reset').addEventListener('click', defaultFilters);
byId('history').addEventListener('change', renderChart);
byId('inspect').addEventListener('input', event => inspectYear(Number(event.target.value)));
byId('chart').addEventListener('pointermove', event => {
  if (!chartPoints.length) return;
  const rect = byId('chart').getBoundingClientRect();
  const position = (event.clientX - rect.left) / rect.width * 550;
  const index = Math.round((position - 44) / 483 * (chartPoints.length - 1));
  inspectYear(Math.max(0, Math.min(index, chartPoints.length - 1)));
});
list.addEventListener('click', event => {
  const row = event.target.closest('[data-index]');
  if (!row) return;
  selectName(ranking[Number(row.dataset.index)]);
  list.querySelector('[aria-pressed=true]')?.setAttribute('aria-pressed', 'false');
  row.setAttribute('aria-pressed', 'true');
  if (matchMedia('(max-width: 735px)').matches) byId('detail-title').scrollIntoView({ block: 'start' });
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

async function startLoad(file) {
  clearTimeout(searchTimer);
  rankRequest++;
  byId('filters').disabled = true;
  byId('upload').disabled = true;
  setStatus(file ? 'Reading the selected ZIP…' : 'Loading SSA name data…');
  try {
    const archive = localFile && !file ? await loadLocalArchive() : undefined;
    worker.postMessage({ type: 'load', file, archive });
  } catch (error) {
    byId('upload').disabled = false;
    setStatus(error.message);
  }
}
startLoad();
