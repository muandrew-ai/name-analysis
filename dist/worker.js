'use strict';

function startNameWorker() {
  let database;
  let cachedRanking;

  function zipEntries(buffer) {
    const view = new DataView(buffer);
    let end = view.byteLength - 22;
    const minimum = Math.max(0, end - 65535);
    while (end >= minimum && end >= 0 && (
      view.getUint32(end, true) !== 0x06054b50 ||
      end + 22 + view.getUint16(end + 20, true) !== view.byteLength
    )) end--;
    if (end < minimum || end < 0) throw new Error('Choose a valid SSA national ZIP file.');

    const entries = new Map();
    let offset = view.getUint32(end + 16, true);
    const count = view.getUint16(end + 10, true);
    const decoder = new TextDecoder();
    for (let i = 0; i < count; i++) {
      if (view.getUint32(offset, true) !== 0x02014b50) throw new Error('Invalid ZIP directory.');
      const nameLength = view.getUint16(offset + 28, true);
      const path = decoder.decode(new Uint8Array(buffer, offset + 46, nameLength));
      const match = /(?:^|\/)yob(\d{4})\.txt$/i.exec(path);
      if (match) {
        const year = Number(match[1]);
        if (entries.has(year)) throw new Error('The ZIP contains duplicate years.');
        const local = view.getUint32(offset + 42, true);
        if (view.getUint32(local, true) !== 0x04034b50) throw new Error('Invalid ZIP entry.');
        const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
        entries.set(year, {
          method: view.getUint16(offset + 10, true),
          data: new Uint8Array(buffer, start, view.getUint32(offset + 20, true)),
        });
      }
      offset += 46 + nameLength + view.getUint16(offset + 30, true) + view.getUint16(offset + 32, true);
    }
    if (!entries.size) throw new Error('The ZIP must contain national SSA yobYYYY.txt files.');
    return entries;
  }

  async function loadDatabase(buffer) {
    const names = [];
    const ids = new Map();
    const records = new Map();
    const entries = zipEntries(buffer);
    const years = [...entries.keys()].sort((a, b) => a - b);
    const decoder = new TextDecoder();
    for (const year of years) {
      const { data, method } = entries.get(year);
      let bytes = data;
      if (method === 8) {
        const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
        bytes = await new Response(stream).arrayBuffer();
      } else if (method !== 0) {
        throw new Error('The ZIP uses an unsupported compression method.');
      }
      const rows = [];
      for (const line of decoder.decode(bytes).split(/\r?\n/)) {
        if (!line) continue;
        const [name, sex, countText, extra] = line.split(',');
        const count = Number(countText);
        if (!name || !['M', 'F'].includes(sex) || !Number.isSafeInteger(count) || count < 5 || extra !== undefined) {
          throw new Error('Invalid SSA record in ' + year + '.');
        }
        const key = name.toLowerCase();
        if (!ids.has(key)) {
          ids.set(key, names.length);
          names.push({ label: name, key });
        }
        rows.push(ids.get(key), sex === 'F' ? count : -count);
      }
      if (!rows.length) throw new Error('No SSA records found for ' + year + '.');
      records.set(year, Int32Array.from(rows));
    }
    return { names, ids, records, years };
  }

  function matches(sex, signedCount) {
    return sex === 'all' || (sex === 'F' ? signedCount > 0 : signedCount < 0);
  }

  function rank(from, to, sex, search, maxFrequency, minFrequency) {
    const { names, records } = database;
    const key = [from, to, sex].join('/');
    if (cachedRanking?.key !== key) {
      const totals = new Float64Array(names.length);
      const annualCounts = new Float64Array(names.length);
      const seenInYear = new Int32Array(names.length);
      seenInYear.fill(-1);
      const peaks = new Float64Array(names.length);
      const minima = new Float64Array(names.length).fill(Infinity);
      const yearsSeen = new Uint32Array(names.length);
      for (const [year, rows] of records) {
        if (year < from || year > to) continue;
        const touched = [];
        for (let i = 0; i < rows.length; i += 2) {
          const count = rows[i + 1];
          if (!matches(sex, count)) continue;
          const id = rows[i];
          const occurrences = Math.abs(count);
          totals[id] += occurrences;
          if (seenInYear[id] !== year) {
            seenInYear[id] = year;
            annualCounts[id] = 0;
            touched.push(id);
          }
          annualCounts[id] += occurrences;
          peaks[id] = Math.max(peaks[id], annualCounts[id]);
        }
        for (const id of touched) {
          minima[id] = Math.min(minima[id], annualCounts[id]);
          yearsSeen[id]++;
        }
      }
      const ranking = [];
      for (let id = 0; id < totals.length; id++) {
        if (totals[id]) ranking.push({ id, name: names[id].label, count: totals[id] });
      }
      ranking.sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
      cachedRanking = { key, ranking, peaks, minima, yearsSeen };
    }
    if (!search && maxFrequency === null && minFrequency === null) return cachedRanking.ranking;
    return cachedRanking.ranking.filter(({ id }) =>
      (maxFrequency === null || cachedRanking.peaks[id] <= maxFrequency) &&
      (minFrequency === null || minFrequency === 0 ||
        (cachedRanking.yearsSeen[id] === to - from + 1 && cachedRanking.minima[id] >= minFrequency)) &&
      names[id].key.includes(search));
  }

  function series(ids, sex, start, end) {
    const chartYears = start === undefined ? database.years
      : Array.from({ length: end - start + 1 }, (_, index) => start + index);
    const result = new Map(ids.map(id => [id, new Float64Array(chartYears.length)]));
    for (const [index, year] of chartYears.entries()) {
      const rows = database.records.get(year);
      if (!rows) continue;
      for (let i = 0; i < rows.length; i += 2) {
        const counts = result.get(rows[i]);
        const count = rows[i + 1];
        if (counts && matches(sex, count)) counts[index] += Math.abs(count);
      }
    }
    return [...result];
  }

  async function readArchive({ file, url }) {
    if (file) return file.arrayBuffer();
    const response = await fetch(url);
    if (!response.ok) throw new Error('The selected dataset could not be loaded. Try another ZIP.');
    return response.arrayBuffer();
  }

  self.onmessage = async ({ data: input }) => {
    const { type, request } = input;
    try {
      if (type === 'load') {
        database = await loadDatabase(await readArchive(input));
        cachedRanking = undefined;
        self.postMessage({ type, years: database.years });
      } else if (type === 'rank') {
        const { from, to, sex, search, maxFrequency = null, minFrequency = null } = input;
        self.postMessage({ type, request, range: { from, to, sex }, rows: rank(from, to, sex, search, maxFrequency, minFrequency) });
      } else if (type === 'resolve-names') {
        const entries = [];
        for (const { name, enabled } of input.names) {
          const id = database.ids.get(name.toLowerCase());
          if (id !== undefined) entries.push({ id, name: database.names[id].label, enabled });
        }
        self.postMessage({ type, request, entries });
      } else if (type === 'series' || type === 'sparklines') {
        self.postMessage({ type, request, series: series(input.ids, input.sex, input.from, input.to) });
      }
    } catch (error) {
      self.postMessage({ type: 'error', operation: type, request, message: error.message });
    }
  };
}

if (typeof document === 'undefined') startNameWorker();
