import { SAMPLE_STREAMS, analyzeStream, buildReport } from './engine.js';
import { preparePreview } from './preview.js';

const els = {
  sample: document.querySelector('#sample-select'),
  description: document.querySelector('#sample-description'),
  input: document.querySelector('#chunk-input'),
  load: document.querySelector('#load-button'),
  run: document.querySelector('#run-button'),
  speed: document.querySelector('#speed-select'),
  copy: document.querySelector('#copy-report'),
  stats: document.querySelector('#stats'),
  status: document.querySelector('#status'),
  timeline: document.querySelector('#timeline'),
  frame: document.querySelector('#preview-frame'),
  previewEmpty: document.querySelector('#preview-empty'),
  stepLabel: document.querySelector('#step-label'),
  diagnostics: document.querySelector('#diagnostics-list'),
  count: document.querySelector('#diagnostic-count'),
  filters: [...document.querySelectorAll('.filter')],
};

const state = {
  sampleId: SAMPLE_STREAMS[0].id,
  analysis: null,
  report: '',
  filter: 'all',
  activeChunk: null,
  running: false,
  runId: 0,
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function setStatus(text, kind = '') {
  els.status.textContent = text;
  els.status.className = `status${kind ? ` ${kind}` : ''}`;
}

function parseChunks() {
  let parsed;
  try {
    parsed = JSON.parse(els.input.value);
  } catch (error) {
    throw new Error(`Chunk script is not valid JSON: ${error.message}`);
  }
  if (!Array.isArray(parsed) || parsed.length === 0) {
    throw new Error('Chunk script must be a non-empty array.');
  }
  for (const [index, chunk] of parsed.entries()) {
    if (typeof chunk?.html !== 'string') throw new Error(`Chunk ${index + 1} is missing an html string.`);
    if (!Number.isFinite(Number(chunk.at)) || Number(chunk.at) < 0) throw new Error(`Chunk ${index + 1} needs a non-negative at value.`);
  }
  return parsed
    .map((chunk, index) => ({ at: Number(chunk.at), html: chunk.html, index }))
    .sort((a, b) => a.at - b.at || a.index - b.index);
}

function loadSample(id, { focus = false } = {}) {
  const sample = SAMPLE_STREAMS.find((item) => item.id === id) || SAMPLE_STREAMS[0];
  state.sampleId = sample.id;
  els.sample.value = sample.id;
  els.input.value = JSON.stringify(sample.chunks, null, 2);
  els.description.textContent = sample.description;
  if (focus) els.input.focus();
}

function renderStats(analysis) {
  const values = [
    [String(analysis.chunks.length), 'chunks'],
    [analysis.shellAt === null ? '—' : `${analysis.shellAt} ms`, 'shell'],
    [analysis.firstContentAt === null ? '—' : `${analysis.firstContentAt} ms`, 'first text'],
    [`${(analysis.totalBytes / 1024).toFixed(1)}`, 'KB'],
  ];
  els.stats.innerHTML = '';
  for (const [value, label] of values) {
    const span = document.createElement('span');
    const strong = document.createElement('strong');
    strong.textContent = value;
    span.append(strong, document.createTextNode(` ${label}`));
    els.stats.append(span);
  }
}

function chunkKind(analysis, index) {
  const tokens = analysis.tokens.filter((token) => token.chunk === index);
  if (!tokens.length) return 'empty';
  if (tokens.some((token) => token.type === 'start' && token.name === 'body')) return 'shell';
  if (tokens.some((token) => token.type === 'end' && token.name === 'head')) return 'shell';
  if (tokens.some((token) => token.type === 'end' && (token.name === 'html' || token.name === 'body'))) return 'close';
  if (tokens.some((token) => token.type === 'text' && /\S/.test(token.value))) return 'text';
  return '';
}

function renderTimeline(analysis) {
  els.timeline.innerHTML = '';
  if (!analysis.chunks.length) {
    const empty = document.createElement('div');
    empty.className = 'empty-timeline';
    empty.textContent = 'Load a stream to see its chunk timeline.';
    els.timeline.append(empty);
    return;
  }
  const duration = Math.max(1, analysis.duration);
  const maxBytes = Math.max(1, ...analysis.chunks.map((chunk) => chunk.bytes));
  for (const [index, chunk] of analysis.chunks.entries()) {
    const row = document.createElement('button');
    row.type = 'button';
    row.className = 'chunk-row';
    row.dataset.index = String(index);
    if (state.activeChunk === index) row.classList.add('active');
    row.setAttribute('aria-label', `Show preview through chunk ${index + 1}, arriving at ${chunk.at} milliseconds`);

    const label = document.createElement('span');
    label.className = 'chunk-index';
    label.textContent = `#${index + 1}`;

    const time = document.createElement('span');
    time.className = 'chunk-time';
    time.textContent = `${chunk.at} ms`;

    const track = document.createElement('span');
    track.className = 'track';
    const bar = document.createElement('span');
    bar.className = `bar ${chunkKind(analysis, index)}`;
    bar.style.left = `${(chunk.at / duration) * 94}%`;
    bar.style.width = `${Math.max(2, (chunk.bytes / maxBytes) * 16)}%`;
    track.append(bar);
    if (chunk.gap > 300) {
      const gap = document.createElement('span');
      gap.className = 'gap-marker';
      gap.style.left = `${(chunk.at / duration) * 94}%`;
      gap.title = `${chunk.gap} ms gap`;
      track.append(gap);
    }
    if (index === 0) {
      const axis = document.createElement('span');
      axis.className = 'axis-label';
      axis.style.left = '0%';
      track.append(axis);
    }

    const bytes = document.createElement('span');
    bytes.className = 'chunk-bytes';
    bytes.textContent = `${chunk.bytes} B`;

    row.append(label, time, track, bytes);
    row.addEventListener('click', () => {
      if (state.running) return;
      state.activeChunk = index;
      renderTimeline(analysis);
      showPreviewThrough(index, { label: `Chunk ${index + 1} of ${analysis.chunks.length}` });
    });
    els.timeline.append(row);
  }
  const scale = document.createElement('div');
  scale.className = 'timeline-scale';
  const start = document.createElement('span');
  start.textContent = '0 ms';
  const mid = document.createElement('span');
  mid.textContent = `${Math.round(duration / 2)} ms`;
  const end = document.createElement('span');
  end.textContent = `${duration} ms`;
  scale.append(start, mid, end);
  els.timeline.append(scale);
}

function renderDiagnostics() {
  const all = state.analysis?.diagnostics || [];
  const filtered = state.filter === 'all' ? all : all.filter((item) => item.severity === state.filter);
  els.count.textContent = String(all.length);
  els.diagnostics.innerHTML = '';
  if (!filtered.length) {
    const empty = document.createElement('div');
    empty.className = 'empty-diagnostics';
    const p = document.createElement('p');
    p.textContent = all.length ? `No ${state.filter} findings.` : 'No findings. The stream has no obvious delivery-level problem.';
    empty.append(p);
    els.diagnostics.append(empty);
    return;
  }
  for (const item of filtered) {
    const card = document.createElement('div');
    card.className = `diagnostic ${item.severity}`;
    const bar = document.createElement('span');
    bar.className = 'bar';
    bar.setAttribute('aria-hidden', 'true');
    const body = document.createElement('div');
    body.className = 'body';
    const meta = document.createElement('div');
    meta.className = 'meta';
    const code = document.createElement('span');
    code.className = 'code';
    code.textContent = item.code;
    const severity = document.createElement('span');
    severity.className = 'severity';
    severity.textContent = item.severity;
    meta.append(code, severity);
    const title = document.createElement('h3');
    title.textContent = item.title || item.code;
    const message = document.createElement('p');
    message.textContent = item.message || item.help || '';
    body.append(meta, title, message);
    card.append(bar, body);
    els.diagnostics.append(card);
  }
}

function updateFrame(html, label) {
  const prepared = preparePreview(html);
  els.previewEmpty.hidden = true;
  els.stepLabel.textContent = label;
  const loaded = new Promise((resolve) => {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      resolve();
    };
    els.frame.addEventListener('load', done, { once: true });
    setTimeout(done, 1500);
  });
  els.frame.srcdoc = prepared.html;
  return { prepared, loaded };
}

function showPreviewThrough(index, options = {}) {
  const chunks = parseChunks();
  const html = chunks.slice(0, index + 1).map((chunk) => chunk.html).join('');
  updateFrame(html, options.label || `Chunk ${index + 1} of ${chunks.length}`);
}

async function analyze(options = {}) {
  try {
    const chunks = parseChunks();
    const analysis = analyzeStream(chunks);
    state.analysis = analysis;
    state.report = buildReport(analysis);
    state.activeChunk = chunks.length - 1;
    renderStats(analysis);
    renderTimeline(analysis);
    renderDiagnostics();
    if (options.preview !== false) {
      updateFrame(analysis.html, `Full stream · ${chunks.length} chunks`);
    }
    setStatus(`Analyzed ${chunks.length} chunk${chunks.length === 1 ? '' : 's'} · ${analysis.counts.error} errors · ${analysis.counts.warning} warnings`);
    return analysis;
  } catch (error) {
    state.analysis = null;
    state.report = '';
    els.stats.innerHTML = '';
    els.timeline.innerHTML = '';
    els.diagnostics.innerHTML = '';
    els.count.textContent = '0';
    els.stepLabel.textContent = 'Full stream';
    setStatus(error.message, 'error');
    return null;
  }
}

async function runReplay() {
  if (state.running) return;
  let chunks;
  try {
    chunks = parseChunks();
  } catch (error) {
    setStatus(error.message, 'error');
    return;
  }
  const analysis = await analyze({ preview: false });
  if (!analysis) return;
  state.running = true;
  state.runId += 1;
  const runId = state.runId;
  const speed = Number(els.speed.value) || 1;
  els.run.disabled = true;
  els.previewEmpty.hidden = true;
  const initial = updateFrame('<!doctype html><html><head><meta charset="utf-8"></head><body></body></html>', 'Starting replay');
  await initial.loaded;
  let accumulated = '';
  let firstVisible = null;
  let lastHeight = 0;
  let shifts = 0;
  let previousAt = 0;

  for (const [index, chunk] of chunks.entries()) {
    if (runId !== state.runId) break;
    const delay = index === 0 ? 20 : Math.min(1600, Math.max(20, (chunk.at - previousAt) / speed));
    previousAt = chunk.at;
    await sleep(delay);
    accumulated += chunk.html;
    state.activeChunk = index;
    renderTimeline(analysis);
    const step = updateFrame(accumulated, `Chunk ${index + 1} of ${chunks.length} · ${chunk.at} ms`);
    await step.loaded;
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    let height = 0;
    try {
      const doc = els.frame.contentDocument;
      const text = doc?.body?.innerText?.trim() || '';
      height = doc?.body?.scrollHeight || 0;
      if (firstVisible === null && text.length > 0) firstVisible = chunk.at;
    } catch {
      // A frame can be unavailable during navigation; the replay continues.
    }
    if (firstVisible !== null && lastHeight > 0 && Math.abs(height - lastHeight) > 8) shifts += 1;
    lastHeight = height || lastHeight;
    setStatus(`Replaying chunk ${index + 1}/${chunks.length} · ${chunk.at} ms`, 'busy');
  }

  if (runId !== state.runId) return;
  state.running = false;
  els.run.disabled = false;
  renderTimeline(analysis);
  setStatus(`Replay complete · ${chunks.length} chunks · first text ${firstVisible === null ? 'not detected' : `${firstVisible} ms`} · ${shifts} height change${shifts === 1 ? '' : 's'}`);
}

function openReport() {
  if (!state.report) {
    setStatus('Analyze a stream before copying a report.', 'error');
    return;
  }
  navigator.clipboard?.writeText(state.report).then(() => {
    setStatus('Report copied as Markdown.');
  }).catch(() => {
    const blob = new Blob([state.report], { type: 'text/markdown' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'shellfirst-report.md';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setStatus('Clipboard blocked; downloaded the report.');
  });
}

for (const sample of SAMPLE_STREAMS) {
  const option = document.createElement('option');
  option.value = sample.id;
  option.textContent = sample.name;
  els.sample.append(option);
}

els.sample.addEventListener('change', () => {
  state.runId += 1;
  state.running = false;
  els.run.disabled = false;
  loadSample(els.sample.value);
  analyze();
});
els.load.addEventListener('click', () => {
  state.runId += 1;
  state.running = false;
  els.run.disabled = false;
  loadSample(state.sampleId);
  analyze();
});
els.input.addEventListener('input', () => {
  state.sampleId = null;
  analyze();
});
els.run.addEventListener('click', runReplay);
els.copy.addEventListener('click', openReport);
els.speed.addEventListener('change', () => {
  if (!state.running) setStatus(`Replay speed set to ${els.speed.value}×.`);
});
for (const filter of els.filters) {
  filter.addEventListener('click', () => {
    state.filter = filter.dataset.filter;
    for (const button of els.filters) {
      const active = button === filter;
      button.classList.toggle('active', active);
      button.setAttribute('aria-pressed', String(active));
    }
    renderDiagnostics();
  });
}
document.addEventListener('keydown', (event) => {
  if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
    event.preventDefault();
    runReplay();
  }
});

loadSample(SAMPLE_STREAMS[0].id);
analyze();
window.__shellfirst = { analyze, runReplay, state };
