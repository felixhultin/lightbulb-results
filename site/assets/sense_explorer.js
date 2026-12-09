(function (root) {
  "use strict";
  const cache = new Map();
  function hash(text) {
    let h = 2166136261;
    for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 16777619); }
    return h >>> 0;
  }
  function random(seed) {
    let state = seed >>> 0;
    return function () {
      state = (state + 0x6D2B79F5) >>> 0;
      let t = state; t = Math.imul(t ^ t >>> 15, t | 1);
      t ^= t + Math.imul(t ^ t >>> 7, t | 61);
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }
  function sample(indices, count, seed) {
    const result = indices.slice(), rng = random(seed);
    for (let i = result.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1)); [result[i], result[j]] = [result[j], result[i]];
    }
    return result.slice(0, count).sort((a, b) => a - b);
  }
  function selectGroups(data, settings) {
    const { bottom, top, mode, size, seed } = settings;
    if (!Number.isInteger(bottom) || !Number.isInteger(top) || bottom < 1 || top <= bottom) {
      throw new Error("Choose positive integer thresholds with top minimum greater than bottom maximum.");
    }
    if (!['all', 'balanced'].includes(mode)) throw new Error("Unknown selection mode.");
    if (mode === 'balanced' && (!Number.isInteger(size) || size < 1)) throw new Error("Sample size must be a positive integer.");
    const high = [], low = [];
    data.senses.forEach((s, i) => { if (s >= top) high.push(i); else if (s >= 1 && s <= bottom) low.push(i); });
    let selectedHigh = high, selectedLow = low;
    if (mode === 'balanced') {
      const count = Math.min(size, high.length, low.length);
      selectedHigh = sample(high, count, hash(data.key + '|' + seed + '|top'));
      selectedLow = sample(low, count, hash(data.key + '|' + seed + '|bottom'));
    }
    return { high: selectedHigh, low: selectedLow, availableHigh: high.length, availableLow: low.length };
  }
  function summarize(data, indices, model, variant, metric) {
    const count = indices.length, length = data.n.length;
    if (!count) return null;
    const stride = data.models.length * data.variants.length * data.metrics.length * length;
    const offset = ((model * data.variants.length + variant) * data.metrics.length + metric) * length;
    const means = new Float64Array(length), m2 = new Float64Array(length);
    indices.forEach((word, number) => {
      const start = word * stride + offset;
      for (let j = 0; j < length; j++) {
        const value = data.values[start + j], delta = value - means[j];
        means[j] += delta / (number + 1); m2[j] += delta * (value - means[j]);
      }
    });
    return { count, mean: Array.from(means), sd: Array.from(m2, value => count > 1 ? Math.sqrt(Math.max(0, value / (count - 1))) : NaN) };
  }
  function decode(payload) {
    const binary = root.atob(payload), bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    if (new Uint8Array(new Uint16Array([1]).buffer)[0] === 1) return new Float64Array(bytes.buffer);
    const view = new DataView(bytes.buffer), values = new Float64Array(bytes.length / 8);
    for (let i = 0; i < values.length; i++) values[i] = view.getFloat64(i * 8, true);
    return values;
  }
  const api = { hash, sample, selectGroups, summarize, decode };
  root.SenseExplorer = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof document === 'undefined') return;

  const $ = id => document.getElementById(id);
  if (!$('sense-config')) return;
  const config = JSON.parse($('sense-config').textContent);
  let active = null, last = null, loading = null;
  const escape = text => String(text).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const format = value => Number.isFinite(value) ? Number(value).toPrecision(5) : 'unavailable';
  function status(text, error) { $('sense-status').textContent = text; $('sense-status').classList.toggle('error', !!error); }
  function settings() {
    return { bottom: Number($('sense-bottom').value), top: Number($('sense-top').value),
      mode: $('sense-mode').value, size: Number($('sense-size').value), seed: $('sense-seed').value };
  }
  function options(element, values, label) {
    element.innerHTML = values.map(v => `<option value="${escape(v)}">${escape(label ? label(v) : v)}</option>`).join('');
  }
  function load() {
    const key = $('sense-corpus').value + '__' + $('sense-pos').value;
    active = key; $('sense-plots').replaceChildren(); last = null;
    if (cache.has(key)) { render(); return; }
    status('Loading word-level scores…');
    if (loading === key) return;
    loading = key;
    const entry = config.groups.find(g => g.key === key);
    if (!entry) { status('No complete paired data for this corpus and POS.', true); return; }
    const script = document.createElement('script'); script.src = entry.path;
    script.onerror = () => { loading = null; if (active === key) status('Could not load the score file. Keep the extracted website files together when viewing locally.', true); };
    window.PagesData.append(script);
  }
  api.register = (key, data) => {
    data.values = decode(data.values);
    const expected = data.targets.length * data.models.length * data.variants.length * data.metrics.length * data.n.length;
    if (data.values.length !== expected || data.targets.length !== data.senses.length) {
      status('Score file has inconsistent dimensions.', true); return;
    }
    cache.set(key, data); loading = null;
    if (active === key) render();
  };
  function chart(data, metric, variant, high, low, limits, showBand, labels) {
    const width = 600, height = 330, left = 70, right = 18, top = 35, bottom = 50;
    const x = value => left + (value - data.n[0]) / (data.n[data.n.length - 1] - data.n[0]) * (width - left - right);
    const y = value => top + (limits[1] - value) / (limits[1] - limits[0]) * (height - top - bottom);
    const card = document.createElement('section'); card.className = 'sense-chart';
    const title = `${data.variants[variant] === 'raw' ? 'Raw' : 'Standardized'} · ${config.metric_names[data.metrics[metric]]}`;
    let svg = `<svg viewBox="0 0 ${width} ${height}" data-axis-zoom="${JSON.stringify([data.n[0],data.n[data.n.length-1],limits[0],limits[1],left,right,top,bottom])}" role="img" aria-label="${escape(title)}"><rect width="${width}" height="${height}" fill="white"/><text x="${width / 2}" y="22" text-anchor="middle" class="chart-title">${escape(title)}</text>`;
    for (let i = 0; i <= 4; i++) {
      const value = limits[0] + (limits[1] - limits[0]) * i / 4;
      svg += `<line x1="${left}" x2="${width-right}" y1="${y(value)}" y2="${y(value)}" class="grid"/><text x="${left-8}" y="${y(value)+4}" text-anchor="end">${escape(Number(value.toPrecision(3)))}</text>`;
    }
    for (const value of [1, 20, 40, 60, 80, 100]) {
      svg += `<line x1="${x(value)}" x2="${x(value)}" y1="${top}" y2="${height-bottom}" class="grid"/><text x="${x(value)}" y="${height-bottom+20}" text-anchor="middle">${value}</text>`;
    }
    svg += `<path d="M${left},${top}V${height-bottom}H${width-right}" class="axis"/><text x="${width/2}" y="${height-9}" text-anchor="middle">Usages per sample (n)</text>`;
    for (const [series, color, dashed] of [[high, '#1688b5', false], [low, '#d88700', true]]) {
      if (showBand && series.count > 1) {
        const points = data.n.map((n, i) => `${x(n)},${y(series.mean[i]+series.sd[i])}`).concat(data.n.map((n, i) => `${x(n)},${y(series.mean[i]-series.sd[i])}`).reverse()).join(' ');
        svg += `<polygon points="${points}" fill="${color}" opacity=".14"/>`;
      }
      svg += `<polyline points="${data.n.map((n, i) => `${x(n)},${y(series.mean[i])}`).join(' ')}" fill="none" stroke="${color}" stroke-width="2" ${dashed ? 'stroke-dasharray="7 4"' : ''}/>`;
      svg += data.n.map((n, i) => `<circle cx="${x(n)}" cy="${y(series.mean[i])}" r="2" fill="${color}"/>`).join('');
    }
    svg += `<line class="hover-line" x1="${left}" x2="${left}" y1="${top}" y2="${height-bottom}" stroke="#526774" stroke-dasharray="3 3" visibility="hidden"/></svg>`;
    card.innerHTML = svg + '<p class="sense-hover">Hover over the plot for exact values.</p>';
    const graphic = card.querySelector('svg'), hoverLine = card.querySelector('.hover-line'), caption = card.querySelector('.sense-hover');
    graphic.addEventListener('mousemove', event => {
      const rect = graphic.getBoundingClientRect(), position = (event.clientX - rect.left) / rect.width * width;
      const j = graphic.axisZoom ? graphic.axisZoom.nearest(data.n,event) : data.n.reduce((best, n, i) => Math.abs(x(n) - position) < Math.abs(x(data.n[best]) - position) ? i : best, 0);
      if(j===null){hoverLine.setAttribute('visibility','hidden');caption.textContent='No sampled n in the displayed x range.';return;}
      const markerX=graphic.axisZoom?graphic.axisZoom.pixelX(data.n[j]):x(data.n[j]);
      hoverLine.setAttribute('x1', markerX); hoverLine.setAttribute('x2', markerX); hoverLine.setAttribute('visibility', 'visible');
      caption.textContent = `n=${data.n[j]} · ${labels.high}: ${format(high.mean[j])} (SD ${format(high.sd[j])}) · ${labels.low}: ${format(low.mean[j])} (SD ${format(low.sd[j])})`;
    });
    graphic.addEventListener('mouseleave', () => hoverLine.setAttribute('visibility', 'hidden'));
    return card;
  }
  function render() {
    const data = cache.get(active); if (!data) return;
    $('sense-plots').replaceChildren(); last = null;
    $('sense-counts').textContent = ''; $('sense-legend').textContent = ''; $('sense-words').replaceChildren();
    let groups, selected;
    try { selected = settings(); groups = selectGroups(data, selected); } catch (error) { status(error.message, true); return; }
    const isBalanced = selected.mode === 'balanced';
    $('sense-size').disabled = !isBalanced; $('sense-seed').disabled = !isBalanced;
    $('sense-counts').textContent = `Available: ${groups.availableHigh.toLocaleString()} top, ${groups.availableLow.toLocaleString()} bottom. Selected: ${groups.high.length.toLocaleString()} top, ${groups.low.length.toLocaleString()} bottom.`;
    if (!groups.high.length || !groups.low.length) { status('These thresholds do not produce two nonempty groups. Adjust the thresholds or choose another corpus/POS.', true); return; }
    const model = data.models.indexOf($('sense-model').value), showBand = $('sense-band').value === 'sd';
    const labels = { high: `Top: ≥${selected.top} senses`, low: `Bottom: ≤${selected.bottom} senses` };
    $('sense-legend').textContent = `Blue solid — ${labels.high}; orange dashed — ${labels.low}.`;
    status(`${data.corpus} · ${data.pos} · ${config.model_names[data.models[model]]} · ${isBalanced ? 'equal-size random sample without replacement' : 'all eligible words'}. Same selected words across both variants and every encoder.`);
    const all = [];
    for (let metric = 0; metric < data.metrics.length; metric++) {
      const series = data.variants.map((variant, vi) => ({ high: summarize(data, groups.high, model, vi, metric), low: summarize(data, groups.low, model, vi, metric) }));
      const extent = [];
      series.forEach(pair => [pair.high, pair.low].forEach(s => s.mean.forEach((v, i) => { const sd = showBand && s.count > 1 ? s.sd[i] : 0; extent.push(v-sd, v+sd); })));
      let minimum = Math.min(...extent), maximum = Math.max(...extent), pad = (maximum-minimum)*.06 || Math.max(Math.abs(maximum)*.06, .001);
      const limits = [minimum-pad, maximum+pad];
      for (let vi = 0; vi < data.variants.length; vi++) {
        $('sense-plots').appendChild(chart(data, metric, vi, series[vi].high, series[vi].low, limits, showBand, labels));
        for (const [name, indices] of [['top', groups.high], ['bottom', groups.low]]) {
          const s = series[vi][name === 'top' ? 'high' : 'low'];
          data.n.forEach((n, j) => all.push([data.corpus, data.pos, data.models[model], data.variants[vi], data.metrics[metric], name, n, s.mean[j], Number.isFinite(s.sd[j]) ? s.sd[j] : '', indices.length]));
        }
      }
    }
    last = { data, groups, selected, curves: all };
    $('sense-words').textContent = '';
    for (const [name, indices] of [['Top group', groups.high], ['Bottom group', groups.low]]) {
      const paragraph = document.createElement('p');
      paragraph.textContent = `${name}: ${indices.map(i => `${data.targets[i]} (${data.senses[i]})`).join(', ')}`;
      $('sense-words').appendChild(paragraph);
    }
  }
  function download(filename, rows) {
    const csv = rows.map(row => row.map(value => '"' + String(value).replace(/"/g, '""') + '"').join(',')).join('\r\n') + '\r\n';
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const anchor = document.createElement('a'); anchor.href = url; anchor.download = filename; anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  function updatePositions() {
    const positions = config.groups.filter(g => g.corpus === $('sense-corpus').value).map(g => g.pos);
    const old = $('sense-pos').value; options($('sense-pos'), positions);
    if (positions.includes(old)) $('sense-pos').value = old;
    else if (positions.includes('NOUN')) $('sense-pos').value = 'NOUN';
    load();
  }
  options($('sense-corpus'), [...new Set(config.groups.map(g => g.corpus))]);
  options($('sense-model'), config.models, model => config.model_names[model]);
  $('sense-corpus').onchange = updatePositions; $('sense-pos').onchange = load;
  for (const id of ['sense-model','sense-bottom','sense-top','sense-mode','sense-size','sense-seed','sense-band']) $(id).onchange = render;
  $('sense-reset').onclick = () => { $('sense-bottom').value = 3; $('sense-top').value = 8; $('sense-mode').value = 'balanced'; $('sense-size').value = 100; $('sense-seed').value = 42; $('sense-band').value = 'sd'; render(); };
  $('sense-download-words').onclick = () => {
    if (!last) return;
    const {data, groups, selected} = last, rows = [['corpus','pos','target','corpus_sense_count','group','bottom_max','top_min','selection','requested_size','seed']];
    for (const [name, indices] of [['top',groups.high],['bottom',groups.low]]) for (const i of indices) rows.push([data.corpus,data.pos,data.targets[i],data.senses[i],name,selected.bottom,selected.top,selected.mode,selected.mode === 'balanced' ? selected.size : '',selected.mode === 'balanced' ? selected.seed : '']);
    download('selected_sense_words.csv', rows);
  };
  $('sense-download-curves').onclick = () => {
    if (!last) return;
    const s = last.selected;
    download('selected_sense_curves.csv', [['corpus','pos','model','variant','metric','group','n','mean','across_word_sd','words','bottom_max','top_min','selection','requested_size','seed'], ...last.curves.map(row => row.concat([s.bottom,s.top,s.mode,s.mode === 'balanced' ? s.size : '',s.mode === 'balanced' ? s.seed : '']))]);
  };
  updatePositions();
})(typeof window !== 'undefined' ? window : globalThis);
