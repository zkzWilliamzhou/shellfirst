/**
 * Shellfirst engine — streaming HTML chunk analysis.
 *
 * The engine is DOM-free. It tokenizes the concatenated stream, maps every
 * token back to the chunk that delivered it, and reports delivery-level
 * problems that a finished page cannot show.
 */

const VOID_ELEMENTS = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta',
  'param', 'source', 'track', 'wbr',
]);

const RAW_TEXT = new Set(['script', 'style', 'textarea', 'title', 'xmp', 'iframe', 'noembed', 'noframes']);

const RULE_CATALOG = {
  NO_DOCTYPE: { severity: 'warning', title: 'Stream has no doctype', help: 'Without a doctype, the browser uses quirks mode. Send it in the first chunk.' },
  LATE_DOCTYPE: { severity: 'warning', title: 'Doctype arrives late', help: 'The doctype must be at the start of the stream to select standards mode reliably.' },
  NO_SHELL_BOUNDARY: { severity: 'warning', title: 'No shell boundary found', help: 'No </head> or <body> token was found, so the shell completion time cannot be measured.' },
  SHELL_LATE: { severity: 'warning', title: 'Shell arrives late', help: 'The document shell is not complete within 250 ms. The browser has little to paint before then.' },
  FIRST_CONTENT_LATE: { severity: 'warning', title: 'First content arrives late', help: 'No visible text arrives within 500 ms. Check the server, the shell, and the first data dependency.' },
  CONTENT_BEFORE_SHELL: { severity: 'warning', title: 'Content arrives before the shell closes', help: 'Visible text appears before the shell boundary. This often means the document is being assembled in the wrong order.' },
  LONG_GAP: { severity: 'warning', title: 'Long gap between chunks', help: 'A gap over 300 ms leaves the browser idle. Check whether a data dependency or proxy buffering is holding the stream.' },
  LARGE_CHUNK: { severity: 'info', title: 'Large chunk', help: 'A chunk over 16 KB can delay the first useful paint and makes the timeline harder to reason about.' },
  EMPTY_CHUNK: { severity: 'info', title: 'Empty chunk', help: 'An empty chunk adds a timeline event but no bytes.' },
  NON_MONOTONIC_TIMING: { severity: 'warning', title: 'Chunk timestamps go backwards', help: 'The timeline is sorted for replay, but the recorded arrival times are inconsistent.' },
  NO_STREAMING: { severity: 'info', title: 'Only one chunk', help: 'A single chunk cannot demonstrate streaming. Split the document to see the delivery timeline.' },
  UNCLOSED_TAG: { severity: 'error', title: 'Unclosed element in the stream', help: 'The stream ended before this element closed. The browser may recover, but the intended document is incomplete.' },
  STREAM_ENDED_EARLY: { severity: 'error', title: 'Stream ended early', help: 'The final document is missing closing structure. Check the server error path and the last chunk.' },
  ORPHAN_END_TAG: { severity: 'warning', title: 'Closing tag has no matching open', help: 'The parser will ignore or reparent this close tag.' },
  MISMATCHED_END_TAG: { severity: 'warning', title: 'Mismatched closing tag', help: 'The close tag does not match the current open element. The browser will recover in a way you may not expect.' },
  BLOCKING_SCRIPT: { severity: 'warning', title: 'Script in the stream', help: 'A parser-blocking script can stop the stream from being parsed until it loads and executes.' },
  BLOCKING_STYLESHEET: { severity: 'warning', title: 'Stylesheet in the stream', help: 'A stylesheet can block rendering of later content. Check whether it is needed for the shell.' },
  REMOTE_RESOURCE: { severity: 'info', title: 'Remote resource referenced', help: 'The preview blocks remote resources. In production, this request competes with the stream.' },
  DUPLICATE_ATTRIBUTE: { severity: 'warning', title: 'Duplicate attribute', help: 'The browser keeps the first value; later values are ignored.' },
  BODY_NEVER_CLOSES: { severity: 'warning', title: 'Body never closes', help: 'The stream ends without </body>. The browser will close it implicitly, but the producer should be explicit.' },
  HTML_AFTER_CLOSE: { severity: 'info', title: 'Markup after </html>', help: 'The stream continues after the document close tag. Check the producer for a duplicated tail.' },
  SHELL_FIRST: { severity: 'info', title: 'Shell-first delivery', help: 'The shell completes before visible content arrives. This is the intended streaming pattern.' },
  CHUNK_COUNT: { severity: 'info', title: 'Chunk count', help: 'The number of chunks in the recorded stream.' },
  STREAM_BYTES: { severity: 'info', title: 'Stream size', help: 'The total encoded size of all chunks.' },
  SHELL_COMPLETE: { severity: 'info', title: 'Shell completion', help: 'The time at which the first shell boundary arrived.' },
  FIRST_CONTENT: { severity: 'info', title: 'First visible text', help: 'The first chunk that contains non-whitespace text outside the head.' },
  RESOURCE_IN_SHELL: { severity: 'info', title: 'Resource requested by the shell', help: 'A resource reference in the first chunk competes with the shell paint.' },
};

export const SAMPLE_STREAMS = [
  {
    id: 'good',
    name: 'Shell first, data later',
    description: 'A skeleton shell lands immediately, then two content regions stream in.',
    chunks: [
      { at: 0, html: '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Orders</title><style>body{font:16px/1.5 system-ui;margin:0;padding:32px;color:#17211b}.shell{max-width:720px;margin:auto}.bar{height:14px;background:#e3e8e2;border-radius:4px;margin:10px 0}.bar.wide{width:80%}.bar.mid{width:55%}</style></head><body><main class="shell"><h1>Orders</h1><div class="bar wide"></div><div class="bar mid"></div>' },
      { at: 120, html: '<section><h2>Today</h2><p>128 orders are ready to pick.</p></section>' },
      { at: 420, html: '<section><h2>Exceptions</h2><p>3 orders need a manual address check.</p></section>' },
      { at: 760, html: '</main></body></html>' },
    ],
  },
  {
    id: 'slow-shell',
    name: 'Slow shell',
    description: 'The head and opening body are split across a long gap before any content.',
    chunks: [
      { at: 0, html: '<!doctype html><html><head><title>Report</title>' },
      { at: 700, html: '<style>body{font:16px/1.5 Georgia,serif;max-width:36rem;margin:4rem auto;padding:0 1rem}</style></head><body>' },
      { at: 900, html: '<h1>Quarterly report</h1><p>Revenue grew, but the margin story is more interesting.</p></body></html>' },
    ],
  },
  {
    id: 'blocked',
    name: 'Blocked by resources',
    description: 'The shell pulls a stylesheet and a script before the first content.',
    chunks: [
      { at: 0, html: '<!doctype html><html><head><link rel="stylesheet" href="https://cdn.example.com/app.css"><script src="https://cdn.example.com/app.js"></script></head><body>' },
      { at: 180, html: '<h1>Dashboard</h1><p>The first paint waits on both requests.</p></body></html>' },
    ],
  },
  {
    id: 'truncated',
    name: 'Truncated stream',
    description: 'A server error cuts the stream inside a table and leaves the document open.',
    chunks: [
      { at: 0, html: '<!doctype html><html><head><title>Stock</title></head><body><h1>Stock</h1><table><thead><tr><th>Item</th><th>Qty</th></tr></thead><tbody><tr><td>Oak shelf</td><td>12</td></tr>' },
      { at: 90, html: '<tr><td>Steel bracket</td><td>24</td></tr>' },
    ],
  },
  {
    id: 'one-chunk',
    name: 'One big chunk',
    description: 'A complete document delivered in a single write. Useful as a baseline.',
    chunks: [
      { at: 0, html: '<!doctype html><html><head><title>One shot</title><style>body{font:16px/1.5 system-ui;padding:2rem}</style></head><body><h1>One shot</h1><p>Everything arrives at once, so there is no shell-first win to measure.</p></body></html>' },
    ],
  },
];

export function diagnostic(code, fields = {}) {
  const rule = RULE_CATALOG[code] || { severity: 'info', title: code, help: '' };
  return {
    code,
    severity: fields.severity || rule.severity,
    title: fields.title || rule.title,
    message: fields.message || rule.help,
    help: rule.help,
    ...fields,
  };
}

function parseAttributes(source) {
  const attrs = {};
  const duplicates = [];
  const re = /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;
  let match;
  while ((match = re.exec(source))) {
    const name = match[1].toLowerCase();
    const value = match[2] ?? match[3] ?? match[4] ?? '';
    if (Object.prototype.hasOwnProperty.call(attrs, name)) duplicates.push(name);
    else attrs[name] = value;
  }
  return { attrs, duplicates };
}

function findTagEnd(html, start) {
  let quote = null;
  for (let i = start; i < html.length; i += 1) {
    const ch = html[i];
    if (quote) {
      if (ch === '\\') i += 1;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '>') return i;
  }
  return -1;
}

/**
 * Tokenize HTML with byte offsets. This is deliberately a teaching tokenizer,
 * not a WHATWG tokenizer: it handles tags, quoted attributes, comments,
 * doctypes, and raw-text elements, and leaves malformed markup visible.
 */
export function tokenizeHtml(html) {
  const text = String(html ?? '');
  const tokens = [];
  let i = 0;
  let textStart = 0;

  function pushText(end) {
    if (end > textStart) {
      tokens.push({ type: 'text', value: text.slice(textStart, end), start: textStart, end });
    }
  }

  while (i < text.length) {
    if (text[i] !== '<') {
      i += 1;
      continue;
    }
    pushText(i);
    textStart = i;

    if (text.startsWith('<!--', i)) {
      const close = text.indexOf('-->', i + 4);
      const end = close === -1 ? text.length : close + 3;
      tokens.push({ type: 'comment', value: text.slice(i, end), start: i, end });
      i = end;
      textStart = i;
      continue;
    }
    if (/^<!doctype/i.test(text.slice(i, i + 9))) {
      const close = findTagEnd(text, i + 2);
      const end = close === -1 ? text.length : close + 1;
      const raw = text.slice(i, end);
      const match = raw.match(/^<!doctype\s+([^\s>]+)/i);
      tokens.push({ type: 'doctype', name: (match?.[1] || '').toLowerCase(), value: raw, start: i, end });
      i = end;
      textStart = i;
      continue;
    }
    if (text.startsWith('<![CDATA[', i)) {
      const close = text.indexOf(']]>', i + 9);
      const end = close === -1 ? text.length : close + 3;
      tokens.push({ type: 'comment', value: text.slice(i, end), start: i, end });
      i = end;
      textStart = i;
      continue;
    }

    const endMatch = /^<\/([A-Za-z][^\s/>]*)\s*>/.exec(text.slice(i));
    if (endMatch) {
      tokens.push({ type: 'end', name: endMatch[1].toLowerCase(), start: i, end: i + endMatch[0].length });
      i += endMatch[0].length;
      textStart = i;
      continue;
    }

    const startMatch = /^<([A-Za-z][^\s/>]*)/.exec(text.slice(i));
    if (startMatch) {
      const close = findTagEnd(text, i + 1);
      if (close === -1) {
        tokens.push({ type: 'text', value: text.slice(i), start: i, end: text.length, incomplete: true });
        i = text.length;
        textStart = i;
        break;
      }
      const raw = text.slice(i, close + 1);
      const name = startMatch[1].toLowerCase();
      const inner = raw.slice(1 + startMatch[1].length, -1);
      const selfClosing = /\/\s*$/.test(inner);
      const { attrs, duplicates } = parseAttributes(inner.replace(/\/\s*$/, ''));
      tokens.push({ type: 'start', name, attrs, duplicates, selfClosing, value: raw, start: i, end: close + 1 });
      i = close + 1;
      textStart = i;

      if (RAW_TEXT.has(name) && !selfClosing) {
        const closeRe = new RegExp(`</${name}\\s*>`, 'i');
        const rest = text.slice(i);
        const match = closeRe.exec(rest);
        if (!match) {
          if (rest) tokens.push({ type: 'text', value: rest, start: i, end: text.length, rawText: true });
          i = text.length;
          textStart = i;
          break;
        }
        const contentEnd = i + match.index;
        if (contentEnd > i) tokens.push({ type: 'text', value: text.slice(i, contentEnd), start: i, end: contentEnd, rawText: true });
        const endStart = contentEnd;
        const endEnd = contentEnd + match[0].length;
        tokens.push({ type: 'end', name, start: endStart, end: endEnd });
        i = endEnd;
        textStart = i;
      }
      continue;
    }

    // A literal '<' that does not begin a tag is text.
    i += 1;
  }
  pushText(text.length);
  return tokens;
}

function chunkIndexAt(offset, ranges) {
  for (let i = 0; i < ranges.length; i += 1) {
    if (offset >= ranges[i].start && offset < ranges[i].end) return i;
  }
  return Math.max(0, ranges.length - 1);
}

function normalizeChunks(chunks) {
  const diagnostics = [];
  const normalized = [];
  if (!Array.isArray(chunks) || chunks.length === 0) {
    diagnostics.push(diagnostic('NO_STREAMING', { message: 'No chunks were provided.' }));
    return { normalized, diagnostics };
  }
  chunks.forEach((chunk, index) => {
    const at = Number(chunk?.at);
    const html = typeof chunk?.html === 'string' ? chunk.html : '';
    if (!Number.isFinite(at) || at < 0) {
      diagnostics.push(diagnostic('NON_MONOTONIC_TIMING', { message: `Chunk ${index + 1} has an invalid time; it is treated as 0 ms.` }));
    }
    normalized.push({
      at: Number.isFinite(at) && at >= 0 ? at : 0,
      html,
      originalIndex: index,
      bytes: new TextEncoder().encode(html).length,
    });
  });
  normalized.sort((a, b) => a.at - b.at || a.originalIndex - b.originalIndex);
  for (let i = 1; i < normalized.length; i += 1) {
    if (normalized[i].at < normalized[i - 1].at) {
      diagnostics.push(diagnostic('NON_MONOTONIC_TIMING', { message: `Chunk ${i + 1} arrives before chunk ${i}.` }));
    }
  }
  return { normalized, diagnostics };
}

function isVisibleText(token) {
  return token.type === 'text' && /\S/.test(token.value) && !token.rawText;
}

/**
 * Analyze a recorded chunk stream.
 */
export function analyzeStream(chunks) {
  const { normalized, diagnostics } = normalizeChunks(chunks);
  const totalBytes = normalized.reduce((sum, chunk) => sum + chunk.bytes, 0);
  const duration = normalized.length ? normalized[normalized.length - 1].at : 0;
  let offset = 0;
  const ranges = normalized.map((chunk) => {
    const range = { start: offset, end: offset + chunk.html.length, chunk };
    offset = range.end;
    return range;
  });
  const html = normalized.map((chunk) => chunk.html).join('');
  const tokens = tokenizeHtml(html).map((token) => ({
    ...token,
    chunk: chunkIndexAt(token.start, ranges),
    at: ranges[chunkIndexAt(token.start, ranges)]?.chunk.at ?? 0,
  }));

  const doctype = tokens.find((token) => token.type === 'doctype');
  if (!doctype) diagnostics.push(diagnostic('NO_DOCTYPE'));
  else if (doctype.chunk > 0) diagnostics.push(diagnostic('LATE_DOCTYPE', { message: `The doctype arrives in chunk ${doctype.chunk + 1} at ${doctype.at} ms.` }));

  const shellToken = tokens.find((token) => (token.type === 'end' && token.name === 'head') || (token.type === 'start' && token.name === 'body'));
  const shellAt = shellToken ? shellToken.at : null;
  if (!shellToken) diagnostics.push(diagnostic('NO_SHELL_BOUNDARY'));
  else if (shellAt > 250) diagnostics.push(diagnostic('SHELL_LATE', { message: `The shell boundary arrives at ${shellAt} ms.` }));

  let headDepth = 0;
  let bodyStarted = false;
  let firstContent = null;
  const stack = [];
  const seenHtmlClose = tokens.findIndex((token) => token.type === 'end' && token.name === 'html');
  const unclosed = [];
  const orphanEnds = [];
  const mismatches = [];
  let scriptCount = 0;
  let stylesheetCount = 0;
  let remoteCount = 0;
  let duplicateCount = 0;

  for (const token of tokens) {
    if (token.type === 'start') {
      if (token.name === 'head') headDepth += 1;
      if (token.name === 'body') bodyStarted = true;
      if (token.name === 'script') scriptCount += 1;
      if (token.name === 'link' && /\bstylesheet\b/i.test(token.attrs.rel || '')) stylesheetCount += 1;
      for (const attr of Object.values(token.attrs)) {
        if (/^(https?:)?\/\//i.test(attr)) remoteCount += 1;
      }
      if (token.duplicates.length) duplicateCount += token.duplicates.length;
      if (!VOID_ELEMENTS.has(token.name) && !token.selfClosing) stack.push(token.name);
      if (isVisibleText(token) && !headDepth) {
        // handled below for text tokens
      }
    } else if (token.type === 'end') {
      if (token.name === 'head') headDepth = Math.max(0, headDepth - 1);
      if (token.name === 'body') bodyStarted = false;
      if (token.name === 'html') {
        // Keep the close marker for the tail check.
      }
      const index = stack.lastIndexOf(token.name);
      if (index === -1) orphanEnds.push(token);
      else {
        if (index !== stack.length - 1) mismatches.push({ token, open: stack.slice(index + 1) });
        stack.splice(index);
      }
    } else if (isVisibleText(token) && !firstContent && (bodyStarted || headDepth === 0)) {
      firstContent = token;
    }
  }

  if (firstContent) {
    const firstContentAt = firstContent.at;
    if (firstContentAt > 500) diagnostics.push(diagnostic('FIRST_CONTENT_LATE', { message: `First visible text arrives at ${firstContentAt} ms.` }));
    if (shellAt !== null && firstContentAt < shellAt) diagnostics.push(diagnostic('CONTENT_BEFORE_SHELL', { message: `Text arrives at ${firstContentAt} ms; the shell completes at ${shellAt} ms.` }));
  } else {
    diagnostics.push(diagnostic('FIRST_CONTENT_LATE', { message: 'No visible text was found in the recorded stream.' }));
  }

  for (let i = 1; i < normalized.length; i += 1) {
    const gap = normalized[i].at - normalized[i - 1].at;
    if (gap > 300) diagnostics.push(diagnostic('LONG_GAP', { message: `Chunk ${i} waits ${gap} ms after chunk ${i - 1}.` }));
    if (normalized[i].bytes > 16 * 1024) diagnostics.push(diagnostic('LARGE_CHUNK', { message: `Chunk ${i + 1} is ${(normalized[i].bytes / 1024).toFixed(1)} KB.` }));
    if (normalized[i].bytes === 0) diagnostics.push(diagnostic('EMPTY_CHUNK', { message: `Chunk ${i + 1} is empty.` }));
  }
  if (normalized.length === 1) diagnostics.push(diagnostic('NO_STREAMING'));
  if (normalized[0]?.bytes > 16 * 1024) diagnostics.push(diagnostic('LARGE_CHUNK', { message: `The first chunk is ${(normalized[0].bytes / 1024).toFixed(1)} KB.` }));

  if (scriptCount) diagnostics.push(diagnostic('BLOCKING_SCRIPT', { message: `${scriptCount} script element${scriptCount === 1 ? '' : 's'} found in the stream.` }));
  if (stylesheetCount) diagnostics.push(diagnostic('BLOCKING_STYLESHEET', { message: `${stylesheetCount} stylesheet link${stylesheetCount === 1 ? '' : 's'} found in the stream.` }));
  if (remoteCount) diagnostics.push(diagnostic('REMOTE_RESOURCE', { message: `${remoteCount} remote URL${remoteCount === 1 ? '' : 's'} referenced.` }));
  if (duplicateCount) diagnostics.push(diagnostic('DUPLICATE_ATTRIBUTE', { message: `${duplicateCount} duplicate attribute${duplicateCount === 1 ? '' : 's'} found.` }));

  if (stack.length) {
    unclosed.push(...stack);
    diagnostics.push(diagnostic('UNCLOSED_TAG', { message: `The stream ends with ${stack.map((name) => `<${name}>`).join(', ')} still open.` }));
    diagnostics.push(diagnostic('STREAM_ENDED_EARLY', { message: 'The last chunk does not close the document.' }));
  }
  if (!tokens.some((token) => token.type === 'end' && token.name === 'body')) {
    diagnostics.push(diagnostic('BODY_NEVER_CLOSES'));
  }
  if (orphanEnds.length) diagnostics.push(diagnostic('ORPHAN_END_TAG', { message: `Unmatched close tags: ${orphanEnds.map((token) => `</${token.name}>`).join(', ')}.` }));
  if (mismatches.length) diagnostics.push(diagnostic('MISMATCHED_END_TAG', { message: `${mismatches.length} close tag${mismatches.length === 1 ? '' : 's'} skipped over an open element.` }));
  if (seenHtmlClose !== -1 && tokens.slice(seenHtmlClose + 1).some((token) => token.type === 'start')) {
    diagnostics.push(diagnostic('HTML_AFTER_CLOSE'));
  }
  if (shellAt !== null && firstContent && firstContent.at >= shellAt) diagnostics.push(diagnostic('SHELL_FIRST'));

  diagnostics.push(diagnostic('CHUNK_COUNT', { message: `${normalized.length} chunk${normalized.length === 1 ? '' : 's'}.`, count: normalized.length }));
  diagnostics.push(diagnostic('STREAM_BYTES', { message: `${(totalBytes / 1024).toFixed(1)} KB encoded.`, bytes: totalBytes }));
  if (shellAt !== null) diagnostics.push(diagnostic('SHELL_COMPLETE', { message: `Shell boundary at ${shellAt} ms.`, at: shellAt }));
  if (firstContent) diagnostics.push(diagnostic('FIRST_CONTENT', { message: `First visible text at ${firstContent.at} ms.`, at: firstContent.at }));
  if (normalized[0] && (scriptCount || stylesheetCount)) diagnostics.push(diagnostic('RESOURCE_IN_SHELL', { message: 'The first chunk references an external resource.' }));

  const unique = [];
  const seen = new Set();
  for (const item of diagnostics) {
    const key = `${item.code}|${item.message}`;
    if (!seen.has(key)) {
      seen.add(key);
      unique.push(item);
    }
  }
  unique.sort((a, b) => ({ error: 0, warning: 1, info: 2 }[a.severity] ?? 3) - ({ error: 0, warning: 1, info: 2 }[b.severity] ?? 3));

  const chunkSummary = normalized.map((chunk, index) => {
    const chunkTokens = tokens.filter((token) => token.chunk === index);
    return {
      index,
      at: chunk.at,
      bytes: chunk.bytes,
      gap: index ? chunk.at - normalized[index - 1].at : 0,
      preview: chunk.html.replace(/\s+/g, ' ').trim().slice(0, 120),
      startTags: chunkTokens.filter((token) => token.type === 'start').map((token) => token.name),
      textLength: chunkTokens.filter((token) => token.type === 'text').reduce((sum, token) => sum + token.value.trim().length, 0),
    };
  });

  return {
    chunks: chunkSummary,
    tokens,
    html,
    totalBytes,
    duration,
    shellAt,
    firstContentAt: firstContent?.at ?? null,
    unclosed,
    counts: unique.reduce((acc, item) => {
      acc[item.severity] = (acc[item.severity] || 0) + 1;
      return acc;
    }, { error: 0, warning: 0, info: 0 }),
    diagnostics: unique,
  };
}

export function buildReport(analysis) {
  const lines = [];
  lines.push('# Shellfirst stream report');
  lines.push('');
  lines.push(`Chunks: ${analysis.chunks.length}`);
  lines.push(`Encoded size: ${(analysis.totalBytes / 1024).toFixed(1)} KB`);
  lines.push(`Duration: ${analysis.duration} ms`);
  lines.push(`Shell boundary: ${analysis.shellAt === null ? 'not found' : `${analysis.shellAt} ms`}`);
  lines.push(`First visible text: ${analysis.firstContentAt === null ? 'not found' : `${analysis.firstContentAt} ms`}`);
  lines.push('');
  lines.push(`Issues: ${analysis.counts.error} error, ${analysis.counts.warning} warning, ${analysis.counts.info} info`);
  lines.push('');
  for (const item of analysis.diagnostics) {
    lines.push(`- [${item.severity}] ${item.code}: ${item.message}`);
  }
  lines.push('');
  lines.push('Generated locally by Shellfirst. The timeline is a replay of the recorded chunks, not a network capture.');
  return lines.join('\n');
}

export { RULE_CATALOG, VOID_ELEMENTS };
