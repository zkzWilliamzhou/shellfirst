import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SAMPLE_STREAMS,
  analyzeStream,
  buildReport,
  tokenizeHtml,
} from '../src/engine.js';

const sample = (id) => SAMPLE_STREAMS.find((item) => item.id === id).chunks;
const codes = (analysis) => analysis.diagnostics.map((item) => item.code);

test('tokenizer separates tags, text, comments, and doctype', () => {
  const tokens = tokenizeHtml('<!doctype html><!-- note --><main id="a"><p>Hi</p></main>');
  assert.equal(tokens[0].type, 'doctype');
  assert.equal(tokens[1].type, 'comment');
  assert.equal(tokens[2].name, 'main');
  assert.equal(tokens[2].attrs.id, 'a');
  assert.equal(tokens[3].name, 'p');
  assert.equal(tokens[4].value, 'Hi');
});

test('tokenizer does not parse tags inside script or style raw text', () => {
  const tokens = tokenizeHtml('<script>if (a < b) { x = "<div>"; }</script><p>After</p>');
  const script = tokens.find((token) => token.type === 'start' && token.name === 'script');
  assert.ok(script);
  const text = tokens.find((token) => token.type === 'text' && token.rawText);
  assert.match(text.value, /<div>/);
  assert.ok(!tokens.some((token) => token.type === 'start' && token.name === 'div'));
  assert.ok(tokens.some((token) => token.type === 'end' && token.name === 'script'));
});

test('tokenizer captures duplicate attributes', () => {
  const tokens = tokenizeHtml('<div id="a" id="b" class="x"></div>');
  assert.deepEqual(tokens[0].duplicates, ['id']);
  assert.equal(tokens[0].attrs.id, 'a');
});

test('good sample is shell-first with no errors', () => {
  const analysis = analyzeStream(sample('good'));
  assert.equal(analysis.shellAt, 0);
  assert.equal(analysis.firstContentAt, 0);
  assert.equal(analysis.counts.error, 0);
  assert.ok(codes(analysis).includes('SHELL_FIRST'));
  assert.ok(!codes(analysis).includes('UNCLOSED_TAG'));
});

test('slow shell reports a late shell and a long gap', () => {
  const analysis = analyzeStream(sample('slow-shell'));
  assert.equal(analysis.shellAt, 700);
  assert.ok(codes(analysis).includes('SHELL_LATE'));
  assert.ok(codes(analysis).includes('LONG_GAP'));
});

test('blocked sample reports scripts, stylesheets, and remote resources', () => {
  const analysis = analyzeStream(sample('blocked'));
  assert.ok(codes(analysis).includes('BLOCKING_SCRIPT'));
  assert.ok(codes(analysis).includes('BLOCKING_STYLESHEET'));
  assert.ok(codes(analysis).includes('REMOTE_RESOURCE'));
});

test('truncated sample reports unclosed table structure and an early end', () => {
  const analysis = analyzeStream(sample('truncated'));
  assert.ok(codes(analysis).includes('UNCLOSED_TAG'));
  assert.ok(codes(analysis).includes('STREAM_ENDED_EARLY'));
  assert.ok(analysis.unclosed.includes('html'));
  assert.ok(analysis.unclosed.includes('table'));
});

test('one chunk reports that streaming was not demonstrated', () => {
  const analysis = analyzeStream(sample('one-chunk'));
  assert.ok(codes(analysis).includes('NO_STREAMING'));
  assert.equal(analysis.chunks.length, 1);
});

test('missing doctype is reported', () => {
  const analysis = analyzeStream([{ at: 0, html: '<html><head></head><body><p>Hi</p></body></html>' }]);
  assert.ok(codes(analysis).includes('NO_DOCTYPE'));
});

test('late doctype is reported with the chunk number', () => {
  const analysis = analyzeStream([
    { at: 0, html: '<html><head></head>' },
    { at: 40, html: '<body><p>Hi</p></body></html>' },
    { at: 50, html: '<!doctype html>' },
  ]);
  assert.ok(codes(analysis).includes('LATE_DOCTYPE'));
});

test('content before the shell is reported', () => {
  const analysis = analyzeStream([
    { at: 0, html: '<!doctype html><html><p>Early</p>' },
    { at: 300, html: '<head></head><body></body></html>' },
  ]);
  assert.ok(codes(analysis).includes('CONTENT_BEFORE_SHELL'));
});

test('first content after 500 ms is reported', () => {
  const analysis = analyzeStream([
    { at: 0, html: '<!doctype html><html><head><title>Wait</title></head><body>' },
    { at: 650, html: '<p>Finally</p></body></html>' },
  ]);
  assert.ok(codes(analysis).includes('FIRST_CONTENT_LATE'));
});

test('orphan and mismatched close tags are reported', () => {
  const analysis = analyzeStream([
    { at: 0, html: '<!doctype html><html><head></head><body><div><span>x</div></span></body></html>' },
  ]);
  assert.ok(codes(analysis).includes('MISMATCHED_END_TAG'));
  assert.ok(codes(analysis).includes('ORPHAN_END_TAG'));
});

test('markup after </html> is reported', () => {
  const analysis = analyzeStream([
    { at: 0, html: '<!doctype html><html><head></head><body><p>x</p></body></html><div>tail</div>' },
  ]);
  assert.ok(codes(analysis).includes('HTML_AFTER_CLOSE'));
});

test('chunks are sorted by time and bytes are measured as UTF-8', () => {
  const analysis = analyzeStream([
    { at: 100, html: '<p>你好</p>' },
    { at: 0, html: '<!doctype html><html><head></head><body>' },
  ]);
  assert.equal(analysis.chunks[0].at, 0);
  assert.ok(analysis.chunks.some((chunk) => chunk.bytes === new TextEncoder().encode('<p>你好</p>').length));
});

test('empty stream is handled without throwing', () => {
  const analysis = analyzeStream([]);
  assert.equal(analysis.chunks.length, 0);
  assert.ok(codes(analysis).includes('NO_STREAMING'));
});

test('report includes timings and every finding', () => {
  const analysis = analyzeStream(sample('truncated'));
  const report = buildReport(analysis);
  assert.match(report, /# Shellfirst stream report/);
  assert.match(report, /Shell boundary/);
  assert.match(report, /UNCLOSED_TAG/);
  assert.doesNotMatch(report, /undefined/);
});
