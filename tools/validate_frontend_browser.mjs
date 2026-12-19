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
    throw new Error(`Timed out: ${expression}`);
  };
  const navigate = async path => {
    await cdp('Page.navigate', { url: `${origin}${path}` });
    await waitFor(`location.href === ${JSON.stringify(origin + path)} && document.readyState === 'complete'`);
  };
  const screenshot = async name => {
    const { data } = await cdp('Page.captureScreenshot', { format: 'png' });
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
  await navigate('/?adapter=examples');
  await waitFor(`document.querySelector('#user').options.length === 5 && document.querySelector('#page').getAttribute('aria-busy') === 'false'`);
  assert.equal(await evaluate(`document.querySelector('#example-mode').hidden`), false);
  assert.equal(await evaluate(`[...document.images].every(img => img.complete && img.naturalWidth > 0)`), true);
  await screenshot('example-dashboard.png');

  await evaluate(`document.querySelector('#user').focus()`);
  await key('Tab', 'Tab', 9);
  assert.equal(await evaluate(`document.activeElement.dataset.page`), 'dashboard');
  assert.equal(await evaluate(`getComputedStyle(document.activeElement).outlineStyle`), 'solid');
  assert.equal(await evaluate(`getComputedStyle(document.activeElement).outlineWidth`), '3px');
  for (const page of ['toetsmomenten', 'toewijzingen', 'beoordelaars', 'dashboard']) {
    await evaluate(`document.querySelector('[data-page="${page}"]').focus()`);
    await key('Enter', 'Enter', 13);
    await waitFor(`document.querySelector('[aria-current="page"]').dataset.page === '${page}' && document.querySelector('#page').getAttribute('aria-busy') === 'false'`);
    assert.equal(await evaluate(`document.activeElement.id`), 'main');
    assert.equal(await evaluate(`document.querySelectorAll('[aria-current="page"]').length`), 1);
  }
  // Select all five using actual native-select keyboard interaction.
  const names = [];
  for (let i = 0; i < 5; i++) {
    await evaluate(`document.querySelector('#user').focus()`);
    if (i) await key('ArrowDown', 'ArrowDown', 40);
    await waitFor(`document.querySelector('#user').selectedIndex === ${i} && document.querySelector('#page').textContent.includes(document.querySelector('#user').selectedOptions[0].textContent)`);
    names.push(await evaluate(`document.querySelector('#user').value`));
  }
  assert.equal(new Set(names).size, 5);
  await screenshot('example-fifth-user.png');
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1024, height: 768, deviceScaleFactor: 1, mobile: false });
  assert.equal(await evaluate(`document.documentElement.scrollWidth <= innerWidth`), true);
  await screenshot('example-desktop-1024.png');
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
  console.log('PASS: example mode, original images, four keyboard destinations, focus, five users, desktop widths');

  const beforeHttp = networkRequests.length;
  await navigate('/');
  await waitFor(`!!document.querySelector('[role="alert"]')`);
  assert.equal(await evaluate(`document.querySelector('#example-mode').hidden`), true);
  assert.equal(await evaluate(`document.querySelector('#user').disabled`), true);
  assert.equal(networkRequests.slice(beforeHttp).some(request => request.url.includes('/examples/')), false);
  await screenshot('http-unavailable.png');
  console.log('PASS: default HTTP failure stays an error without example fallback');

  // Load the shell without its bootstrap for controlled lifecycle integration tests.
  await navigate('/css/app.css');
  const template = (await readFile(new URL('../src/AssessorAssignment.Api/wwwroot/index.html', import.meta.url), 'utf8'))
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/g, '')
    .replace('href="css/app.css"', 'href="/css/app.css"')
    .replaceAll('src="images/', 'src="/images/');
  const { frameTree } = await cdp('Page.getFrameTree');
  await cdp('Page.setDocumentContent', { frameId: frameTree.frame.id, html: template });
  await evaluate(`(async () => {
    const { startApp } = await import('/js/app.js');
    const { createExampleAdapter } = await import('/js/client.js');
    window.fixture = await (await fetch('/examples/users-response.json')).json();
    window.requests = [];
    window.testApp = startApp({ adapter: createExampleAdapter(), loadPage: scope => new Promise((resolve, reject) => {
      requests.push({ ...scope, resolve: text => {
        const node = document.createElement('p'); node.textContent = text; resolve(node);
      }, reject });
    }) });
  })()`);
  await waitFor('requests.length === 1');
  assert.equal(await evaluate(`document.querySelector('#page').getAttribute('aria-busy')`), 'true');
  await screenshot('loading.png');
  await evaluate(`requests[0].resolve('OLD PAGE DATA')`);
  await waitFor(`document.querySelector('#page').textContent.includes('OLD PAGE DATA')`);
  await evaluate(`testApp.context.selections.add('old'); const dialog = document.createElement('dialog'); document.body.append(dialog); dialog.show(); testApp.context.navigate('dashboard');`);
  await waitFor('requests.length === 2');
  await evaluate(`testApp.context.selections.add('old'); document.querySelector('dialog').show(); const user = document.querySelector('#user'); user.selectedIndex = 1; user.dispatchEvent(new Event('change'));`);
  await waitFor('requests.length === 3');
  assert.equal(await evaluate(`document.querySelector('#page').textContent.includes('OLD PAGE DATA')`), false);
  assert.equal(await evaluate(`testApp.context.data`), null);
  assert.equal(await evaluate(`testApp.context.selections.size`), 0);
  assert.equal(await evaluate(`document.querySelector('dialog').open`), false);
  assert.equal(await evaluate(`requests[1].signal.aborted`), true);
  await evaluate(`requests[2].resolve('NEW PAGE DATA')`);
  await waitFor(`document.querySelector('#page').textContent.includes('NEW PAGE DATA')`);
  await evaluate(`requests[1].resolve('LATE OLD DATA')`);
  assert.equal(await evaluate(`document.querySelector('#page').textContent.includes('LATE OLD DATA')`), false);
  await evaluate(`testApp.context.navigate('beoordelaars')`);
  await waitFor('requests.length === 4');
  await evaluate(`requests[3].reject(new Error('Gesimuleerde paginafout'))`);
  await waitFor(`!!document.querySelector('[role="alert"]')`);
  await screenshot('page-error.png');
  await evaluate(`document.querySelector('#page button').click()`);
  await waitFor('requests.length === 5');
  await evaluate(`requests[4].resolve('RETRY SUCCESS')`);
  await waitFor(`document.querySelector('#page').textContent.includes('RETRY SUCCESS')`);
  await evaluate(`testApp.context.navigate('dashboard')`);
  await waitFor('requests.length === 6');
  await evaluate(`requests[5].resolve('STALE BETWEEN LOAD AND RENDER'); queueMicrotask(() => testApp.context.switchUser(fixture.items[2]));`);
  await waitFor('requests.length === 7');
  assert.equal(await evaluate(`document.querySelector('#page').textContent.includes('STALE BETWEEN LOAD AND RENDER')`), false);
  await evaluate(`requests[6].resolve('CURRENT AFTER MICROTASK SWITCH')`);
  await waitFor(`document.querySelector('#page').textContent.includes('CURRENT AFTER MICROTASK SWITCH')`);
  await evaluate(`testApp.dispose()`);
  console.log('PASS: page loading/error/retry, data/selection cleanup, dialog closure, late response isolation');

  // Empty discovery, retry, and navigation during slow discovery use the real app.
  await evaluate(`(async () => {
    const { startApp } = await import('/js/app.js');
    const { createHttpAdapter } = await import('/js/client.js');
    window.discovery = [];
    window.emptyApp = startApp({ adapter: createHttpAdapter({ fetchImpl: () => new Promise(resolve => discovery.push(resolve)) }) });
  })()`);
  await evaluate(`discovery[0](Response.json({ items: [], totalCount: 0 }))`);
  await waitFor(`document.querySelector('#page').textContent.includes('Geen gebruikers beschikbaar')`);
  assert.equal(await evaluate(`document.querySelector('#user').disabled`), true);
  await evaluate(`emptyApp.dispose();`);
  await evaluate(`(async () => {
    const { startApp } = await import('/js/app.js');
    const { createHttpAdapter } = await import('/js/client.js');
    window.discovery = [];
    window.slowApp = startApp({ adapter: createHttpAdapter({ fetchImpl: () => new Promise(resolve => discovery.push(resolve)) }) });
    location.hash = 'toetsmomenten';
  })()`);
  await waitFor('discovery.length === 2');
  await evaluate(`discovery[1](Response.json(fixture)); discovery[0](Response.json({items:[],totalCount:0}));`);
  await waitFor(`!document.querySelector('#user').disabled && document.querySelector('#page-title').textContent === 'Toetsmomenten'`);
  assert.equal(await evaluate(`document.querySelector('#user').options.length`), 5);
  await evaluate(`slowApp.dispose()`);
  await evaluate(`(async () => {
    const { createClient } = await import('/js/client.js');
    const { createContext } = await import('/js/context.js');
    const context = createContext(); context.switchUser(fixture.items[1]);
    const client = createClient({ context });
    try { await client.request('/api/sessions'); } catch (error) {
      if (error.status !== 503) throw error;
    }
  })()`);
  const businessRequest = networkRequests.findLast(request => request.url.endsWith('/api/sessions'));
  const demoHeader = Object.entries(businessRequest.headers).find(([name]) => name.toLowerCase() === 'x-demo-user-id');
  assert.equal(demoHeader[1], names[1]);
  assert.equal(businessRequest.url.includes('domainId'), false);
  assert.equal(Object.keys(businessRequest.headers).some(name => name.toLowerCase() === 'domainid'), false);
  assert.deepEqual(runtimeErrors, []);
  console.log('PASS: empty discovery and navigation during delayed discovery; no uncaught browser errors');
  console.log('PASS: real browser business request carries the selected X-Demo-User-Id without DomainId');
  console.log(`Screenshots: ${output}`);
} finally {
  socket?.close();
  browser.kill();
  // Chrome helper processes can release profile files slightly after the parent.
  try { await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }
  catch { console.warn(`Temporary browser profile remains: ${profile}`); }
}
