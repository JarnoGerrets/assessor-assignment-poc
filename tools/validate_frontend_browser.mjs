// Dependency-free Chrome/Edge validation using the browser's DevTools protocol.
// Start preview_frontend.py first. Node 22+; no npm install or build step.
import assert from 'node:assert/strict';
import { validateNavigation } from './navigation_browser.mjs';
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
    // Independent fixtures share a CDP target. Keep the preference for actual reloads.
    await evaluate(`if (location.origin === ${JSON.stringify(origin)}) sessionStorage.removeItem('assessorAssignment.demoUserId')`);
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
  const assertTableCard = async (selector, footerInset, cellInset) => {
    assert.deepEqual(await evaluate(`{
      const card = document.querySelector(${JSON.stringify(selector)});
      const viewport = card.querySelector('.session-scroll');
      const footer = card.querySelector('.session-footer');
      const bounds = card.getBoundingClientRect();
      const inside = viewport.getBoundingClientRect();
      const cardStyle = getComputedStyle(card);
      const footerStyle = getComputedStyle(footer);
      const rows = [...viewport.querySelectorAll('tr')];
      ({
        edgeToEdge: rows.every(row => {
          const first = row.cells[0].getBoundingClientRect();
          const last = row.cells[row.cells.length - 1].getBoundingClientRect();
          return first.left === inside.left && last.right === inside.right;
        }) && inside.left === bounds.left + card.clientLeft && inside.right === bounds.right - card.clientLeft &&
          inside.top === bounds.top + card.clientTop,
        rounded: cardStyle.overflow === 'hidden' && parseFloat(cardStyle.borderTopLeftRadius) > 0,
        divider: rows.every(row => [...row.cells].every(cell => getComputedStyle(cell).borderBottomWidth === '1px')),
        cellInsets: [getComputedStyle(rows[0].cells[0]).paddingInlineStart, getComputedStyle(rows[1].cells[rows[1].cells.length - 1]).paddingInlineEnd],
        footerInsets: [footerStyle.paddingInlineStart, footerStyle.paddingInlineEnd, cardStyle.paddingBlockEnd],
        fits: viewport.scrollWidth <= viewport.clientWidth && document.documentElement.scrollWidth <= innerWidth,
      });
    }`), { edgeToEdge: true, rounded: true, divider: true, cellInsets: [cellInset, cellInset],
      footerInsets: Array(3).fill(footerInset), fits: true });
  };
  await cdp('Page.enable');
  await cdp('Runtime.enable');
  await cdp('Network.enable');
  await validateNavigation({ cdp, evaluate, waitFor, screenshot, key, navigate });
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
  assert.deepEqual(await evaluate(`Array.from(document.querySelectorAll('[data-page]'), a => a.textContent.trim())`),
    ['Dashboard', 'Toetsmomenten', 'Beoordelaars']);
  for (const page of ['toetsmomenten', 'beoordelaars']) {
    await key('Tab', 'Tab', 9);
    assert.equal(await evaluate('document.activeElement.dataset.page'), page);
    assert.equal(await evaluate('getComputedStyle(document.activeElement).outlineWidth'), '3px');
  }
  for (const page of ['toetsmomenten', 'beoordelaars', 'dashboard']) {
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
  console.log('PASS: example mode, original images, three keyboard destinations, focus, five users, desktop widths');

  // Keep the canonical example fixture intact. Close the first session for this page only.
  const override = await cdp('Page.addScriptToEvaluateOnNewDocument', { source: `
    const originalFetch = window.fetch;
    window.fetch = async (path, options) => {
      const response = await originalFetch(path, options);
      if (path !== '/examples/scenarios.json') return response;
      const scenario = await response.json();
      scenario.sourceFacts.sessions[0].status = 'completed';
      return Response.json(scenario);
    };` });
  await navigate('/?adapter=examples&completed');
  await cdp('Page.removeScriptToEvaluateOnNewDocument', { identifier: override.identifier });
  await waitFor(`document.querySelector('#metric-missingAssignmentCount .metric-value')?.textContent === '26'`);
  assert.equal(await evaluate(`document.querySelector('#metric-attentionSessionCount .metric-value').textContent`), '2');
  for (const [card, selection, count] of [['missingAssignmentCount', 'missing', 2],
    ['attentionSessionCount', 'attention', 2], ['sessionCount', '', 4]]) {
    await evaluate(`document.querySelector('#metric-${card}').focus()`);
    await key('Enter', 'Enter', 13);
    await waitFor(`document.querySelectorAll('.session-overview tbody tr').length === ${count}`);
    assert.equal(await evaluate(`document.querySelector('#session-selection').value`), selection);
    assert.equal(await evaluate(`document.querySelector('tbody').textContent.includes('Afgerond')`), selection === '');
    if (!selection) {
      assert.match(await evaluate(`document.querySelector('tbody').textContent`), /Afgerond.*0 van 3 toegewezen/);
    }
    await evaluate(`history.back()`);
    await waitFor(`document.querySelector('#metric-attentionSessionCount')`);
  }
  console.log('PASS: example dashboard excludes completed gaps from both filters and retains regular S02 progress');

  await navigate('/?adapter=examples&s02#toetsmomenten');
  await waitFor(`document.querySelectorAll('tbody tr').length === 4`);
  assert.equal(await evaluate(`Array.from(document.querySelectorAll('.session-overview .assignment-progress'), cell => cell.textContent)
    .filter(text => text === 'Geen deelnemers').length`), 1);
  assert.equal(await evaluate(`document.querySelectorAll('.session-overview progress').length`), 1);
  assert.match(await evaluate(`document.querySelector('.session-overview tbody tr:last-child').textContent`), /DEMO-BULK.*5 van 30/);
  assert.deepEqual(await evaluate(`Array.from(document.querySelectorAll('.session-overview thead th'), cell => cell.textContent)`),
    ['Toetscode', 'Toetsnaam', 'Type', 'Domein', 'Datum / tijd of deadline', 'Voortgang', '']);
  assert.equal(await evaluate(`Array.from(document.querySelectorAll('.session-overview tbody tr')).every(row => {
    const [link] = row.querySelectorAll('a');
    const id = row.dataset.sessionId;
    return row.querySelectorAll('a').length === 1 && link.hash === '#toetsmomenten/' + id &&
      !row.textContent.includes(id) && !link.getAttribute('aria-label').includes(id) && !!link.querySelector('svg');
  })`), true);
  assert.equal(await evaluate(`document.documentElement.scrollWidth <= innerWidth`), true);
  await screenshot('s02-overview.png');
  const submitFilters = async (q, readiness = '') => {
    await evaluate(`document.querySelector('#session-search').value = ${JSON.stringify(q)};
      document.querySelector('#session-readiness').value = ${JSON.stringify(readiness)};
      document.querySelector('.session-filters').requestSubmit();`);
    await waitFor(`document.querySelector('.session-results').getAttribute('aria-busy') === 'false'`);
  };
  await submitFilters(' http-sYs ');
  assert.equal(await evaluate(`document.querySelectorAll('tbody tr').length`), 2);
  await submitFilters('SYSTEMS design', 'notAssigned');
  assert.equal(await evaluate(`document.querySelectorAll('tbody tr').length`), 2);
  const firstId = await evaluate(`document.querySelector('tbody tr').dataset.sessionId`);
  const chosenId = await evaluate(`document.querySelectorAll('tbody tr')[1].dataset.sessionId`);
  assert.notEqual(firstId, chosenId);
  assert.equal(await evaluate(`new Set(Array.from(document.querySelectorAll('tbody .session-row-link'), link => link.getAttribute('aria-label'))).size`), 2);
  await evaluate(`document.querySelector('.session-results .session-scroll').focus()`);
  await key('Tab', 'Tab', 9);
  await key('Tab', 'Tab', 9);
  assert.equal(await evaluate(`document.activeElement.hash`), '#toetsmomenten/' + chosenId);
  assert.equal(await evaluate(`getComputedStyle(document.activeElement, '::after').outlineWidth`), '3px');
  await key('Enter', 'Enter', 13);
  await waitFor(`!!document.querySelector('.panel[data-session-id]')`);
  assert.equal(await evaluate(`document.querySelector('.panel[data-session-id]').dataset.sessionId`), chosenId);
  assert.equal(await evaluate(`location.hash`), '#toetsmomenten/' + chosenId);
  await screenshot('s02-session-boundary.png');
  await evaluate(`history.back()`);
  await waitFor(`document.querySelectorAll('tbody tr').length === 2`);
  assert.equal(await evaluate(`document.querySelector('#session-search').value`), 'SYSTEMS design');
  assert.equal(await evaluate(`document.querySelector('#session-readiness').value`), 'notAssigned');
  await screenshot('s02-filtered.png');
  for (const [width, height] of [[1366, 768], [1920, 1080]]) {
    await cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    await assertTableCard('.session-results', '20px', '32px');
    await evaluate(`document.querySelector('.session-results .session-scroll').focus()`);
    assert.deepEqual(await evaluate(`{
      const { outlineStyle, outlineWidth, outlineOffset } = getComputedStyle(document.activeElement);
      [outlineStyle, outlineWidth, outlineOffset];
    }`), ['solid', '3px', '-3px']);
    await key('Tab', 'Tab', 9);
    assert.equal(await evaluate(`document.activeElement.matches('.session-row-link:focus-visible')`), true);
    assert.equal(await evaluate(`getComputedStyle(document.activeElement, '::after').outlineOffset`), '-3px');
    await screenshot(`table-styling-s02-${width}.png`);
    for (const position of [0.05, 0.5, 0.97]) {
      const point = await evaluate(`{
        const row = document.querySelector('.session-overview tbody tr');
        row.scrollIntoView({ block: 'center' });
        const box = row.getBoundingClientRect();
        ({ x: box.left + box.width * ${position}, y: box.top + box.height / 2 });
      }`);
      await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point });
      assert.equal(await evaluate(`document.querySelector('.session-overview tbody tr').matches(':hover')`), true);
      await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', ...point, button: 'left', clickCount: 1 });
      await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', ...point, button: 'left', clickCount: 1 });
      await waitFor(`document.querySelector('.participant-meta')?.dataset.sessionId === '${firstId}'`);
      assert.equal(await evaluate(`location.hash`), '#toetsmomenten/' + firstId);
      await evaluate(`document.querySelector('.participants > .back-button').focus()`);
      await key('Enter', 'Enter', 13);
      await waitFor(`document.querySelectorAll('tbody tr').length === 2`);
      assert.equal(await evaluate(`document.querySelector('#session-search').value`), 'SYSTEMS design');
      assert.equal(await evaluate(`document.querySelector('#session-readiness').value`), 'notAssigned');
    }
  }
  await cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  assert.equal(await evaluate(`getComputedStyle(document.querySelector('.session-row-link svg')).transitionDuration`), '0s');
  await cdp('Emulation.setEmulatedMedia', { features: [] });

  await submitFilters('portfolio', 'notAssigned');
  await waitFor(`document.querySelector('.session-results').textContent.includes('Geen toetsmomenten gevonden')`);
  await screenshot('s02-empty.png');
  await evaluate(`document.querySelector('[type=reset]').click()`);
  await waitFor(`document.querySelectorAll('tbody tr').length === 4`);
  assert.equal(await evaluate(`document.activeElement.id`), 'session-search');
  await evaluate(`document.querySelector('#session-search').focus()`);
  await key('Tab', 'Tab', 9);
  assert.equal(await evaluate(`document.activeElement.id`), 'session-readiness');
  assert.equal(await evaluate(`getComputedStyle(document.activeElement).outlineWidth`), '3px');
  await submitFilters('Systems', 'notAssigned');
  await evaluate(`document.querySelector('tbody .session-row-link').click()`);
  await waitFor(`!!document.querySelector('.panel[data-session-id]')`);
  await evaluate(`const selector = document.querySelector('#user'); selector.selectedIndex = 1; selector.dispatchEvent(new Event('change'));`);
  await waitFor(`document.querySelector('tbody')?.textContent.includes('HTTP-BUS')`);
  assert.equal(await evaluate(`location.hash`), '#toetsmomenten');
  assert.equal(await evaluate(`document.querySelector('#session-search').value`), '');
  assert.equal(await evaluate(`document.querySelector('#session-readiness').value`), '');
  assert.equal(await evaluate(`document.querySelector('tbody').textContent.includes('HTTP-SYS')`), false);
  const businessHash = await evaluate(`document.querySelector('.session-row-link').hash`);
  await evaluate(`document.querySelector('.session-row-link').click()`);
  await waitFor(`!!document.querySelector('.participants')`);
  await evaluate('window.beforeReload = true');
  await cdp('Page.reload');
  await waitFor(`!window.beforeReload && !!document.querySelector('.participants')`);
  assert.equal(await evaluate('location.hash'), businessHash);
  assert.equal(await evaluate("document.querySelector('#user').value"), names[1]);
  assert.equal(await evaluate("sessionStorage.getItem('assessorAssignment.demoUserId')"), names[1]);
  assert.match(await evaluate("document.querySelector('.participants').textContent"), /HTTP-BUS/);
  await evaluate(`document.querySelector('[data-page=toetsmomenten]').click()`);
  await waitFor(`document.querySelector('tbody')?.textContent.includes('HTTP-BUS')`);
  await evaluate(`document.querySelector('#user').selectedIndex = 2; document.querySelector('#user').dispatchEvent(new Event('change'))`);
  await waitFor(`!!document.querySelector('[role=alert]')`);
  await screenshot('s02-unavailable-domain.png');
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1024, height: 768, deviceScaleFactor: 1, mobile: false });
  await navigate('/?adapter=examples&width=1024#toetsmomenten');
  await waitFor(`document.querySelectorAll('tbody tr').length === 4`);
  assert.equal(await evaluate(`document.documentElement.scrollWidth <= innerWidth`), true);
  await screenshot('s02-desktop-1024.png');
  await evaluate(`Array.from(document.querySelectorAll('tbody tr')).find(row => row.textContent.includes('HTTP-PORT')).querySelector('a').click()`);
  await waitFor(`document.querySelector('.participant-meta')?.textContent.includes('Deadline')`);
  assert.equal(await evaluate(`document.querySelector('.participant-meta .assignment-progress .status-label').textContent`), 'Geen deelnemers');
  assert.equal(await evaluate(`document.querySelector('.participant-meta progress') === null`), true);
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
  console.log('PASS: S02 canonical sessions, full-row clicks at both desktop sizes, accessible links and focus, same-code sessions, filters, browser back, reduced motion and domain cleanup');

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
    .replace('href="css/moments.css"', 'href="/css/moments.css"')
    .replace('href="css/participants.css"', 'href="/css/participants.css"')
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
  await evaluate(`testApp.dispose(); sessionStorage.removeItem('assessorAssignment.demoUserId')`);
  console.log('PASS: page loading/error/retry, data/selection cleanup, dialog closure, late response isolation');

  // Exercise the real S02 loader over HTTP with canonical snapshots and delayed transports.
  await evaluate(`(async () => {
    history.replaceState(null, '', '#toetsmomenten');
    const { startApp } = await import('/js/app.js');
    const { createHttpAdapter } = await import('/js/client.js');
    window.snapshots = {};
    for (const name of ['sessions-response', 'sessions-after-bulk-response', 'sessions-fully-assigned-response', 'sessions-incomplete-response']) {
      snapshots[name] = await (await fetch('/examples/' + name + '.json')).json();
    }
    window.sessionRequests = [];
    window.sessionApp = startApp({ adapter: createHttpAdapter({ fetchImpl: (path, options) => {
      if (path === '/api/users') return Promise.resolve(Response.json(fixture));
      return new Promise(resolve => sessionRequests.push({ path, options, resolve }));
    } }) });
  })()`);
  await waitFor('sessionRequests.length === 1');
  assert.equal(await evaluate(`document.querySelector('#page').getAttribute('aria-busy')`), 'true');
  await screenshot('s02-loading.png');
  const snapshots = [
    ['sessions-response', 'Nog niet toegewezen', 'neutral', null, false, 'unassigned', '0 van 3 toegewezen'],
    ['sessions-after-bulk-response', '2 van 3 toegewezen', 'warning', [2, 3, '2 van 3 toegewezen'], false, 'partial'],
    ['sessions-fully-assigned-response', 'Volledig toegewezen', 'positive', null, true, 'full', '3 van 3 toegewezen'],
    ['sessions-incomplete-response', 'Brongegevens onbeschikbaar', 'warning', null, false, 'incomplete'],
  ];
  const progressLayouts = new Map();
  for (let i = 0; i < snapshots.length; i++) {
    if (i) {
      await evaluate(`sessionApp.context.navigate('toetsmomenten')`);
      await waitFor(`sessionRequests.length === ${i + 1}`);
    }
    await evaluate(`sessionRequests.at(-1).resolve(Response.json(snapshots[${JSON.stringify(snapshots[i][0])}]))`);
    await waitFor(`document.querySelectorAll('tbody tr').length === 3`);
    assert.deepEqual(await evaluate(`Array.from(document.querySelectorAll('.session-overview tbody tr'), row => row.dataset.sessionId)`),
      await evaluate(`snapshots[${JSON.stringify(snapshots[i][0])}].items.map(session => session.sessionId)`));
    const [, label, tone, bar, checkmark, state, actualCount = null] = snapshots[i];
    assert.deepEqual(await evaluate(`{
      const cell = document.querySelector('tbody .assignment-progress');
      const bar = cell.querySelector('progress');
      [cell.firstElementChild.textContent, cell.matches('.tone-${tone}') || !!cell.querySelector('.tone-${tone}'),
        bar ? [bar.value, bar.max, bar.getAttribute('aria-label')] : null,
        !!cell.querySelector('svg[aria-hidden=true]'), cell.querySelector('.sr')?.textContent.trim() ?? null];
    }`), [label, true, bar, checkmark, actualCount ? `(${actualCount})` : null]);
    if (i === 0) {
      assert.equal(await evaluate(`{
        const [zero, empty] = document.querySelectorAll('tbody .assignment-progress');
        getComputedStyle(zero.firstElementChild).color === getComputedStyle(document.body).color &&
          getComputedStyle(empty.firstElementChild).color !== getComputedStyle(zero.firstElementChild).color;
      }`), true);
    }
    assert.equal(await evaluate(`document.querySelector('tbody tr:nth-child(2) progress') === null`), true);
    assert.equal(await evaluate(`document.querySelector('tbody tr:nth-child(2) .assignment-progress .tone-neutral').textContent`), 'Geen deelnemers');
    if (i === 1) {
      await screenshot('s02-partially-assigned.png');
    }
    if (i === 2) await screenshot('s02-fully-assigned.png');
    if (i === 3) await screenshot('s02-incomplete-source.png');
    for (const [width, height] of [[1366, 600], [1366, 768], [1920, 1080]]) {
      await cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
      assert.equal(await evaluate(`{
        const viewport = document.querySelector('.session-results .session-scroll');
        viewport.scrollWidth <= viewport.clientWidth && viewport.getBoundingClientRect().bottom < innerHeight;
      }`), true);
      const progressBounds = await evaluate(`{
        const cell = document.querySelector('tbody .assignment-progress');
        const column = cell.closest('td').getBoundingClientRect();
        [column.left, column.width, cell.closest('tr').getBoundingClientRect().height];
      }`);
      if (i === 0) progressLayouts.set(`${width}x${height}`, progressBounds);
      else assert.deepEqual(progressBounds, progressLayouts.get(`${width}x${height}`));
      if (height !== 600) await screenshot(`poc35-s02-${state}-${width}.png`);
    }
    await cdp('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
  }
  // Missing time remains unknown rather than being filled from another field.
  await evaluate(`sessionApp.context.navigate('toetsmomenten')`);
  await waitFor('sessionRequests.length === 5');
  await evaluate(`const missingTime = structuredClone(snapshots['sessions-incomplete-response']); missingTime.items[0].startsAt = null;
    missingTime.items[2].validAssignmentCount = null;
    sessionRequests.at(-1).resolve(Response.json(missingTime));`);
  await waitFor(`document.querySelector('tbody')?.textContent.includes('Tijdstip onbekend')`);
  assert.equal(await evaluate(`document.querySelector('tbody tr:nth-child(3) .assignment-progress').textContent`), 'Voortgang onbekend');
  assert.equal(await evaluate(`document.querySelector('tbody tr:nth-child(3) progress')`), null);
  await screenshot('s02-missing-time.png');

  await evaluate(`document.querySelector('#session-search').value = 'Systems'; document.querySelector('.session-filters').requestSubmit()`);
  await waitFor('sessionRequests.length === 6');
  assert.equal(await evaluate(`document.querySelector('.session-results').textContent.includes('HTTP-SYS')`), false);
  await screenshot('s02-filter-loading.png');
  await evaluate(`sessionRequests.at(-1).resolve(Response.json({ message: 'Tijdelijke API-fout' }, {status:503}))`);
  await waitFor(`document.querySelector('[role=alert]')?.textContent.includes('Tijdelijke API-fout')`);
  assert.equal(await evaluate(`document.querySelector('#session-search').value`), 'Systems');
  assert.equal(await evaluate(`document.querySelector('#example-mode').hidden`), true);
  await screenshot('s02-http-error.png');
  await evaluate(`document.querySelector('.session-results button').click()`);
  await waitFor('sessionRequests.length === 7');
  assert.equal(await evaluate(`sessionRequests.at(-1).path`), '/api/sessions?q=Systems');
  await evaluate(`{ const user = document.querySelector('#user'); user.selectedIndex = 1; user.dispatchEvent(new Event('change')); }`);
  await waitFor('sessionRequests.length === 8');
  assert.equal(await evaluate(`sessionRequests[6].options.signal.aborted`), true);
  assert.equal(await evaluate(`sessionRequests[7].path`), '/api/sessions');
  assert.equal(await evaluate(`sessionRequests[7].options.headers.get('X-Demo-User-Id')`), names[1]);
  await evaluate(`sessionRequests[6].resolve(Response.json(snapshots['sessions-fully-assigned-response']))`);
  assert.equal(await evaluate(`document.querySelector('#page').textContent.includes('HTTP-SYS')`), false);
  await evaluate(`sessionRequests[7].resolve(Response.json({message:'Nieuwe context niet beschikbaar'}, {status:503}))`);
  await waitFor(`!!document.querySelector('#session-search')`);
  assert.equal(await evaluate(`document.querySelector('#session-search').value`), '');
  assert.equal(await evaluate(`document.querySelector('#page').textContent.includes('HTTP-SYS')`), false);
  await evaluate(`sessionApp.dispose(); sessionStorage.removeItem('assessorAssignment.demoUserId')`);
  console.log('PASS: all supplied session snapshots, five readiness states, accessible progress, missing counts/time, HTTP errors/retry, delayed previous-user response');

  // S03 uses the real loader with controlled HTTP snapshots. Derived records exist only in this test.
  await evaluate(`(async () => {
    const { startApp } = await import('/js/app.js');
    const { createHttpAdapter } = await import('/js/client.js');
    window.participantSnapshots = {};
    for (const name of ['participations-response', 'resit-participations-response', 'bulk-interrupted-participations-response',
      'assignment-preserved-details-response', 'assignment-preserved-history-response']) {
      participantSnapshots[name] = await (await fetch('/examples/' + name + '.json')).json();
    }
    window.participantRequests = [];
    window.detailRequests = [];
    window.serveDetailReturn = false;
    history.replaceState(null, '', '#toetsmomenten');
    window.participantApp = startApp({ adapter: createHttpAdapter({ fetchImpl: (path, options) => {
      if (path === '/api/users') return Promise.resolve(Response.json(fixture));
      if (path === '/api/sessions') return Promise.resolve(Response.json(snapshots['sessions-response']));
      if (path.startsWith('/api/participations/')) return new Promise(resolve => detailRequests.push({ path, options, resolve }));
      if (serveDetailReturn) return Promise.resolve(Response.json(mixedParticipants));
      return new Promise(resolve => participantRequests.push({ path, options, resolve }));
    } }) });
  })()`);
  await waitFor(`document.querySelectorAll('tbody tr').length === 3`);
  await evaluate(`document.querySelector('tbody .session-row-link').click()`);
  await waitFor('participantRequests.length === 1');
  const mainSessionId = await evaluate(`participantSnapshots['participations-response'].session.sessionId`);
  assert.equal(await evaluate(`participantRequests[0].path`), `/api/sessions/${mainSessionId}/participations`);
  assert.equal(await evaluate(`participantRequests[0].options.headers.get('X-Demo-User-Id')`), names[0]);
  assert.equal(await evaluate(`document.querySelector('tbody') === null`), true);
  await screenshot('s03-loading.png');
  await evaluate(`{
    const mixed = structuredClone(participantSnapshots['bulk-interrupted-participations-response']);
    mixed.items[0] = structuredClone(participantSnapshots['assignment-preserved-details-response'].participation);
    mixed.items[1].student = structuredClone(mixed.items[0].student);
    mixed.items[1].studentId = mixed.items[0].studentId;
    mixed.items[1].isResit = true;
    const participationId = crypto.randomUUID();
    const studentId = crypto.randomUUID();
    const assigned = mixed.items[0];
    mixed.items.push({ ...mixed.items[3], participationId, studentId,
      student: { studentId, studentNumber: 'HTTP-005', displayName: 'Eli Example' },
      activeAssignment: { ...assigned.activeAssignment, participationId, assignmentId: crypto.randomUUID() },
      revision: assigned.revision, assignmentValidity: 'invalid', availableActions: ['terminate'],
      transfer: { ...assigned.transfer, participationId, eventId: crypto.randomUUID() },
    });
    mixed.totalCount = mixed.items.length;
    window.mixedParticipants = mixed;
    participantRequests[0].resolve(Response.json(mixed));
  }`);
  await waitFor(`document.querySelectorAll('.participants tbody tr').length === 5`);
  assert.equal(await evaluate(`document.querySelector('.participant-meta progress').getAttribute('aria-label')`), '1 van 3 toegewezen');
  assert.equal(await evaluate(`document.querySelector('.result-examples') === null`), true);
  assert.equal(await evaluate(`document.querySelector('[aria-current=page]').dataset.page`), 'toetsmomenten');
  assert.equal(await evaluate(`document.querySelectorAll('tbody tr input:disabled').length`), 1);
  assert.match(await evaluate(`document.querySelector('tbody').textContent`), /Toegewezen.*Geldig.*Herkansing.*Zonder toewijzing.*Uitgetekend/s);
  assert.deepEqual(await evaluate(`Array.from(document.querySelectorAll('.participants tbody tr:first-child .status-label'),
    status => [status.textContent, status.classList[1]])`),
    [['Ingetekend', 'tone-neutral'], ['Toegewezen', 'tone-neutral'], ['Geldig', 'tone-positive']]);
  assert.deepEqual(await evaluate(`Array.from(document.querySelectorAll('.participants tbody tr:nth-child(2) .status-label'),
    status => [status.textContent, status.classList[1]])`),
    [['Ingetekend', 'tone-neutral'], ['Zonder toewijzing', 'tone-neutral'], ['Niet van toepassing', 'tone-neutral']]);
  assert.equal(await evaluate(`document.querySelector('#page').textContent.includes(mixedParticipants.items[0].participationId)`), false);
  await screenshot('s03-overview.png');
  const participantSearch = async (q = '', status = '', assessor = '') => {
    await evaluate(`document.querySelector('#participant-search').value = ${JSON.stringify(q)};
      document.querySelector('#participant-status').value = ${JSON.stringify(status)};
      document.querySelector('#participant-assessor').value = ${JSON.stringify(assessor)};
      document.querySelector('.participants form').requestSubmit()`);
  };
  const selectAllState = () => evaluate(`{
    const { checked, indeterminate, disabled } = document.querySelector('#participant-select-all');
    ({ checked, indeterminate, disabled });
  }`);
  const participantRow = index => `document.querySelectorAll('.participant-table tbody tr')[${index}]`;
  const participantPointer = async (index, target, click = true) => {
    const point = await evaluate(`{
      const row = ${participantRow(index)};
      const target = ${typeof target === 'number' ? `row.cells[${target}]` : `row.querySelector(${JSON.stringify(target)})`};
      target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      const box = target.getBoundingClientRect();
      const x = ${target === 8 ? 'box.left + 3' : 'box.left + box.width / 2'};
      const y = box.top + box.height / 2;
      const hit = document.elementFromPoint(x, y);
      ({ x, y, hitsTarget: target.contains(hit) && ${target === 8 ? "!hit.closest('button')" : 'true'} });
    }`);
    const { x, y, hitsTarget } = point;
    assert.equal(hitsTarget, true, `pointer hits row ${index}, target ${target}`);
    await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
    if (click) {
      await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
      await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
    }
  };
  const assertParticipantSelection = async (...indices) => {
    assert.deepEqual(await evaluate(`Array.from(participantApp.context.selections)`),
      await evaluate(`${JSON.stringify(indices)}.map(index => mixedParticipants.items[index].participationId)`));
    assert.deepEqual(await evaluate(`Array.from(document.querySelectorAll('.participant-table tbody tr'),
      row => [row.querySelector('input').checked, row.classList.contains('is-selected')])`),
      Array.from({ length: 5 }, (_, index) => [indices.includes(index), indices.includes(index)]));
    if (indices.length) {
      assert.equal(await evaluate(`document.querySelector('.participant-selection > p').textContent`), `${indices.length} geselecteerd`);
    }
  };
  const background = index => `getComputedStyle(${participantRow(index)}).backgroundColor`;
  const assertAccents = async (...indices) => {
    assert.deepEqual(await evaluate(`Array.from(document.querySelectorAll('.participant-table tbody tr > :first-child'),
      cell => getComputedStyle(cell).boxShadow)`),
      Array.from({ length: 5 }, (_, index) => indices.includes(index) ? 'rgb(56, 39, 142) 3px 0px 0px 0px inset' : 'none'));
  };
  const columnLayout = () => evaluate(`Array.from(document.querySelectorAll('.participant-table thead th'), cell => {
    const { left, width } = cell.getBoundingClientRect();
    return [left, width];
  })`);
  const parkPointer = () => cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 230, y: 100 });
  for (const [width, height] of [[1366, 768], [1920, 1080]]) {
    await cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    await assertTableCard('.participant-table', '12px', '22px');
    await evaluate(`window.scrollTo(0, Math.max(0, document.querySelector('.participant-table').getBoundingClientRect().bottom + scrollY - innerHeight + 12))`);
    const columns = await columnLayout();
    await parkPointer();
    await assertParticipantSelection();
    await assertAccents();
    await screenshot(`table-styling-s03-none-${width}.png`);
    await participantPointer(0, 2, false);
    await waitFor(`${background(0)} === 'rgb(244, 241, 251)'`);
    assert.equal(await evaluate(`getComputedStyle(${participantRow(0)}.cells[2]).cursor`), 'pointer');
    const rowTop = await evaluate(`${participantRow(0)}.getBoundingClientRect().top`);
    await participantPointer(0, 2);
    await assertParticipantSelection(0);
    assert.equal(await evaluate(`${participantRow(0)}.getBoundingClientRect().top`), rowTop);
    await waitFor(`${background(0)} === 'rgb(222, 208, 242)'`);
    await assertAccents(0);
    assert.deepEqual(await columnLayout(), columns);
    await screenshot(`table-styling-s03-one-${width}.png`);
    await participantPointer(0, 7);
    await assertParticipantSelection();
    await participantPointer(0, 'input');
    await assertParticipantSelection(0);
    await participantPointer(1, 2);
    await assertParticipantSelection(0, 1);
    await participantPointer(2, 2, false);
    await waitFor(`${background(2)} === 'rgb(244, 241, 251)' && ${background(0)} === 'rgb(232, 220, 247)'`);
    await assertAccents(0, 1);
    await screenshot(`poc35-s03-row-selection-${width}.png`);
    await participantPointer(0, 8);
    await assertParticipantSelection(0, 1);
    assert.equal(await evaluate(`getComputedStyle(${participantRow(0)}.cells[8]).cursor`), 'auto');
    await participantPointer(3, 2);
    await assertParticipantSelection(0, 1);
    assert.equal(await evaluate(`${participantRow(3)}.querySelector('input').disabled`), true);
    assert.equal(await evaluate(`getComputedStyle(${participantRow(3)}.cells[2]).cursor`), 'auto');
    assert.equal(await evaluate(background(3)), 'rgba(0, 0, 0, 0)');
    assert.equal(await evaluate('location.hash'), '#toetsmomenten/' + mainSessionId);
    assert.equal(await evaluate('detailRequests.length'), 0);
    await participantPointer(1, 2);
    await participantPointer(2, 2);
    await assertParticipantSelection(0, 2);
    await assertAccents(0, 2);
    await parkPointer();
    await waitFor(`${background(2)} === 'rgb(232, 220, 247)'`);
    await screenshot(`table-styling-s03-separated-${width}.png`);
    await participantPointer(1, 2);
    await participantPointer(4, 2);
    await assertParticipantSelection(0, 2, 1, 4);
    await assertAccents(0, 1, 2, 4);
    await parkPointer();
    await waitFor(`${background(4)} === 'rgb(232, 220, 247)'`);
    assert.deepEqual(await columnLayout(), columns);
    await evaluate(`document.querySelector('#participant-select-all').focus()`);
    await key('Tab', 'Tab', 9);
    assert.equal(await evaluate(`document.activeElement === ${participantRow(0)}.querySelector('input') && document.activeElement.matches(':focus-visible')`), true);
    assert.equal(await evaluate(`getComputedStyle(document.activeElement).outlineWidth`), '3px');
    await key('Tab', 'Tab', 9);
    assert.equal(await evaluate(`document.activeElement === ${participantRow(0)}.querySelector('button') && document.activeElement.matches(':focus-visible')`), true);
    assert.equal(await evaluate(`getComputedStyle(document.activeElement).outlineWidth`), '3px');
    await screenshot(`table-styling-s03-all-${width}.png`);
    await evaluate(`document.querySelector('.clear-selection').click()`);
    await participantPointer(4, 2);
    await assertParticipantSelection(4);
    for (const [action, disabled] of [['assign', true], ['replace', true], ['terminate', false]]) {
      assert.equal(await evaluate(`document.querySelector('[data-action=${action}]').disabled`), disabled);
    }
    await participantPointer(4, 2);
    await assertParticipantSelection();
  }
  await cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  assert.equal(await evaluate(`getComputedStyle(${participantRow(0)}).transitionDuration`), '0s');
  await cdp('Emulation.setEmulatedMedia', { features: [] });
  await evaluate(`${participantRow(0)}.querySelector('input').focus()`);
  await key(' ', 'Space', 32);
  await assertParticipantSelection(0);
  assert.equal(await evaluate(`document.activeElement === ${participantRow(0)}.querySelector('input')`), true);
  await evaluate('serveDetailReturn = true');
  for (const index of [0, 3]) {
    await participantPointer(index, 'button');
    await waitFor('detailRequests.length === 1');
    const openedId = await evaluate(`mixedParticipants.items[${index}].participationId`);
    assert.equal(await evaluate('detailRequests[0].path'), `/api/participations/${openedId}`);
    assert.deepEqual(await evaluate('Array.from(participantApp.context.selections)'),
      await evaluate('[mixedParticipants.items[0].participationId]'));
    await evaluate(`detailRequests[0].resolve(Response.json({ session: mixedParticipants.session, participation: mixedParticipants.items[${index}] }))`);
    await waitFor('detailRequests.length === 2');
    await evaluate(`{
      const { participationId, revision, student } = mixedParticipants.items[${index}];
      detailRequests[1].resolve(Response.json({ participationId, revision, student, assignments: [], audit: [] }));
    }`);
    await waitFor(`!!document.querySelector('.details-history')`);
    await evaluate(`document.querySelector('.participation-details .back-button').click()`);
    await waitFor(`document.querySelectorAll('.participant-table tbody tr').length === 5`);
    await assertParticipantSelection(0);
    assert.equal(await evaluate(`document.activeElement === ${participantRow(index)}.querySelector('button')`), true);
    await evaluate('detailRequests.length = 0');
  }
  await evaluate(`serveDetailReturn = false; document.querySelector('.clear-selection').click()`);
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
  console.log('PASS: full-width S02 and S03 tables, all S03 selection styles, stable columns, keyboard focus, Details isolation and return, reduced motion and both desktop sizes');
  await evaluate(`document.querySelector('tbody input').click()`);
  assert.equal(await evaluate(`participantApp.context.selections.size`), 1);
  assert.deepEqual(await selectAllState(), { checked: false, indeterminate: true, disabled: false });
  assert.equal(await evaluate(`document.querySelector('[data-action=assign]').disabled`), true);
  assert.equal(await evaluate(`document.querySelector('[data-action=replace]').disabled`), false);
  assert.equal(await evaluate(`document.querySelector('[data-action=terminate]').disabled`), false);
  assert.deepEqual(await evaluate(`Array.from(document.querySelectorAll('.participant-actions button'), button => button.textContent)`),
    ['Toewijzen', 'Beoordelaar wijzigen', 'Beëindigen']);
  assert.equal(await evaluate(`document.querySelector('[data-action=assign]').getAttribute('aria-describedby')`), 'participant-action-hint');
  assert.equal(await evaluate(`document.querySelectorAll('.participant-action-hint').length`), 1);
  const assessorId = await evaluate(`mixedParticipants.items[0].activeAssignment.assessor.assessorId`);
  await participantSearch('Ada', 'assigned', assessorId);
  await evaluate(`document.querySelector('tbody tr button').focus()`);
  assert.equal(await evaluate(`document.activeElement.textContent`), 'Details');
  await key(' ', 'Space', 32);
  await waitFor(`detailRequests.length === 1`);
  const detailId = await evaluate(`mixedParticipants.items[0].participationId`);
  assert.match(await evaluate(`document.querySelector('#page [role=status]').textContent`), /Deelname laden/);
  await evaluate(`detailRequests[0].resolve(Response.json(participantSnapshots['assignment-preserved-details-response']));`);
  await waitFor(`detailRequests.length === 2 && !!document.querySelector('.details-current')`);
  assert.deepEqual(await evaluate(`detailRequests.map(({ path, options }) => [path, options.method, options.headers.get('X-Demo-User-Id')])`),
    [[`/api/participations/${detailId}`, 'GET', names[0]], [`/api/participations/${detailId}/history`, 'GET', names[0]]]);
  assert.match(await evaluate(`document.querySelector('.participation-details > p[role=status]').textContent`), /wijzigingsoverzicht laden/);
  assert.match(await evaluate(`document.querySelector('.details-current').textContent`), /Alex Example.*Geldig/);
  assert.equal(await evaluate(`document.querySelector('.details-facts .tone-positive').textContent`), 'Geldig');
  assert.equal(await evaluate(`document.querySelector('.details-facts .tone-waiting').textContent`), 'Wacht op verzending');
  assert.match(await evaluate(`document.querySelector('.details-identity').textContent`), /Ada Example.*HTTP-001.*Eerste poging.*Ingetekend/);
  await evaluate(`detailRequests[1].resolve(Response.json({error: {code: 'resourceNotFound'}}, {status:404}));`);
  await waitFor(`document.querySelector('.participation-details [role=alert]:not([hidden])')?.textContent.includes('wijzigingsoverzicht')`);
  await evaluate(`document.querySelector('.participation-details [role=alert]:not([hidden]) + button').click()`);
  await waitFor(`detailRequests.length === 3`);
  await evaluate(`detailRequests[2].resolve(Response.json(participantSnapshots['assignment-preserved-details-response']));`);
  await waitFor(`detailRequests.length === 4`);
  await evaluate(`detailRequests[3].resolve(Response.json(participantSnapshots['assignment-preserved-history-response']));`);
  await waitFor(`!!document.querySelector('.details-history tbody tr')`);
  assert.equal(await evaluate(`document.querySelector('.details-audit tbody tr').cells[0].textContent`), 'Toegewezen');
  await evaluate(`serveDetailReturn = true; document.querySelector('.participation-details .back-button').click()`);
  await waitFor(`!!document.querySelector('.participants tbody tr')`);
  assert.equal(await evaluate(`document.activeElement.textContent`), 'Details');
  assert.equal(await evaluate(`participantApp.context.selections.size`), 1);
  assert.deepEqual(await evaluate(`['search', 'status', 'assessor'].map(field => document.querySelector('#participant-' + field).value)`),
    ['Ada', 'assigned', assessorId]);

  await participantSearch('Ada', 'notAssigned');
  await evaluate(`detailRequests.length = 0; document.querySelector('tbody button').click()`);
  await waitFor(`detailRequests.length === 1`);
  await evaluate(`detailRequests[0].resolve(Response.json({ session: mixedParticipants.session, participation: mixedParticipants.items[1] }))`);
  await waitFor(`detailRequests.length === 2`);
  await evaluate(`{ const { participationId, revision, student } = mixedParticipants.items[1];
    detailRequests[1].resolve(Response.json({ participationId, revision, student, assignments: [], audit: [] })); }`);
  await waitFor(`!!document.querySelector('.details-history')`);
  assert.match(await evaluate(`document.querySelector('.details-identity').textContent`), /Ada Example.*Herkansing/);
  assert.match(await evaluate(`document.querySelector('.details-history').textContent`), /nog geen beoordelaars toegewezen/);
  assert.match(await evaluate(`document.querySelector('.details-audit').textContent`), /nog geen wijzigingen/);
  assert.equal(await evaluate(`document.querySelector('.participation-details [role=alert]:not([hidden])')`), null);
  await evaluate(`document.querySelector('.participation-details .back-button').click()`);
  await waitFor(`!!document.querySelector('.participants tbody tr')`);
  await evaluate(`detailRequests.length = 0; document.querySelector('tbody button').click()`);
  await waitFor(`detailRequests.length === 1`);
  await evaluate(`detailRequests[0].resolve(Response.json({
    session: { ...mixedParticipants.session, startsAt: null },
    participation: { ...mixedParticipants.items[1], student: null, assignmentValidity: 'unavailable', availableActions: [] }
  }));`);
  await waitFor(`detailRequests.length === 2 && !!document.querySelector('.details-current')`);
  await evaluate(`{
    const { participationId, revision } = mixedParticipants.items[1];
    detailRequests[1].resolve(Response.json({ participationId, revision, student: null, assignments: [], audit: [] }));
  }`);
  await waitFor(`!!document.querySelector('.details-history')`);
  assert.match(await evaluate(`document.querySelector('.details-identity').textContent`), /Studentgegevens ontbreken.*Tijdstip onbekend/);
  assert.equal(await evaluate(`document.querySelector('.details-facts .tone-warning').textContent`), 'Geldigheid onbekend');
  assert.equal(await evaluate(`document.querySelector('.details-actions')`), null);
  await evaluate(`document.querySelector('.participation-details .back-button').click()`);
  await waitFor(`!!document.querySelector('.participants tbody tr')`);
  await evaluate(`serveDetailReturn = false`);
  await participantSearch(' ADA ', 'notAssigned');
  assert.equal(await evaluate(`document.querySelectorAll('tbody tr').length`), 1);
  assert.match(await evaluate(`document.querySelector('.participant-toolbar').textContent`), /1.*buiten het huidige filter/);
  await evaluate(`document.querySelector('#participant-select-all').click()`);
  assert.equal(await evaluate(`participantApp.context.selections.size`), 2);
  for (const action of ['assign', 'replace', 'terminate']) {
    assert.equal(await evaluate(`document.querySelector('[data-action=${action}]').disabled`), true);
  }
  await screenshot('s03-hidden-mixed-selection.png');
  await participantSearch('alex', 'assigned', await evaluate(`mixedParticipants.items[0].activeAssignment.assessor.assessorId`));
  assert.equal(await evaluate(`document.querySelectorAll('tbody tr').length`), 2);
  await evaluate(`document.querySelector('.clear-selection').click(); document.querySelector('#participant-select-all').click()`);
  assert.deepEqual(await evaluate(`Array.from(participantApp.context.selections)`),
    await evaluate(`[mixedParticipants.items[0].participationId]`), 'select-all only selects visible enrolled participants');
  assert.deepEqual(await selectAllState(), { checked: true, indeterminate: false, disabled: false });
  await evaluate(`document.querySelector('#participant-select-all').click()`);
  await participantSearch('', 'withdrawn');
  assert.equal(await evaluate(`document.querySelectorAll('tbody tr').length`), 2);
  assert.deepEqual(await selectAllState(), { checked: false, indeterminate: false, disabled: true });
  assert.deepEqual(await evaluate(`Array.from(document.querySelectorAll('tbody input'), input => input.disabled)`), [true, false]);
  await evaluate(`document.querySelector('#participant-select-all').click()`);
  assert.equal(await evaluate(`participantApp.context.selections.size`), 0);
  await evaluate(`document.querySelector('tbody input:not(:disabled)').click()`);
  assert.equal(await evaluate(`document.querySelector('.participant-selection > p').textContent`), '1 geselecteerd');
  assert.deepEqual(await selectAllState(), { checked: false, indeterminate: false, disabled: true });
  for (const [action, disabled] of [['assign', true], ['replace', true], ['terminate', false]]) {
    assert.equal(await evaluate(`document.querySelector('[data-action=${action}]').disabled`), disabled);
  }
  await evaluate(`document.querySelector('[data-action=terminate]').click()`);
  assert.match(await evaluate(`document.querySelector('dialog[open] .change-participations').textContent`), /Eli Example/);
  await key('Escape', 'Escape', 27);
  await waitFor(`!document.querySelector('.change-dialog')`);
  await participantSearch('Eli', 'withdrawn');
  await evaluate(`detailRequests.length = 0; serveDetailReturn = true; document.querySelector('tbody button').click()`);
  await waitFor(`detailRequests.length === 1`);
  await evaluate(`detailRequests[0].resolve(Response.json({ session: mixedParticipants.session, participation: mixedParticipants.items.at(-1) }))`);
  await waitFor(`detailRequests.length === 2 && !!document.querySelector('.details-current')`);
  assert.match(await evaluate(`document.querySelector('.details-identity').textContent`), /Eli Example.*Uitgetekend/);
  assert.match(await evaluate(`document.querySelector('.details-current').textContent`), /Alex Example.*Ongeldig/);
  assert.equal(await evaluate(`document.querySelector('.details-facts .tone-negative').textContent`), 'Ongeldig');
  assert.deepEqual(await evaluate(`Array.from(document.querySelectorAll('.details-actions button'), button => button.textContent)`), ['Beëindigen']);
  await evaluate(`document.querySelector('.details-actions button').click()`);
  assert.match(await evaluate(`document.querySelector('dialog[open] .change-participations').textContent`), /Eli Example/);
  await key('Escape', 'Escape', 27);
  await waitFor(`!document.querySelector('.change-dialog')`);
  assert.equal(await evaluate(`document.activeElement.textContent`), 'Beëindigen');
  await evaluate(`detailRequests[1].resolve(Response.json({}, {status: 503})); document.querySelector('.participation-details .back-button').click()`);
  await waitFor(`!!document.querySelector('.participants tbody tr')`);
  await evaluate(`serveDetailReturn = false`);
  await participantSearch();
  assert.deepEqual(await selectAllState(), { checked: false, indeterminate: false, disabled: false });
  await evaluate(`document.querySelector('#participant-select-all').click(); document.querySelector('#participant-select-all').click()`);
  assert.deepEqual(await evaluate(`Array.from(participantApp.context.selections)`),
    await evaluate(`[mixedParticipants.items.at(-1).participationId]`), 'clearing select-all preserves an explicit termination');
  await participantSearch('does not exist');
  assert.match(await evaluate(`document.querySelector('.participants').textContent`), /Geen deelnemers gevonden/);
  await screenshot('s03-empty-filter.png');
  await evaluate(`document.querySelector('.participants [type=reset]').click()`);
  assert.equal(await evaluate(`document.querySelectorAll('tbody tr').length`), 5);
  await evaluate(`document.querySelector('.participant-toolbar > button').click(); document.querySelector('#participant-select-all').click()`);
  assert.equal(await evaluate(`participantApp.context.selections.size`), 3);
  assert.deepEqual(await selectAllState(), { checked: true, indeterminate: false, disabled: false });
  assert.equal(await evaluate(`document.querySelector('.participant-selection > p').textContent`), '3 geselecteerd');
  assert.equal(await evaluate(`document.querySelectorAll('tbody input:checked').length`), 3);
  await evaluate(`document.querySelector('#participant-select-all').click()`);
  assert.equal(await evaluate(`participantApp.context.selections.size`), 0);
  assert.deepEqual(await selectAllState(), { checked: false, indeterminate: false, disabled: false });
  console.log('PASS: S03 select-all tracks visible enrolled participants and preserves explicit withdrawn selections for termination');
  await participantSearch('', 'notAssigned');
  await evaluate(`document.querySelector('#participant-select-all').click()`);
  assert.equal(await evaluate(`document.querySelector('[data-action=assign]').disabled`), false);
  assert.equal(await evaluate(`participantRequests.length`), 1, 'prepared actions must never send a command');
  await screenshot('s03-unassigned-selection.png');
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1024, height: 768, deviceScaleFactor: 1, mobile: false });
  assert.equal(await evaluate(`document.documentElement.scrollWidth <= innerWidth`), true);
  await screenshot('s03-desktop-1024.png');
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
  await evaluate(`participantApp.context.navigate('toetsmomenten', participantSnapshots['resit-participations-response'].session.sessionId)`);
  await waitFor('participantRequests.length === 2');
  assert.equal(await evaluate(`participantApp.context.selections.size`), 0);
  assert.equal(await evaluate(`document.querySelector('tbody') === null`), true);
  await evaluate(`participantApp.context.navigate('toetsmomenten', mixedParticipants.session.sessionId)`);
  await waitFor('participantRequests.length === 3');
  await evaluate(`participantRequests[1].resolve(Response.json(participantSnapshots['resit-participations-response'])); participantRequests[2].resolve(Response.json({message:'Toetsmoment niet toegankelijk'}, {status:404}))`);
  await waitFor(`document.querySelector('[role=alert]')?.textContent === 'Laden mislukt. Dit toetsmoment is niet beschikbaar voor de geselecteerde gebruiker.'`);
  assert.equal(await evaluate(`document.querySelector('tbody') === null`), true);
  assert.deepEqual(await evaluate(`Array.from(document.querySelectorAll('[aria-current=page]'), a => a.dataset.page)`), ['toetsmomenten']);
  assert.equal(await evaluate('document.title'), 'Toewijzingen | Windesheim Beoordelaarstoewijzing');
  assert.equal(await evaluate("document.querySelector('.session-open').hash"), '#toetsmomenten');
  await screenshot('s03-http-error.png');
  await evaluate(`document.querySelector('#page button').click()`);
  await waitFor('participantRequests.length === 4');
  await evaluate(`{
    const incomplete = structuredClone(participantSnapshots['participations-response']);
    incomplete.session.sourceInformation = 'incomplete'; incomplete.session.readiness = 'unavailable';
    incomplete.session.enrolledParticipantCount = null; incomplete.session.validAssignmentCount = null; incomplete.session.missingAssignmentCount = null;
    incomplete.items[0].student = null; incomplete.items[0].assignmentValidity = 'unavailable'; incomplete.items[0].availableActions = [];
    const assigned = incomplete.items[1];
    assigned.activeAssignment = { ...mixedParticipants.items[0].activeAssignment, participationId: assigned.participationId,
      assessor: { assessorId: null, employeeNumber: null, displayName: 'Beoordelaar niet meer beschikbaar' } };
    assigned.assignmentValidity = 'unavailable';
    assigned.availableActions = ['replace', 'correct', 'terminate'];
    participantRequests[3].resolve(Response.json(incomplete));
  }`);
  await waitFor(`!!document.querySelector('.participants tbody')`);
  assert.match(await evaluate(`document.querySelector('.participants').textContent`), /Broninformatie onvolledig/);
  assert.equal(await evaluate(`document.querySelector('.participant-meta progress') === null`), true);
  assert.equal(await evaluate(`document.querySelector('.participant-meta .assignment-progress .tone-warning').textContent`), 'Brongegevens onbeschikbaar');
  assert.match(await evaluate(`document.querySelector('.participants tbody').textContent`), /Brongegevens ontbreken/);
  assert.match(await evaluate(`document.querySelector('.participants tbody').textContent`), /Beoordelaar niet meer beschikbaar/);
  assert.equal(await evaluate(`document.querySelector('#participant-assessor').options.length`), 1);
  await screenshot('s03-incomplete-source.png');
  for (const [width, height] of [[1366, 768], [1920, 1080]]) {
    await cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    assert.equal(await evaluate(`{
      const table = document.querySelector('.participant-table .session-scroll');
      const button = table.querySelector('tbody button');
      document.documentElement.scrollWidth <= innerWidth && table.scrollWidth <= table.clientWidth &&
        button.getBoundingClientRect().height <= 36 &&
        document.querySelector('.participant-source').getBoundingClientRect().bottom < innerHeight;
    }`), true);
    await screenshot(`poc35-s03-incomplete-${width}.png`);
  }
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
  await evaluate(`document.querySelector('tbody input').click(); participantApp.context.navigate('toetsmomenten', mixedParticipants.session.sessionId)`);
  await waitFor('participantRequests.length === 5');
  await evaluate(`{ const selector = document.querySelector('#user'); selector.selectedIndex = 1; selector.dispatchEvent(new Event('change')); }`);
  await waitFor(`participantApp.context.user.userId === fixture.items[1].userId`);
  await evaluate(`participantRequests[4].resolve(Response.json(mixedParticipants))`);
  await waitFor(`!!document.querySelector('#session-search')`);
  assert.equal(await evaluate(`participantApp.context.selections.size`), 0);
  assert.equal(await evaluate(`document.querySelector('.participants') === null`), true);
  assert.equal(await evaluate(`document.querySelector('#page').textContent.includes('Ada Example')`), false);
  await evaluate(`participantApp.context.navigate('toetsmomenten', mixedParticipants.session.sessionId)`);
  await waitFor('participantRequests.length === 6');
  assert.equal(await evaluate(`participantRequests[5].options.headers.get('X-Demo-User-Id')`), names[1]);
  await evaluate(`participantRequests[5].resolve(Response.json({
    ...participantSnapshots['participations-response'],
    session: { ...participantSnapshots['participations-response'].session, readiness: 'noParticipants',
      enrolledParticipantCount: 0, validAssignmentCount: 0, missingAssignmentCount: 0 },
    items: [], totalCount: 0,
  }))`);
  await waitFor(`document.querySelector('.participants')?.textContent.includes('Geen deelnemers')`);
  assert.equal(await evaluate(`document.querySelector('.participant-meta progress') === null`), true);
  await screenshot('s03-empty-session.png');
  await evaluate(`{ const selector = document.querySelector('#user'); selector.selectedIndex = 0; selector.dispatchEvent(new Event('change'));
    serveDetailReturn = true; participantApp.context.navigate('toetsmomenten', mixedParticipants.session.sessionId); }`);
  await waitFor(`!!document.querySelector('.participants tbody tr')`);
  const reopenDetails = () => evaluate(`detailRequests.length = 0; document.querySelector('.participants tbody button').click()`);
  await reopenDetails();
  await waitFor(`detailRequests.length === 1`);
  await evaluate(`{
    const snapshot = structuredClone(participantSnapshots['assignment-preserved-details-response']);
    snapshot.session.domain = fixture.items[1].domain;
    detailRequests[0].resolve(Response.json(snapshot));
  }`);
  await waitFor(`document.querySelector('.participation-details [role=alert]:not([hidden])')?.textContent.includes('deelnamegegevens')`);
  assert.equal(await evaluate(`detailRequests.length`), 1);
  assert.equal(await evaluate(`document.querySelector('#page').textContent.includes('Ada Example')`), false);

  await evaluate(`detailRequests.length = 0; document.querySelector('.participation-details [role=alert]:not([hidden]) + button').click()`);
  await waitFor(`detailRequests.length === 1`);
  await evaluate(`detailRequests[0].resolve(Response.json(participantSnapshots['assignment-preserved-details-response']))`);
  await waitFor(`detailRequests.length === 2 && !!document.querySelector('.details-current')`);
  await evaluate(`{ const selector = document.querySelector('#user'); selector.selectedIndex = 1; selector.dispatchEvent(new Event('change')); }`);
  assert.equal(await evaluate(`detailRequests[1].options.signal.aborted`), true);
  await evaluate(`detailRequests[1].resolve(Response.json(participantSnapshots['assignment-preserved-history-response']));`);
  await waitFor(`!!document.querySelector('#session-search')`);
  assert.equal(await evaluate(`document.querySelector('.participation-details') === null && !document.querySelector('#page').textContent.includes('Ada Example')`), true);

  await evaluate(`{ const selector = document.querySelector('#user'); selector.selectedIndex = 0; selector.dispatchEvent(new Event('change'));
    participantApp.context.navigate('toetsmomenten', mixedParticipants.session.sessionId); }`);
  await waitFor(`!!document.querySelector('.participants tbody tr')`);
  await reopenDetails();
  await waitFor(`detailRequests.length === 1`);
  await evaluate(`{ const selector = document.querySelector('#user'); selector.selectedIndex = 1; selector.dispatchEvent(new Event('change')); }`);
  assert.equal(await evaluate(`detailRequests[0].options.signal.aborted`), true);
  await evaluate(`detailRequests[0].resolve(Response.json(participantSnapshots['assignment-preserved-details-response']));`);
  await waitFor(`!!document.querySelector('#session-search')`);
  assert.equal(await evaluate(`detailRequests.length`), 1);
  assert.equal(await evaluate(`document.querySelector('.participation-details') === null && !document.querySelector('#page').textContent.includes('Ada Example')`), true);
  await evaluate(`{
    const selector = document.querySelector('#user');
    selector.selectedIndex = 0;
    selector.dispatchEvent(new Event('change'));
    mixedParticipants.session.validAssignmentCount = null;
    participantApp.context.navigate('toetsmomenten', mixedParticipants.session.sessionId);
  }`);
  await waitFor(`document.querySelector('.participant-meta .assignment-progress')?.textContent === 'Voortgang onbekend'`);
  assert.equal(await evaluate(`document.querySelector('.participant-meta progress')`), null);
  await evaluate(`participantApp.dispose(); sessionStorage.removeItem('assessorAssignment.demoUserId')`);
  console.log('PASS: S06 HTTP routes and user header, unavailable history retry, focus return and delayed previous-domain details/history isolation');
  console.log('PASS: S03 SessionId HTTP reads, assigned/unassigned/withdrawn/resit rows, separate attempts, combined filters, explicit/visible/hidden selection, action boundaries, errors, incomplete/empty data and stale session/user isolation');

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
    history.replaceState(null, '', '#dashboard');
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
