import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const port = 4184;
const server = spawn(process.execPath, ['scripts/serve.mjs'], {
  cwd: root,
  env: { ...process.env, PORT: String(port) },
  stdio: 'ignore',
});
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
for (let i = 0; i < 40; i += 1) {
  try {
    if ((await fetch(`http://127.0.0.1:${port}/`)).ok) break;
  } catch {}
  await wait(100);
}

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: true,
});
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
const consoleErrors = [];
page.on('console', (message) => {
  if (message.type() === 'error') consoleErrors.push(message.text());
});
page.on('pageerror', (error) => consoleErrors.push(error.message));
const results = [];
function check(name, condition, detail = '') {
  results.push({ name, ok: Boolean(condition), detail });
  if (!condition) throw new Error(`${name}${detail ? `: ${detail}` : ''}`);
}

try {
  await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'networkidle' });
  check('document title', (await page.title()).includes('Shellfirst'));
  check('timeline rows render', await page.locator('.chunk-row').count() === 4, String(await page.locator('.chunk-row').count()));
  const initialStats = await page.locator('#stats').innerText();
  check('stats show shell time', /0 ms/i.test(initialStats), initialStats);
  const frameText = await page.locator('#preview-frame').evaluate((iframe) => iframe.contentDocument?.body?.innerText || '');
  check('full preview renders', /Orders/.test(frameText), frameText.slice(0, 80));

  await page.screenshot({ path: 'docs/evidence/shellfirst-desktop.png', fullPage: false });
  await page.setViewportSize({ width: 390, height: 844 });
  await wait(200);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1);
  check('no horizontal overflow at 390px', !overflow);
  await page.screenshot({ path: 'docs/evidence/shellfirst-mobile.png', fullPage: false });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await wait(200);

  await page.selectOption('#sample-select', 'truncated');
  await page.waitForFunction(() => document.querySelector('#status')?.textContent.includes('Analyzed'), null, { timeout: 5000 });
  const truncatedText = await page.locator('#diagnostics-list').innerText();
  check('truncated stream reports an unclosed tag', truncatedText.includes('UNCLOSED_TAG'), truncatedText.slice(0, 200));
  check('truncated stream reports findings', Number(await page.locator('#diagnostic-count').innerText()) > 0);

  await page.selectOption('#sample-select', 'good');
  await page.click('#run-button');
  await page.waitForFunction(() => document.querySelector('#status')?.textContent.includes('Replay complete'), null, { timeout: 10000 });
  const replayStatus = await page.locator('#status').innerText();
  check('replay completes', /Replay complete/.test(replayStatus), replayStatus);
  check('replay label reaches full stream', (await page.locator('#step-label').innerText()).includes('Chunk 4 of 4'));

  const sandbox = await page.locator('#preview-frame').getAttribute('sandbox');
  check('preview sandbox has no scripts', !/allow-scripts/.test(sandbox), sandbox);
  const csp = await page.locator('#preview-frame').evaluate((iframe) => iframe.contentDocument?.querySelector('meta[http-equiv="Content-Security-Policy"]')?.getAttribute('content') || '');
  check('preview CSP blocks scripts', /script-src 'none'/.test(csp), csp);

  const payload = JSON.stringify([{ at: 0, html: '<!doctype html><html><head><meta http-equiv="refresh" content="0;url=https://example.com/"><link rel="stylesheet" href="https://example.com/x.css"></head><body><h1>Probe</h1><script>parent.__shellfirstPwned=true</script><img src="https://example.com/x.png" onerror="parent.__shellfirstPwned=true"></body></html>' }]);
  await page.fill('#chunk-input', payload);
  await page.waitForFunction(() => document.querySelector('#status')?.textContent.includes('Analyzed'), null, { timeout: 5000 });
  await wait(300);
  check('script does not execute', !(await page.evaluate(() => Boolean(window.__shellfirstPwned))));
  check('remote resource is reported', (await page.locator('#diagnostics-list').innerText()).includes('REMOTE_RESOURCE'));
  const refreshPresent = await page.locator('#preview-frame').evaluate((iframe) => [...iframe.contentDocument.querySelectorAll('meta')].some((meta) => (meta.getAttribute('http-equiv') || '').toLowerCase() === 'refresh'));
  check('meta refresh removed from preview', !refreshPresent);

  const unlabeled = await page.evaluate(() => {
    const controls = [...document.querySelectorAll('button, input, select, textarea')];
    return controls.filter((el) => el.offsetParent !== null).filter((el) => {
      if (el.getAttribute('aria-label') || el.getAttribute('aria-labelledby')) return false;
      if (el.id && document.querySelector(`label[for="${CSS.escape(el.id)}"]`)) return false;
      if (el.closest('label')) return false;
      return !(el.textContent || '').trim();
    }).map((el) => el.id || el.outerHTML.slice(0, 80));
  });
  check('visible controls have accessible names', unlabeled.length === 0, JSON.stringify(unlabeled));

  const unexpected = consoleErrors.filter((message) => !/Content Security Policy|ERR_BLOCKED_BY_CSP/.test(message));
  check('no unexpected console errors', unexpected.length === 0, unexpected.join(' | '));
  console.log(JSON.stringify({ ok: true, checks: results, consoleErrors }, null, 2));
} catch (error) {
  console.error(JSON.stringify({ ok: false, error: error.message, checks: results, consoleErrors }, null, 2));
  await page.screenshot({ path: 'docs/evidence/shellfirst-failure.png', fullPage: false }).catch(() => {});
  process.exitCode = 1;
} finally {
  await browser.close();
  server.kill();
}
