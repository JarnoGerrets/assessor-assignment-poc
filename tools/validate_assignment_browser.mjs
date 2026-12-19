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

  await navigate('/?adapter=examples#toetsmomenten/8d727e93-6e53-5f3a-b3c8-d17fab40a6b6');
  await waitFor(`document.querySelectorAll('tbody tr').length === 4`);
  await evaluate(`document.querySelector('tbody input').click(); document.querySelector('[data-action=assign]').focus(); document.querySelector('[data-action=assign]').click()`);
  await waitFor(`document.querySelector('#assignment-assessor')?.options.length === 4`);
  assert.equal(await evaluate(`document.querySelector('dialog .primary').disabled`), true);
  await screenshot('s04-candidates.png');
  await key('Tab', 'Tab', 9);
  assert.equal(await evaluate(`document.activeElement.closest('dialog') !== null`), true);
  await key('Escape', 'Escape', 27);
  await waitFor(`!document.querySelector('dialog')`);
  assert.equal(await evaluate(`document.activeElement.dataset.action`), 'assign');
  await evaluate(`document.querySelector('[data-action=assign]').click()`);
  await waitFor(`document.querySelector('#assignment-assessor')?.options.length === 4`);
  await evaluate(`const choice = document.querySelector('#assignment-assessor'); choice.selectedIndex = 1; choice.dispatchEvent(new Event('change')); document.querySelector('dialog .primary').click(); document.querySelector('dialog .primary').click()`);
  await waitFor(`!document.querySelector('dialog')`);
  assert.match(await evaluate(`document.querySelector('.processing-results').textContent`), /Lokaal verwerkt/);
  assert.match(await evaluate(`document.querySelector('.processing-results').textContent`), /Wacht op publicatie/);
  await screenshot('s04-success.png');
  await evaluate(`(async () => {
    const {openAssignment} = await import('/js/assign.js');
    const {createContext} = await import('/js/context.js');
    window.fx = {};
    for (const name of ['users-response','participations-response','candidates-response','assignment-result','assignment-stale-result','bulk-result']) fx[name] = await (await fetch('/examples/'+name+'.json')).json();
    window.ctx = createContext(); ctx.switchUser(fx['users-response'].items[0]);
    window.posts = []; window.handoffs = [];
    window.launch = (mode = 'success') => {
      window.candidateResolve = null; window.postResolve = null;
      const client = {
        getCandidates: () => mode === 'delayed' ? new Promise(resolve => candidateResolve = resolve) : mode === 'error' ? Promise.reject(new Error('HTTP 503')) : Promise.resolve({...fx['candidates-response'], items: mode === 'empty' ? [] : fx['candidates-response'].items}),
        assign: items => { posts.push(items); return new Promise((resolve,reject) => { postResolve = resolve; window.postReject = reject; }); }
      };
      openAssignment({client, context:ctx, session:fx['participations-response'].session, participation:fx['participations-response'].items[0], onResult: async (result,message) => { handoffs.push({result,message}); }});
    };
  })()`);
  for (const mode of ['empty', 'error']) {
    await evaluate(`launch('${mode}')`);
    await waitFor(`!document.querySelector('dialog p[role=status]').textContent.includes('laden?')`);
    assert.equal(await evaluate(`document.querySelector('dialog .primary').disabled`), true);
    await screenshot(`s04-${mode}.png`);
    await key('Escape','Escape',27);
  }
  await evaluate(`launch('delayed')`);
  await screenshot('s04-loading.png');
  await evaluate(`ctx.switchUser(fx['users-response'].items[1]); candidateResolve(fx['candidates-response'])`);
  await waitFor(`!document.querySelector('dialog')`);
  assert.equal(await evaluate(`posts.length`), 0);
  for (const outcome of ['assignment-stale-result', 'qualification', 'connection', 'assignment-result']) {
    await evaluate(`launch()`);
    await waitFor(`document.querySelector('#assignment-assessor')?.options.length === 4`);
    await evaluate(`var c=document.querySelector('#assignment-assessor'); c.selectedIndex=1;c.dispatchEvent(new Event('change'));document.querySelector('dialog .primary').click();document.querySelector('dialog .primary').click()`);
    assert.equal(await evaluate(`posts.length`), 1);
    if (outcome === 'connection') await evaluate(`postReject(new Error('connection lost'))`);
    else if (outcome === 'qualification') await evaluate(`postResolve({results:[fx['bulk-result'].results[2]]})`);
    else await evaluate(`postResolve(fx['${outcome}'])`);
    await waitFor(`!document.querySelector('dialog')`);
    const message = await evaluate(`handoffs.at(-1).message`);
    assert.match(message, outcome === 'connection' ? /Uitkomst niet bevestigd/ : outcome === 'qualification' ? /niet meer bevoegd/ : outcome === 'assignment-stale-result' ? /gewijzigd/ : /lokaal geregistreerd/);
    await evaluate(`posts=[]`);
  }
  await evaluate(`launch()`);
  await waitFor(`document.querySelector('#assignment-assessor')?.options.length === 4`);
  await evaluate(`var c=document.querySelector('#assignment-assessor');c.selectedIndex=1;c.dispatchEvent(new Event('change'));document.querySelector('dialog .primary').click();ctx.switchUser(fx['users-response'].items[0]);postResolve(fx['assignment-result'])`);
  await waitFor(`!document.querySelector('dialog')`);
  assert.equal(await evaluate(`handoffs.length`), 4, 'old user POST response ignored');
  await evaluate(`posts=[]; launch()`);
  await waitFor(`document.querySelector('#assignment-assessor')?.options.length === 4`);
  await evaluate(`var c=document.querySelector('#assignment-assessor'); c.selectedIndex=1;c.dispatchEvent(new Event('change'));document.querySelector('dialog .primary').click()`);
  await key('Escape','Escape',27);
  assert.equal(await evaluate(`!!document.querySelector('dialog[open]')`), true, 'Escape blocked during submission');
  await evaluate(`ctx.navigate('dashboard'); postReject(new Error('late failure'))`);
  await waitFor(`!document.querySelector('dialog')`);
  assert.deepEqual(runtimeErrors, []);
  console.log('PASS: S04 opening, candidates, empty/error/loading, keyboard/Escape/focus, no-selection, cancel without mutation, double-click, success/transfer, conflict, revoked qualification, connection uncertainty, user switching and late GET/POST responses');
} finally {
  socket?.close();
  browser.kill();
  // Chrome helper processes can release profile files slightly after the parent.
  try { await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }
  catch { console.warn(`Temporary browser profile remains: ${profile}`); }
}

