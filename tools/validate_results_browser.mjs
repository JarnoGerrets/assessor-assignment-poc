// Dependency-free Chrome/Edge validation using the browser's DevTools protocol.
// Start preview_frontend.py first. Node 22+; no npm install or build step.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

const origin = process.env.FRONTEND_URL || 'http://127.0.0.1:8765';
const executable = process.env.CHROME_PATH || [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/usr/bin/google-chrome', '/usr/bin/chromium',
].find(existsSync);
assert.ok(executable, 'Set CHROME_PATH to a Chrome/Edge executable.');
const profile = await mkdtemp(join(tmpdir(), 'poc-03-browser-'));
const output = fileURLToPath(new URL('../.artifacts/frontend/', import.meta.url));
await mkdir(output, { recursive: true });
const browser = spawn(executable, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore', windowsHide: true });
let socket;
try {
  let port;
  for (let attempt = 0; attempt < 100; attempt++) {
    try { port = (await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).split('\n')[0]; break; }
    catch { await delay(100); }
  }
  assert.ok(port, 'Browser did not start.');
  const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  socket = new WebSocket(targets.find(target => target.type === 'page').webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
  let sequence = 0;
  const pending = new Map();
  const runtimeErrors = [];
  const networkRequests = [];
  socket.onmessage = event => {
    const message = JSON.parse(event.data);
    if (message.method === 'Runtime.exceptionThrown') runtimeErrors.push(message.params.exceptionDetails.text);
    if (message.method === 'Network.requestWillBeSent') networkRequests.push(message.params.request);
    const waiter = pending.get(message.id);
    if (waiter) {
      pending.delete(message.id);
      if (message.error) waiter.reject(new Error(JSON.stringify(message.error)));
      else waiter.resolve(message.result);
    }
  };
  const cdp = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++sequence;
    pending.set(id, { resolve, reject });
    socket.send(JSON.stringify({ id, method, params }));
  });
  const evaluate = async expression => {
    const result = await cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails));
    return result.result.value;
  };
  const waitFor = async expression => {
    for (let attempt = 0; attempt < 100; attempt++) {
      if (await evaluate(expression)) return;
      await delay(50);
    }
    await screenshot('failure.png');
    throw new Error(`Timed out: ${expression}; ${await evaluate("document.querySelector('#page')?.textContent")}`);
  };
  const navigate = async path => {
    await cdp('Page.navigate', { url: `${origin}${path}` });
    await waitFor(`location.href === ${JSON.stringify(origin + path)} && document.readyState === 'complete'`);
  };
  const screenshot = async name => {
    const { cssContentSize } = await cdp('Page.getLayoutMetrics');
    const { data } = await cdp('Page.captureScreenshot', { format: 'png',
      ...(name.startsWith('s03-') ? { captureBeyondViewport: true, clip: { x: 0, y: 0, width: cssContentSize.width, height: cssContentSize.height, scale: 1 } } : {}) });
    await writeFile(join(output, name), Buffer.from(data, 'base64'));
  };
  const key = async (value, code, virtualKey) => {
    await cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: value, code, windowsVirtualKeyCode: virtualKey });
    await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: value, code, windowsVirtualKeyCode: virtualKey });
  };
  await cdp('Page.enable');
  await cdp('Runtime.enable');
  await cdp('Network.enable');
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });


  await navigate('/?adapter=examples&tools=s08#toetsmomenten/8d727e93-6e53-5f3a-b3c8-d17fab40a6b6');
  await waitFor(`document.querySelector('#result-example')`);
  for (const [name, count] of [['bulk-result',3], ['redacted-result',1], ['awaiting',0], ['transfer-failed',0]]) {
    await evaluate(`document.querySelector('.result-examples summary').click(); document.querySelector('#result-example').value=${JSON.stringify(name)};document.querySelector('#result-example').nextElementSibling.click()`);
    await waitFor(`document.querySelector('.processing-results')`);
    assert.equal(await evaluate(`document.querySelectorAll('tbody tr').length`),count);
    assert.ok(await evaluate(`!!document.querySelector('.processing-results [role=status]')`));
    if (name === 'bulk-result') {
      assert.equal(await evaluate(`document.querySelectorAll('tbody input:not(:disabled)').length`),1);
      assert.equal(await evaluate(`document.querySelector('.result-actions').hidden`),true);
      await evaluate(`document.querySelector('tbody input:not(:disabled)').click()`);
      assert.equal(await evaluate(`document.querySelector('.result-actions').hidden`),false);
      assert.equal(await evaluate(`document.querySelector('.result-actions button').disabled`),false);
      assert.match(await evaluate(`document.querySelector('[data-failed]').textContent`),/niet meer bevoegd/);
      assert.equal(await evaluate(`document.querySelector('.result-disclosure').open`),false);
      for (const [width, height] of [[1366, 768], [1920, 1080]]) {
        await cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
        assert.equal(await evaluate(`{
          const back = document.querySelector('.processing-results > .back-button').getBoundingClientRect();
          const panel = document.querySelector('.processing-results > .result-panel').getBoundingClientRect();
          const gap = panel.top - back.bottom;
          document.documentElement.scrollWidth <= innerWidth && back.bottom < innerHeight &&
            back.left === panel.left && gap >= 16 && gap <= 20;
        }`),true);
      }
      await screenshot('poc20-after-s08-mixed-1920.png');
      await evaluate(`document.querySelector('.result-disclosure summary').focus()`);
      await key(' ', 'Space', 32);
      assert.equal(await evaluate(`document.querySelector('.result-disclosure').open`),true);
      await waitFor(`getComputedStyle(document.querySelector('.result-disclosure summary svg:last-child')).transform === 'matrix(-1, 0, 0, -1, 0, 0)'`);
      assert.equal(await evaluate(`{
        const summary = document.querySelector('.result-disclosure summary');
        summary.matches(':focus-visible') && summary.querySelectorAll('svg[aria-hidden=true]').length === 2 &&
          getComputedStyle(summary).listStyleType === 'none';
      }`), true);
      for (const [width, height] of [[1366, 768], [1920, 1080]]) {
        await cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
        await screenshot(`poc22-disclosure-s08-${width}.png`);
      }
    }
    if (name === 'redacted-result') {
      assert.equal(await evaluate(`document.querySelectorAll('tbody input:not(:disabled)').length`),0);
      assert.match(await evaluate(`document.querySelector('tbody').textContent`),/Afgeschermd/);
      assert.equal(await evaluate(`document.querySelector('#result-title').textContent`),'Verwerking mislukt');
      assert.equal(await evaluate(`document.querySelector('.result-actions')`),null);
    }
    if (name === 'awaiting' || name === 'transfer-failed') {
      assert.equal(await evaluate(`document.querySelector('#result-title').textContent`),'Toewijzing verwerkt');
      const transfer = name === 'awaiting' ? 'Wacht op terugmelding' : 'Externe verwerking mislukt';
      assert.match(await evaluate(`document.querySelector('.result-facts').textContent`),new RegExp(transfer));
      const tone = name === 'awaiting' ? 'warning' : 'negative';
      assert.equal(await evaluate(`document.querySelector('.result-facts .tone-${tone}').textContent`),transfer);
      assert.ok(await evaluate(`document.querySelector('.result-heading .tone-positive')`));
      assert.equal(await evaluate(`document.querySelectorAll('tbody input:not(:disabled)').length`),0);
    }
    await screenshot('s08-'+name+'.png');
    await evaluate(`document.querySelector('.processing-results .back-button').click()`);
    await waitFor(`document.querySelector('#result-example')`);
  }
  await evaluate(`(async () => {
    const { renderResults } = await import('/js/results.js');
    const { createContext } = await import('/js/context.js');
    const response = await fetch('/examples/duplicate-result.json');
    const result = await response.json();
    const screen = renderResults({ result, context: createContext() });
    document.querySelector('.participants').replaceWith(screen);
  })()`);
  assert.equal(await evaluate(`document.querySelector('#result-title').textContent`),'Geen nieuwe toewijzingen geregistreerd');
  assert.deepEqual(await evaluate(`Array.from(document.querySelectorAll('.processing-results tbody tr'), row => row.cells[1].textContent)`),
    ['Ongewijzigd', 'Overgeslagen']);
  assert.equal(await evaluate(`document.querySelector('.result-actions')`),null);
  assert.equal(networkRequests.filter(r=>r.method==='POST').length,0);
  await key('Tab','Tab',9);
  assert.ok(await evaluate(`document.activeElement !== document.body`));
  assert.deepEqual(runtimeErrors, []);
  console.log('PASS: S08 mixed results, reasons, failed-only selection, redaction, external states, return GET without POST, announcement, keyboard');
} finally {
  socket?.close();
  browser.kill();
  // Chrome helper processes can release profile files slightly after the parent.
  try { await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }
  catch { console.warn(`Temporary browser profile remains: ${profile}`); }
}

