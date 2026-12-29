// Dependency-free Chrome/Edge validation using the browser's DevTools protocol.
// Start preview_frontend.py first. Node 22+; no npm install or build step.
import assert from 'node:assert/strict';
import { participantsIconPath } from '../src/AssessorAssignment.Api/wwwroot/js/components.js';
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
  await cdp('Page.enable');
  await cdp('Runtime.enable');
  await cdp('Network.enable');
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });

  await navigate('/?adapter=examples#toetsmomenten/8d727e93-6e53-5f3a-b3c8-d17fab40a6b6');
  await waitFor(`document.querySelectorAll('tbody tr').length === 4`);
  await evaluate(`document.querySelector('tbody input').click(); document.querySelector('[data-action=assign]').focus(); document.querySelector('[data-action=assign]').click()`);
  await waitFor(`document.querySelector('#assignment-assessor')?.options.length === 4`);
  assert.equal(await evaluate(`document.querySelector('dialog .primary').disabled`), true);
  assert.equal(await evaluate(`document.querySelector('.assignment-dialog-actions .primary').textContent`), 'Beoordelaar toewijzen');
  assert.match(await evaluate(`document.querySelector('.assignment-dialog-heading').textContent`), /HTTP-SYS.*21 dec 2026, 10:00/);
  assert.match(await evaluate(`document.querySelector('.assignment-person').textContent`), /Ada Example.*HTTP-001/);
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
  assert.match(await evaluate(`document.querySelector('.processing-results').textContent`), /Beoordelaar succesvol toegewezen.*Alex Example/);
  assert.equal(await evaluate(`document.querySelectorAll('.processing-results table, .processing-results input').length`), 0);
  assert.match(await evaluate(`document.querySelector('.processing-results').textContent`), /Wacht op verzending/);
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

  // Run the successive lifecycle through the real example-mode UI without resetting the page.
  const openAction = action => evaluate(`document.querySelector('[data-action=${action}]').click()`);
  const chooseType = type => evaluate(`document.querySelector('[name=change-kind][value=${type}]').click()`);
  const backToParticipants = async () => {
    await evaluate(`document.querySelector('.processing-results .back-button').click()`);
    await waitFor(`!!document.querySelector('.participants tbody')`);
    assert.equal(await evaluate(`document.activeElement.classList.contains('participants')`), true);
  };
  const changeReason = value => evaluate(`{
    const reason = document.querySelector('dialog[open] #change-reason');
    reason.value = ${JSON.stringify(value)};
    reason.dispatchEvent(new Event('input'));
  }`);
  const chooseCandidate = (label = '') => evaluate(`{
    const select = document.querySelector('dialog[open] #change-assessor');
    const label = ${JSON.stringify(label)};
    select.selectedIndex = label ? Array.from(select.options).findIndex(option => option.text === label) : 1;
    if (select.selectedIndex < 1) throw new Error('Candidate missing: ' + label);
    select.dispatchEvent(new Event('change'));
  }`);
  const confirmChange = () => evaluate(`document.querySelector('.change-dialog[open] .primary').click()`);
  const selectRow = index => evaluate(`document.querySelectorAll('.participants tbody input')[${index}].click()`);
  const openDetails = async index => {
    await evaluate(`document.querySelectorAll('.participants tbody button')[${index}].click()`);
    await waitFor(`!!document.querySelector('.participation-details .details-history')`);
  };
  const detailAction = label => evaluate(`Array.from(document.querySelectorAll('.details-actions button')).find(button => button.textContent === ${JSON.stringify(label)}).click()`);
  const leaveDetails = async () => {
    await evaluate(`document.querySelector('.participation-details .back-button').focus()`);
    await key(' ', 'Space', 32);
    await waitFor(`!!document.querySelector('.participants tbody')`);
    assert.equal(await evaluate(`document.activeElement.textContent`), 'Details');
  };
  const captureDetails = async (name, width, height, historyOpen, auditOpen, scrollTop = 0) => {
    await cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    const layout = await evaluate(`{
      document.querySelector('.details-history').open = ${historyOpen};
      document.querySelector('.details-audit').open = ${auditOpen};
      window.scrollTo(0, ${scrollTop});
      const back = document.querySelector('.participation-details > .back-button').getBoundingClientRect();
      const identity = document.querySelector('.details-identity').getBoundingClientRect();
      ({ width: innerWidth, height: innerHeight, scrollWidth: document.documentElement.scrollWidth,
        shellBottom: document.querySelector('body > header').getBoundingClientRect().bottom,
        identityTop: identity.top, gap: identity.top - back.bottom, aligned: identity.left === back.left,
        historyBottom: document.querySelector('.details-history').getBoundingClientRect().bottom,
        auditBottom: document.querySelector('.details-audit').getBoundingClientRect().bottom });
    }`);
    assert.equal(layout.width, width);
    assert.equal(layout.height, height);
    assert.ok(layout.scrollWidth <= width && layout.identityTop > layout.shellBottom &&
      layout.historyBottom < height && layout.auditBottom < height, JSON.stringify(layout));
    assert.ok(layout.aligned && layout.gap >= 16 && layout.gap <= 20, JSON.stringify(layout));
    await waitFor(`[...document.querySelectorAll('.participation-details .disclosure-summary')].every(summary =>
      getComputedStyle(summary.lastElementChild).transform ===
        (summary.parentElement.open ? 'matrix(-1, 0, 0, -1, 0, 0)' : 'none'))`);
    await screenshot(name);
  };
  const progress = async (count, total = 3) => {
    const text = `${count} van ${total} toegewezen`;
    const label = count === 0 ? 'Nog niet toegewezen' : count === total ? 'Volledig toegewezen' : text;
    const partial = count > 0 && count < total;
    const tone = count === 0 ? 'neutral' : count === total ? 'positive' : 'warning';
    assert.deepEqual(await evaluate(`{
      const summary = document.querySelector('.participant-meta .assignment-progress');
      const meter = summary.querySelector('progress');
      [summary.firstElementChild.textContent, meter ? [meter.getAttribute('aria-label'), meter.value, meter.max] : null,
        summary.classList.contains('tone-${tone}'), !!summary.querySelector('svg[aria-hidden=true]'),
        summary.querySelector('.sr')?.textContent.trim() ?? null];
    }`), [label, partial ? [text, count, total] : null, true, count === total, partial ? null : `(${text})`]);
  };
  const captureProgress = async (count, name) => {
    for (const [width, height] of [[1366, 768], [1920, 1080]]) {
      await cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
      await evaluate(`window.scrollTo(0, 0)`);
      await progress(count);
      const layout = await evaluate(`{
        const back = document.querySelector('.participants > .back-button').getBoundingClientRect();
        const panel = document.querySelector('.participant-meta');
        const identity = panel.firstElementChild.getBoundingClientRect();
        const summary = panel.lastElementChild.getBoundingClientRect();
        ({ gap: panel.getBoundingClientRect().top - back.bottom, aligned: back.left === panel.getBoundingClientRect().left,
          centerOffset: Math.abs((identity.top + identity.bottom - summary.top - summary.bottom) / 2),
          scrollWidth: document.documentElement.scrollWidth });
      }`);
      assert.ok(layout.aligned && layout.gap >= 16 && layout.gap <= 20 && layout.centerOffset < 1 &&
        layout.scrollWidth <= width, JSON.stringify(layout));
      await screenshot(`poc35-s03-${name}-${width}.png`);
    }
  };
  const expectProcessed = async (count, title, { detailsAssessor, names = [], capture } = {}) => {
    await waitFor(`!!document.querySelector('.processing-results') && !document.querySelector('dialog')`);
    assert.equal(await evaluate(`document.querySelector('#result-title').textContent`), title);
    assert.equal(await evaluate(`[...document.querySelectorAll('.processing-results button')].filter(button => button.checkVisibility()).length`), 1);
    assert.equal(await evaluate(`document.querySelectorAll('.processing-results input, .processing-results a').length`), 0);
    if (count === 1) {
      assert.equal(await evaluate(`document.querySelector('.processing-results table')`), null);
      assert.deepEqual(await evaluate(`Array.from(document.querySelectorAll('.result-facts dd'), field => field.textContent).slice(1, -1)`), names);
      assert.match(await evaluate(`document.querySelector('.result-facts').textContent`), /Student.*Externe overdracht.*Wacht op verzending/);
    } else {
      assert.equal(await evaluate(`document.querySelector('.result-disclosure').open`), false);
      await evaluate(`document.querySelector('.result-disclosure summary').click()`);
      assert.equal(await evaluate(`document.querySelectorAll('.processing-results tbody tr').length`), count);
      assert.deepEqual(await evaluate(`Array.from(document.querySelectorAll('.processing-results tbody tr'), row => row.cells[1].textContent)`), names);
      assert.equal(await evaluate(`Array.from(document.querySelectorAll('.processing-results tbody tr')).every(row =>
        row.textContent.includes('Geregistreerd') && row.textContent.includes('Wacht op verzending'))`), true);
    }
    if (capture) await screenshot(capture);
    assert.equal(await evaluate(`document.activeElement.classList.contains('processing-results')`), true);
    if (detailsAssessor === undefined) {
      await backToParticipants();
      return;
    }
    assert.equal(await evaluate(`document.querySelector('.processing-results .back-button').textContent`), 'Terug naar deelname');
    await evaluate(`document.querySelector('.processing-results .back-button').click()`);
    await waitFor(`!!document.querySelector('.details-history')`);
    assert.equal(await evaluate(`document.querySelector('#participation-title').textContent`), 'Ada Example');
    assert.match(await evaluate(`document.querySelector('.details-identity').textContent`), /Eerste poging.*HTTP-SYS/);
    assert.equal(await evaluate(`document.querySelector('.details-assessor').textContent`), detailsAssessor);
    assert.match(await evaluate(`document.querySelector('.details-current').textContent`), /Wacht op verzending/);
    assert.equal(await evaluate(`document.activeElement.id`), 'participation-title');
  };
  const assignTo = async (index, label, count, total = 3, capture) => {
    await selectRow(index);
    await openAction('assign');
    await waitFor(`document.querySelector('#assignment-assessor option:nth-child(2)')`);
    await evaluate(`{
      const select = document.querySelector('#assignment-assessor');
      select.selectedIndex = Array.from(select.options).findIndex(option => option.text === ${JSON.stringify(label)});
      if (select.selectedIndex < 1) throw new Error('Candidate not found');
      select.dispatchEvent(new Event('change'));
      document.querySelector('.assignment-dialog .primary').click();
    }`);
    await expectProcessed(1, 'Beoordelaar succesvol toegewezen', { names: [label], capture });
    await progress(count, total);
  };

  await cdp('Page.reload', { ignoreCache: true });
  await waitFor(`document.querySelectorAll('.participants tbody tr').length === 4`);
  assert.equal(await evaluate(`document.querySelector('#result-example') === null`), true);
  await captureProgress(0, 'unassigned');
  await openDetails(0);
  assert.match(await evaluate(`document.querySelector('.details-history').textContent`), /nog geen beoordelaars toegewezen/);
  assert.match(await evaluate(`document.querySelector('.details-audit').textContent`), /nog geen wijzigingen/);
  assert.match(await evaluate(`document.querySelector('.details-current').textContent`), /Geen beoordelaar toegewezen.*Niet van toepassing/);
  assert.equal(await evaluate(`document.querySelector('.details-actions')`), null);
  await leaveDetails();
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1366, height: 768, deviceScaleFactor: 1, mobile: false });
  await assignTo(0, 'Alex Example', 1, 3, 'poc20-after-s08-individual-1366.png');
  await captureProgress(1, 'partial');
  await selectRow(0);
  for (const [width, height] of [[1366, 768], [1920, 1080]]) {
    await cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    await evaluate(`window.scrollTo(0, 0)`);
    await screenshot(`poc18-after-s03-${width}.png`);
    const layout = await evaluate(`({ width: innerWidth, height: innerHeight, contentWidth: document.documentElement.scrollWidth,
      firstRowBottom: document.querySelector('.participants tbody tr').getBoundingClientRect().bottom })`);
    assert.ok(layout.contentWidth <= layout.width && layout.firstRowBottom < layout.height, JSON.stringify(layout));
  }
  await openAction('replace');
  assert.equal(await evaluate(`document.querySelector('[name=change-kind]:checked')`), null);
  assert.equal(await evaluate(`document.querySelector('.change-fields').hidden && document.querySelector('.change-dialog .primary').disabled`), true);
  await evaluate(`document.querySelector('[name=change-kind]').focus()`);
  await key(' ', 'Space', 32);
  await waitFor(`document.querySelector('#change-assessor')?.options.length === 3`);
  assert.equal(await evaluate(`document.querySelector('.change-dialog .primary').textContent`), 'Beoordelaar vervangen');
  assert.match(await evaluate(`document.querySelector('.change-participations').textContent`), /Ada Example.*Alex Example/);
  assert.equal(await evaluate(`document.querySelector('#change-reason').labels[0].textContent`), 'Toelichting');
  await screenshot('poc20-after-s05-1920.png');
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1366, height: 768, deviceScaleFactor: 1, mobile: false });
  assert.equal(await evaluate(`document.querySelector('.change-dialog .primary').getBoundingClientRect().bottom < innerHeight`), true);
  assert.deepEqual(await evaluate(`Array.from(document.querySelector('#change-assessor').options, option => option.text)`),
    ['Kies een beoordelaar', 'Blair Example', 'Casey Example']);
  await chooseCandidate();
  assert.equal(await evaluate(`document.querySelector('.change-dialog .primary').disabled`), true);
  await changeReason('   ');
  assert.equal(await evaluate(`document.querySelector('.change-dialog .primary').disabled`), true);
  await key('Escape', 'Escape', 27);
  await waitFor(`!document.querySelector('dialog')`);
  assert.equal(await evaluate(`document.activeElement.dataset.action`), 'replace');
  assert.match(await evaluate(`document.querySelector('.participants tbody tr').textContent`), /Alex Example/);
  await progress(1);
  await evaluate(`document.querySelector('.clear-selection').click()`);
  await assignTo(1, 'Alex Example', 2);
  await assignTo(2, 'Alex Example', 3);
  await captureProgress(3, 'full');
  await selectRow(1);
  await openDetails(0);
  await detailAction('Beoordelaar wijzigen');
  await chooseType('replace');
  await waitFor(`document.querySelector('#change-assessor')?.options.length === 3`);
  assert.match(await evaluate(`document.querySelector('.change-participations').textContent`), /Ada Example.*Alex Example/);
  assert.equal(await evaluate(`document.querySelectorAll('.change-participations li').length`), 1);
  await chooseCandidate();
  await changeReason('Deze wijziging wordt geannuleerd.');
  await key('Escape', 'Escape', 27);
  await waitFor(`!document.querySelector('dialog')`);
  assert.equal(await evaluate(`document.activeElement.textContent`), 'Beoordelaar wijzigen');
  assert.equal(await evaluate(`document.querySelector('.details-assessor').textContent`), 'Alex Example');
  assert.equal(await evaluate(`document.querySelectorAll('.details-audit tbody tr').length`), 1);
  await detailAction('Beoordelaar wijzigen');
  await chooseType('replace');
  await waitFor(`document.querySelector('#change-assessor')?.options.length === 3`);
  await chooseCandidate();
  await changeReason('De huidige beoordelaar is verhinderd.');
  await screenshot('s05-replacement.png');
  await confirmChange();
  await expectProcessed(1, 'Beoordelaar succesvol vervangen', { detailsAssessor: 'Blair Example', names: ['Alex Example', 'Blair Example'] });
  assert.match(await evaluate(`document.querySelector('.details-history tbody').textContent`), /Alex Example.*De huidige beoordelaar is verhinderd.*Blair Example.*Actief/s);
  await captureDetails('poc20-after-s06-1366.png', 1366, 768, false, false);
  await leaveDetails();
  await progress(3);
  await evaluate(`document.querySelector('.clear-selection').click()`);
  await selectRow(0);
  await openAction('terminate');
  assert.match(await evaluate(`document.querySelector('.change-dialog').textContent`), /deze deelnemer geen beoordelaar meer.*Ada Example.*Blair Example/s);
  assert.equal(await evaluate(`document.querySelector('#change-reason').labels[0].textContent`), 'Toelichting');
  assert.equal(await evaluate(`document.querySelector('.assignment-dialog-actions .primary.destructive').textContent`), 'Toewijzing beëindigen');
  assert.equal(await evaluate(`document.querySelector('.change-dialog .primary').getBoundingClientRect().bottom < innerHeight`), true);
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false });
  await screenshot('poc18-after-s07-1920.png');
  await changeReason(' \n ');
  assert.equal(await evaluate(`document.querySelector('.change-dialog .primary').disabled`), true);
  await evaluate(`document.querySelector('.change-dialog button[type=button]').click()`);
  await waitFor(`!document.querySelector('dialog')`);
  assert.equal(await evaluate(`document.activeElement.dataset.action`), 'terminate');
  assert.match(await evaluate(`document.querySelector('.participants tbody tr').textContent`), /Blair Example/);
  await progress(3);
  await openDetails(0);
  await detailAction('Beoordelaar wijzigen');
  await chooseType('correct');
  await waitFor(`document.querySelector('#change-assessor')?.options.length === 3`);
  assert.equal(await evaluate(`document.querySelector('.change-dialog .primary').textContent`), 'Toewijzing corrigeren');
  assert.equal(await evaluate(`document.querySelector('#change-reason').labels[0].textContent`), 'Toelichting');
  await chooseCandidate('Casey Example');
  await changeReason('De eerste keuze was onjuist.');
  await confirmChange();
  await expectProcessed(1, 'Toewijzing succesvol gecorrigeerd', { detailsAssessor: 'Casey Example', names: ['Blair Example', 'Casey Example'] });
  await evaluate(`document.querySelector('.details-audit summary').focus()`);
  await key(' ', 'Space', 32);
  await waitFor(`document.querySelector('.details-audit').open`);
  await evaluate(`document.querySelector('.details-history summary').focus()`);
  await key(' ', 'Space', 32);
  await waitFor(`document.querySelectorAll('.participation-details > details.disclosure[open]').length === 2`);
  await captureDetails('poc22-disclosure-s06-1366.png', 1366, 768, true, true, 88);
  await captureDetails('s06-history-audit-1920.png', 1920, 1080, true, true);
  assert.deepEqual(await evaluate(`Array.from(document.querySelectorAll('.details-audit tbody tr'), row => row.cells[0].textContent)`),
    ['Toegewezen', 'Vervangen', 'Gecorrigeerd']);
  await detailAction('Beëindigen');
  assert.match(await evaluate(`document.querySelector('.change-participations').textContent`), /Ada Example.*Casey Example/);
  await changeReason('Deze beëindiging wordt geannuleerd.');
  await evaluate(`document.querySelector('.change-dialog button[type=button]').click()`);
  await waitFor(`!document.querySelector('dialog')`);
  assert.equal(await evaluate(`document.activeElement.textContent`), 'Beëindigen');
  assert.equal(await evaluate(`document.querySelector('.details-assessor').textContent`), 'Casey Example');
  assert.equal(await evaluate(`document.querySelectorAll('.details-audit tbody tr').length`), 3);
  await detailAction('Beëindigen');
  await changeReason('De opdracht is vervallen.');
  await screenshot('s07-termination.png');
  await confirmChange();
  await expectProcessed(1, 'Toewijzing succesvol beëindigd', { detailsAssessor: 'Geen beoordelaar toegewezen', names: ['Casey Example'] });
  assert.equal(await evaluate(`document.querySelectorAll('.details-history tbody tr').length`), 3);
  assert.equal(await evaluate(`document.querySelectorAll('.details-history td:nth-child(3) time').length`), 3);
  assert.equal(await evaluate(`document.querySelectorAll('.details-actions button').length`), 0);
  await captureDetails('s06-ended-1366.png', 1366, 768, true, false);
  await leaveDetails();
  await progress(2);
  assert.match(await evaluate(`document.querySelector('.participants tbody tr').textContent`), /Zonder toewijzing/);
  await evaluate(`document.querySelector('.clear-selection').click()`);
  await assignTo(0, 'Alex Example', 3);
  await openDetails(0);
  assert.equal(await evaluate(`document.querySelectorAll('.details-history tbody tr').length`), 4);
  assert.equal(await evaluate(`document.querySelectorAll('.details-audit tbody tr').length`), 5);
  await leaveDetails();
  await evaluate(`document.querySelector('.participants > .back-button').click()`);
  await waitFor(`document.querySelectorAll('.session-results tbody tr').length === 4`);
  const resitSessionId = await evaluate(`fetch('/examples/resit-participations-response.json').then(response => response.json()).then(data => data.session.sessionId)`);
  await evaluate(`document.querySelector('.session-results tbody a[href="#toetsmomenten/${resitSessionId}"]').click()`);
  await waitFor(`!!document.querySelector('.participants tbody')`);
  await openDetails(0);
  assert.match(await evaluate(`document.querySelector('.details-identity').textContent`), /Ada Example.*Herkansing/s);
  assert.match(await evaluate(`document.querySelector('.details-history').textContent`), /nog geen beoordelaars toegewezen/);
  await captureDetails('s06-empty-resit-1366.png', 1366, 768, true, true);
  await evaluate(`location.hash = 'toetsmomenten/8d727e93-6e53-5f3a-b3c8-d17fab40a6b6'`);
  await waitFor(`document.querySelectorAll('.participants tbody tr').length === 4`);

  await evaluate(`document.querySelector('#participant-select-all').click()`);
  await openAction('replace');
  await chooseType('replace');
  await waitFor(`document.querySelector('#change-assessor')?.options.length === 3`);
  assert.equal(await evaluate(`document.querySelectorAll('.change-participations input:checked').length`), 3);
  await evaluate(`document.querySelectorAll('.change-participations input')[2].click()`);
  await waitFor(`document.querySelector('#change-assessor')?.options.length === 3`);
  await chooseCandidate('Blair Example');
  await changeReason('Rooster gewijzigd.');
  await confirmChange();
  await expectProcessed(2, '2 van de 2 toewijzingen verwerkt', { names: ['Alex Example', 'Alex Example'] });
  await progress(3);
  assert.deepEqual(await evaluate(`Array.from(document.querySelectorAll('.participants tbody tr'), row => row.cells[4].textContent)`),
    ['Blair Example', 'Blair Example', 'Alex Example', 'Geen']);

  await evaluate(`document.querySelector('#participant-select-all').click()`);
  await openAction('terminate');
  assert.equal(await evaluate(`document.querySelectorAll('.change-participations input:checked').length`), 3);
  assert.match(await evaluate(`document.querySelector('.assignment-consequence').textContent`), /de geselecteerde deelnemers geen beoordelaar meer/);
  await changeReason('Het toetsmoment vervalt.');
  await confirmChange();
  await expectProcessed(3, '3 van de 3 toewijzingen verwerkt', { names: ['Blair Example', 'Blair Example', 'Alex Example'] });
  await progress(0);
  await assignTo(0, 'Alex Example', 1);

  await openDetails(0);
  await evaluate(`document.querySelector('#user').focus()`);
  await key('ArrowDown', 'ArrowDown', 40);
  await waitFor(`document.querySelector('.session-results tbody')?.textContent.includes('HTTP-BUS')`);
  assert.equal(await evaluate(`document.querySelector('.participation-details') === null && !document.querySelector('#page').textContent.includes('Ada Example')`), true);
  assert.equal(await evaluate(`document.querySelector('.session-results tbody').textContent.includes('HTTP-SYS')`), false);
  await evaluate(`document.querySelector('.session-results tbody a').click()`);
  await waitFor(`document.querySelectorAll('.participants tbody tr').length === 1`);
  await progress(0, 1);
  await assignTo(0, 'Alex Example', 1, 1);
  await evaluate(`document.querySelector('#user').focus()`);
  await key('ArrowUp', 'ArrowUp', 38);
  await waitFor(`document.querySelectorAll('.session-results tbody tr').length === 4`);
  assert.deepEqual(await evaluate(`{
    const progress = document.querySelector('.session-overview tbody tr:first-child .assignment-progress');
    const bar = progress.querySelector('progress');
    [progress.textContent, bar.value, bar.max];
  }`), ['1 van 3 toegewezen', 1, 3]);
  await evaluate(`document.querySelector('.session-results tbody a').click()`);
  await waitFor(`document.querySelectorAll('.participants tbody tr').length === 4`);
  await progress(1);
  assert.equal(await evaluate(`document.querySelectorAll('.participants tbody input:checked').length`), 0);
  assert.equal(networkRequests.filter(request => request.method === 'POST').length, 0, 'example commands stay inside the adapter');
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
  console.log('PASS: example lifecycle without reload, three successive assignments, replacement, correction, termination and reassignment, explicit groups and subsets, progress, S08, cancellation, Business isolation and 1366/1920 layouts');
  console.log('PASS: S06 empty and independent resit histories, three real change dialogs, S08 return by participation, ended relations and separate audit at 1366×768 and 1920×1080');

  // Controlled HTTP snapshots with three group members. These records exist only in the test.
  await navigate('/#dashboard');
  await waitFor(`!!document.querySelector('#page [role=alert]')`);
  await evaluate(`(async () => {
    const { startApp } = await import('/js/app.js');
    const { createHttpAdapter } = await import('/js/client.js');
    const { openParticipationChange } = await import('/js/change.js');
    window.changeFixtures = {};
    for (const name of ['users-response', 'sessions-response', 'bulk-interrupted-participations-response',
      'candidates-response', 'replacement-result', 'replacement-failed-result', 'correction-result',
      'participations-response', 'assignment-result']) {
      changeFixtures[name] = await (await fetch('/examples/' + name + '.json')).json();
    }
    window.group = structuredClone(changeFixtures['bulk-interrupted-participations-response']);
    Object.assign(group.session, { validAssignmentCount: 3, missingAssignmentCount: 0, readiness: 'fullyAssigned' });
    for (const row of group.items.slice(1, 3)) {
      row.activeAssignment = { ...group.items[0].activeAssignment, participationId: row.participationId, assignmentId: crypto.randomUUID() };
      row.revision = 4;
      row.assignmentValidity = 'valid';
      row.transfer = { ...group.items[0].transfer, participationId: row.participationId, revision: row.revision, eventId: crypto.randomUUID() };
      row.availableActions = ['replace', 'correct', 'terminate'];
    }
    window.httpChanges = [];
    window.candidateReads = [];
    window.candidateMode = 'normal';
    history.replaceState(null, '', '#toetsmomenten/' + group.session.sessionId);
    window.groupApp = startApp({ adapter: createHttpAdapter({ fetchImpl: async (path, options) => {
      if (path === '/api/users') return Response.json(changeFixtures['users-response']);
      if (path === '/api/sessions') return Response.json(changeFixtures['sessions-response']);
      if (options.method === 'POST') return new Promise(resolve => httpChanges.push({ path, options, body: JSON.parse(options.body), resolve }));
      if (!path.includes('/candidates')) return window.failParticipantRead ?
        Response.json({ message: 'Deelnemers tijdelijk niet bereikbaar.' }, { status: 503 }) : Response.json(group);
      const url = new URL(path, location.origin);
      const id = url.pathname.split('/')[3];
      const snapshot = row => {
        const optionsList = changeFixtures['candidates-response'].items.slice(0, row === group.items[1] ? 2 : 3);
        return { participationId: row.participationId, purpose: url.searchParams.get('purpose') ?? 'assign', items: optionsList,
          totalCount: optionsList.length, unavailableReason: row.enrollmentStatus === 'withdrawn' ? 'participationNotEnrolled' : null,
          currentRevision: row.revision,
          activeAssignmentId: candidateMode === 'changed' ? crypto.randomUUID() : row.activeAssignment?.assignmentId ?? null };
      };
      const candidate = url.pathname.startsWith('/api/sessions/')
        ? { items: group.items.map(snapshot).reverse(), totalCount: group.items.length }
        : snapshot(group.items.find(item => item.participationId === id));
      candidateReads.push({ path, method: options.method, signal: options.signal });
      if (candidateMode === 'delayed') return new Promise(resolve => { window.finishCandidates = () => resolve(Response.json(candidate)); });
      return Response.json(candidate);
    } }) });
    window.clickChangeFromDetails = () => {
      document.querySelector('#test-details-trigger')?.remove();
      const button = document.createElement('button');
      button.id = 'test-details-trigger';
      button.textContent = 'Corrigeren vanuit details';
      document.querySelector('#page').append(button);
      button.focus();
      openParticipationChange({ client: groupApp.client, context: groupApp.context, session: group.session,
        participation: group.items[1], kind: 'correct',
        onResult: async result => { window.detailsResult = result; return button; } });
    };
  })()`);
  await waitFor(`document.querySelectorAll('.participants tbody tr').length === 4`);
  await evaluate(`{
    const status = document.querySelector('#participant-status');
    status.value = 'assigned';
    status.dispatchEvent(new Event('change'));
    document.querySelector('#participant-select-all').click();
  }`);
  await openAction('replace');
  await chooseType('replace');
  await waitFor(`document.querySelector('#change-assessor')?.options.length === 2`);
  assert.equal(await evaluate(`document.querySelectorAll('.change-participations input:checked').length`), 3);
  const groupRead = ['GET', `/api/sessions/${await evaluate('group.session.sessionId')}/candidates?purpose=replace`];
  const candidateRequests = () => evaluate('candidateReads.map(read => [read.method, read.path])');
  assert.deepEqual(await candidateRequests(), [groupRead]);
  await evaluate(`document.querySelectorAll('.change-participations input')[2].click()`);
  await waitFor(`document.querySelector('#change-assessor')?.options.length === 2`);
  assert.deepEqual(await candidateRequests(), [groupRead, groupRead]);
  await chooseCandidate();
  await changeReason('  Beschikbaarheid gewijzigd.  ');
  await screenshot('s05-explicit-subset.png');
  await confirmChange();
  await confirmChange();
  assert.equal(await evaluate(`httpChanges.length`), 1);
  await key('Escape', 'Escape', 27);
  assert.equal(await evaluate(`!!document.querySelector('dialog[open]')`), true);
  assert.equal(await evaluate(`httpChanges[0].path`), '/api/assignments/replace');
  assert.match(await evaluate(`httpChanges[0].options.headers.get('Idempotency-Key')`), /^[0-9a-f-]{36}$/);
  assert.deepEqual(await evaluate(`httpChanges[0].body.items`), await evaluate(`group.items.slice(0, 2).map(row => ({
    participationId: row.participationId, expectedActiveAssignmentId: row.activeAssignment.assignmentId, expectedRevision: row.revision,
    reason: 'Beschikbaarheid gewijzigd.', kind: 'replace', replacementAssessorId: changeFixtures['candidates-response'].items[1].assessorId
  }))`));
  await evaluate(`{
    const result = structuredClone(changeFixtures['replacement-result']);
    const failed = structuredClone(changeFixtures['replacement-failed-result'].results[0]);
    result.summary.totalSubmitted = 2;
    result.summary.failedCount = 1;
    const [first, second] = group.items;
    result.results.push({ ...failed, rowIndex: 1, participationId: second.participationId, student: second.student,
      assignmentId: second.activeAssignment.assignmentId, currentRevision: second.revision, transfer: second.transfer,
      message: 'Bevoegdheid gewijzigd. De eerdere relatie blijft actief.' });
    first.activeAssignment.assessor = changeFixtures['candidates-response'].items[1];
    first.activeAssignment.assignmentId = result.results[0].assignmentId;
    first.revision = result.results[0].currentRevision;
    first.transfer = result.results[0].transfer;
    httpChanges[0].resolve(Response.json(result));
  }`);
  await waitFor(`!!document.querySelector('.processing-results') && !document.querySelector('dialog')`);
  assert.match(await evaluate(`document.querySelector('.processing-results').textContent`),
    /Een deel kon niet worden verwerkt.*1 van de 2 verwerkt.*1 mislukt.*niet meer bevoegd.*Geregistreerd.*Wacht op verzending/s);
  assert.equal(await evaluate(`document.querySelectorAll('.processing-results tbody input:not(:disabled)').length`), 1);
  assert.equal(await evaluate(`document.querySelector('.result-disclosure').open`), false);
  assert.doesNotMatch(await evaluate(`document.querySelector('[data-failed]').textContent`), /Blair Example/);
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false });
  await screenshot('poc20-after-s08-mixed-1920.png');
  await evaluate(`document.querySelector('.result-disclosure summary').click()`);
  assert.match(await evaluate(`document.querySelector('.result-disclosure tbody').textContent`), /Ada Example.*Alex Example.*Blair Example/);
  await screenshot('s08-mixed-assignment-change.png');
  await evaluate(`{
    const screen = document.querySelector('.processing-results');
    screen.querySelector('tbody input:not(:disabled)').click();
    screen.querySelector('.result-actions button').click();
  }`);
  await chooseType('replace');
  await waitFor(`document.querySelector('#change-assessor')?.options.length === 2`);
  assert.equal(await evaluate(`document.querySelector('.change-participations li').dataset.participationId`),
    await evaluate(`group.items[1].participationId`));
  assert.deepEqual(await candidateRequests(), [groupRead, groupRead,
    ['GET', `/api/participations/${await evaluate('group.items[1].participationId')}/candidates?purpose=replace`]]);
  assert.equal(await evaluate(`httpChanges.length`), 1);
  await key('Escape', 'Escape', 27);
  await waitFor(`!document.querySelector('dialog')`);
  assert.match(await evaluate(`document.activeElement.textContent`), /opnieuw beoordelen/);
  await backToParticipants();
  assert.equal(await evaluate(`document.querySelector('#participant-status').value`), 'assigned');
  assert.match(await evaluate(`document.querySelectorAll('.participants tbody tr')[1].textContent`), /Alex Example/);

  // A preselected subset must never absorb the other two matching visible rows.
  await evaluate(`document.querySelectorAll('.participants tbody input')[1].click(); candidateMode = 'changed'`);
  await openAction('replace');
  await chooseType('replace');
  await waitFor(`document.querySelector('.change-dialog').textContent.includes('toewijzing is gewijzigd')`);
  assert.equal(await evaluate(`document.querySelectorAll('.change-participations li').length`), 1);
  await changeReason('Wijziging beoordelen.');
  assert.equal(await evaluate(`document.querySelector('.change-dialog .primary').disabled`), true);
  await key('Escape', 'Escape', 27);
  await waitFor(`!document.querySelector('dialog')`);
  assert.equal(await evaluate(`httpChanges.length`), 1);
  await openAction('terminate');
  await changeReason('Opdracht vervallen.');
  await confirmChange();
  assert.equal(await evaluate(`httpChanges[1].path`), '/api/assignments/terminate');
  assert.equal(await evaluate(`httpChanges[1].body.items[0].expectedRevision`), 4);
  await evaluate(`{
    const result = structuredClone(changeFixtures['replacement-failed-result']);
    const row = group.items[1];
    result.results[0] = { ...result.results[0], participationId: row.participationId, student: row.student,
      errorCode: 'revisionConflict', message: 'Revisie gewijzigd.', currentRevision: 5, assignmentId: row.activeAssignment.assignmentId, transfer: row.transfer };
    httpChanges[1].resolve(Response.json(result));
  }`);
  await waitFor(`document.querySelector('.processing-results')?.textContent.includes('De deelname is gewijzigd') && !document.querySelector('dialog')`);
  assert.equal(await evaluate(`document.querySelector('#result-title').textContent`), 'Verwerking mislukt');
  await backToParticipants();

  await evaluate(`candidateMode = 'normal'; clickChangeFromDetails()`);
  await chooseType('correct');
  await waitFor(`document.querySelector('#change-assessor')?.options.length === 2`);
  assert.match(await evaluate(`candidateReads.at(-1).path`), /\?purpose=correct$/);
  await chooseCandidate();
  await changeReason('Initiële keuze corrigeren.');
  await confirmChange();
  await waitFor(`httpChanges.length === 3`);
  assert.deepEqual(await evaluate(`httpChanges[2].body.items.map(row => [row.participationId, row.kind])`),
    await evaluate(`[[group.items[1].participationId, 'correct']]`));
  await evaluate(`httpChanges[2].resolve(Response.json(changeFixtures['correction-result']))`);
  await waitFor(`!!window.detailsResult && !document.querySelector('dialog')`);
  assert.equal(await evaluate(`document.activeElement.id`), 'test-details-trigger');

  await evaluate(`document.querySelector('.participants tbody input').click()`);
  await openAction('terminate');
  await changeReason('Opdracht vervallen.');
  await confirmChange();
  await evaluate(`window.failParticipantRead = true; httpChanges[3].resolve(Response.json({}, { status: 503 }))`);
  await waitFor(`document.querySelector('#page [role=alert]')?.textContent.includes('tijdelijk niet bereikbaar') && !document.querySelector('dialog')`);
  assert.equal(await evaluate(`document.querySelector('[data-action=terminate]') === null`), true);
  await evaluate(`window.failParticipantRead = false; document.querySelector('#page button').click()`);
  await waitFor(`!!document.querySelector('.participants tbody')`);
  assert.match(await evaluate(`document.querySelector('.participants').textContent`), /Uitkomst niet bevestigd/);
  assert.equal(await evaluate(`httpChanges.length`), 4, 'unknown outcome is refreshed without resubmitting');

  await evaluate(`candidateMode = 'delayed'; clickChangeFromDetails()`);
  await chooseType('correct');
  await waitFor(`typeof window.finishCandidates === 'function'`);
  const switchUser = index => evaluate(`{
    const selector = document.querySelector('#user');
    selector.selectedIndex = ${index};
    selector.dispatchEvent(new Event('change'));
  }`);
  await switchUser(1);
  await waitFor(`!document.querySelector('dialog') && !!document.querySelector('#session-search')`);
  assert.equal(await evaluate(`candidateReads.at(-1).signal.aborted`), true);
  await evaluate(`finishCandidates()`);
  assert.equal(await evaluate(`groupApp.context.selections.size`), 0);

  await switchUser(0);
  await evaluate(`groupApp.context.navigate('toetsmomenten', group.session.sessionId)`);
  await waitFor(`!!document.querySelector('.participants tbody')`);
  await evaluate(`document.querySelector('tbody input').click()`);
  await openAction('terminate');
  await changeReason('Opdracht vervallen.');
  await confirmChange();
  await switchUser(1);
  assert.equal(await evaluate(`httpChanges[4].options.signal.aborted`), true);
  await evaluate(`httpChanges[4].resolve(Response.json(changeFixtures['replacement-result']))`);
  await waitFor(`!document.querySelector('dialog') && !!document.querySelector('#session-search')`);
  assert.equal(await evaluate(`document.querySelector('.processing-results') === null && groupApp.context.selections.size === 0`), true);

  await switchUser(0);
  await evaluate(`candidateMode = 'normal'; group.items[0] = structuredClone(changeFixtures['participations-response'].items[0]);
    groupApp.context.navigate('toetsmomenten', group.session.sessionId)`);
  await waitFor(`!!document.querySelector('.participants tbody tr')`);
  await selectRow(0);
  await openAction('assign');
  await waitFor(`document.querySelector('#assignment-assessor option:nth-child(2)')`);
  await evaluate(`{
    const select = document.querySelector('#assignment-assessor');
    select.selectedIndex = 1;
    select.dispatchEvent(new Event('change'));
    document.querySelector('.assignment-dialog .primary').click();
  }`);
  await waitFor(`httpChanges.length === 6`);
  assert.equal(await evaluate(`httpChanges[5].path`), '/api/assignments');
  assert.equal(await evaluate(`httpChanges[5].body.items[0].assessorId`), await evaluate(`changeFixtures['candidates-response'].items[0].assessorId`));
  await evaluate(`{
    const result = changeFixtures['assignment-result'];
    group.items[0].revision = result.results[0].currentRevision;
    group.items[0].transfer = result.results[0].transfer;
    httpChanges[5].resolve(Response.json(result));
  }`);
  await expectProcessed(1, 'Beoordelaar succesvol toegewezen', { names: ['Alex Example'] });

  await evaluate(`(async () => {
    const { openAssignmentChange } = await import('/js/change.js');
    const base = group.items[1];
    const participations = Array.from({ length: 25 }, (_, index) => {
      const participationId = crypto.randomUUID();
      return { ...base, participationId,
        student: { ...base.student, displayName: 'Alexandra van der Meulen-de Vries ' + (index + 1) },
        activeAssignment: { ...base.activeAssignment, participationId, assignmentId: crypto.randomUUID(),
          assessor: { ...base.activeAssignment.assessor, displayName: 'Christiaan van Vollenhoven-van Leeuwen' } } };
    });
    const items = changeFixtures['candidates-response'].items;
    const client = { getSessionCandidates: async (sessionId, purpose) => ({
      items: participations.map(row => ({ participationId: row.participationId, purpose, items,
        totalCount: items.length, currentRevision: row.revision, activeAssignmentId: row.activeAssignment.assignmentId })),
      totalCount: participations.length,
    }) };
    openAssignmentChange({ client, context: groupApp.context, session: group.session, participations, kind: 'change' });
  })()`);
  await chooseType('replace');
  await waitFor(`document.querySelector('#change-assessor')?.options.length > 1`);
  await chooseCandidate();
  await changeReason('De taakverdeling is aangepast.');
  for (const [width, height] of [[1366, 768], [1920, 1080]]) {
    await cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    assert.equal(await evaluate(`{
      const list = document.querySelector('.assignment-group');
      const body = document.querySelector('.assignment-dialog-body');
      const actions = document.querySelector('.assignment-dialog-actions');
      list.children.length === 25 && list.scrollHeight > list.clientHeight && list.scrollWidth === list.clientWidth &&
        body.scrollWidth === body.clientWidth && actions.getBoundingClientRect().bottom < innerHeight;
    }`), true);
    await screenshot(`poc35-large-group-${width}.png`);
  }
  await evaluate(`document.querySelector('.assignment-group li:last-child input').focus()`);
  assert.ok(await evaluate(`document.querySelector('.assignment-group').scrollTop > 0`));
  await key('Escape', 'Escape', 27);
  await waitFor(`!document.querySelector('dialog')`);
  assert.equal(await evaluate(`httpChanges.length`), 6, 'checking a larger group does not submit a command');
  console.log('PASS: S05/S07 explicit group/subset, candidate intersection/current assessor exclusion, required reason, cancel/focus, optimistic conflicts, duplicate prevention, mixed S08, details correction, domain isolation and selected assessor after HTTP assignment');

  await navigate('/?adapter=examples&bulk-layout#toetsmomenten/8d727e93-6e53-5f3a-b3c8-d17fab40a6b6');
  await waitFor(`document.querySelectorAll('.participant-table tbody tr').length === 4`);
  await evaluate(`for (const row of [...document.querySelectorAll('.participant-table tbody tr')].slice(0, 2)) row.cells[1].click()`);
  await openAction('assign');
  await waitFor(`document.querySelectorAll('.bulk-assessors input').length === 3`);
  const bulkHeaders = () => evaluate(`[...document.querySelectorAll('.bulk-assessors th')].map(cell => cell.textContent)`);
  const bulkCounts = () => evaluate(`[...document.querySelectorAll('.bulk-assessors tbody tr')].map(row => row.lastElementChild.innerText.trim())`);
  const newCounts = () => evaluate(`[...document.querySelectorAll('.bulk-quantity-value')].map(value => Number(value.textContent))`);
  const clickQuantity = (index, action) => evaluate(`document.querySelectorAll('.bulk-assessors tbody tr')[${index}]
    .querySelector('.bulk-${action}').click()`);
  const bulkConfirm = () => evaluate(`document.querySelector('.bulk-dialog .primary').disabled`);
  const bulkProgress = () => evaluate(`document.querySelector('.bulk-progress').textContent`);
  const bulkContext = () => evaluate(`document.querySelector('.bulk-roster .disclosure-label').textContent`);
  const bulkScrollAreas = () => evaluate(`[...document.querySelectorAll('.bulk-dialog, .bulk-dialog *')]
    .filter(element => element.clientHeight > 0 && element.scrollHeight > element.clientHeight + 1 &&
      ['auto', 'scroll', 'overlay'].includes(getComputedStyle(element).overflowY))
    .map(element => element.className)`);
  const checkBulkWheel = async count => {
    assert.deepEqual(await bulkScrollAreas(), ['assignment-dialog-body']);
    const flow = await evaluate(`(() => {
      const dialog = document.querySelector('.bulk-dialog');
      const middle = dialog.querySelector('.assignment-dialog-body');
      const table = dialog.querySelector('table.bulk-participants');
      const ancestors = [];
      for (let element = table.tBodies[0]; element !== middle; element = element.parentElement) {
        const { overflowX, overflowY, maxHeight, maxBlockSize } = getComputedStyle(element);
        ancestors.push([element.tagName, overflowX, overflowY, maxHeight, maxBlockSize]);
      }
      const independent = [...dialog.querySelectorAll('form, details, div, table, tbody, ul')]
        .filter(element => element !== middle && element.clientHeight > 0 && element.scrollHeight > element.clientHeight + 1)
        .map(element => {
          const top = element.scrollTop;
          element.scrollTop = top + 1;
          const moved = element.scrollTop !== top;
          element.scrollTop = top;
          return moved ? element.tagName + '.' + element.className : null;
        }).filter(Boolean);
      return { ancestors, independent, rows: table.tBodies[0].rows.length,
        lastRowFits: table.rows[table.rows.length - 1].getBoundingClientRect().bottom <= table.getBoundingClientRect().bottom + 1,
        centered: Math.abs(dialog.getBoundingClientRect().left + dialog.getBoundingClientRect().right - innerWidth) <= 2 };
    })()`);
    assert.equal(flow.rows, count);
    assert.equal(flow.lastRowFits, true);
    assert.equal(flow.centered, true, 'the page scrollbar must not leave a separate gutter');
    assert.deepEqual(flow.independent, []);
    assert.ok(flow.ancestors.every(([, x, y, height, block]) =>
      x === 'visible' && y === 'visible' && height === 'none' && block === 'none'), JSON.stringify(flow.ancestors));

    await evaluate(`document.querySelector('.bulk-participants tbody tr').scrollIntoView({ block: 'center' })`);
    const point = await evaluate(`(() => {
      for (const cell of document.querySelectorAll('.bulk-participants tbody td:nth-child(2)')) {
        const bounds = cell.getBoundingClientRect();
        const x = bounds.left + bounds.width / 2;
        const y = bounds.top + bounds.height / 2;
        if (document.elementFromPoint(x, y)?.closest('td') === cell) {
          window.bulkWheelRow = cell.parentElement;
          return { x, y };
        }
      }
    })()`);
    assert.ok(point, 'the physical wheel event must hit a student row');
    const layout = () => evaluate(`(() => {
      const middle = document.querySelector('.bulk-dialog .assignment-dialog-body');
      return { top: middle.scrollTop, max: middle.scrollHeight - middle.clientHeight, page: window.scrollY,
        assessor: document.querySelector('.bulk-assessors').getBoundingClientRect().top,
        student: window.bulkWheelRow.getBoundingClientRect().top,
        heading: document.querySelector('.bulk-dialog .assignment-dialog-heading').getBoundingClientRect().top,
        footer: document.querySelector('.bulk-dialog .assignment-dialog-actions').getBoundingClientRect().bottom };
    })()`);
    const before = await layout();
    const deltaY = before.max - before.top > 2 ? 80 : -80;
    await cdp('Input.dispatchMouseEvent', { type: 'mouseWheel', ...point, deltaX: 0, deltaY });
    await waitFor(`Math.abs(document.querySelector('.bulk-dialog .assignment-dialog-body').scrollTop - ${before.top}) > 2`);
    const after = await layout();
    const delta = after.top - before.top;
    assert.equal(Math.sign(delta), Math.sign(deltaY));
    assert.ok(Math.abs((after.assessor - before.assessor) + delta) < 1, 'assessor table scrolls with the student rows');
    assert.ok(Math.abs((after.student - before.student) + delta) < 1, 'student row follows only the central scroll position');
    assert.deepEqual([after.heading, after.footer, after.page], [before.heading, before.footer, before.page]);
  };
  assert.deepEqual(await bulkHeaders(), ['Beoordelaar', 'Verdeling']);
  assert.equal(await bulkContext(), '2 geselecteerde deelnemers');
  assert.equal(await evaluate(`document.querySelector('.bulk-roster .disclosure-note') === null &&
    !document.querySelector('.bulk-balance') && document.querySelector('.bulk-details').hidden`), true);
  assert.equal(await bulkConfirm(), true);
  assert.equal(await bulkProgress(), 'Selecteer minstens één beoordelaar.');
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1366, height: 768, deviceScaleFactor: 1, mobile: false });
  assert.equal(await evaluate(`{
    const summary = document.querySelector('.bulk-roster summary');
    const icons = summary.querySelectorAll('svg[aria-hidden="true"]');
    icons.length === 2 && getComputedStyle(summary).listStyleType === 'none' &&
      icons[0].querySelector('path').getAttribute('d') === ${JSON.stringify(participantsIconPath)};
  }`), true);
  const rosterFill = await evaluate(`getComputedStyle(document.querySelector('.bulk-roster summary')).backgroundColor`);
  const rosterEdge = await evaluate(`{
    const box = document.querySelector('.bulk-roster summary').getBoundingClientRect();
    ({ x: box.right - 30, y: box.y + box.height / 2 })
  }`);
  await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', ...rosterEdge });
  await waitFor(`getComputedStyle(document.querySelector('.bulk-roster summary')).backgroundColor !== ${JSON.stringify(rosterFill)}`);
  await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', ...rosterEdge, button: 'left', clickCount: 1 });
  await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', ...rosterEdge, button: 'left', clickCount: 1 });
  await waitFor(`document.querySelector('.bulk-roster').open &&
    getComputedStyle(document.querySelector('.bulk-roster summary svg:last-child')).transform === 'matrix(-1, 0, 0, -1, 0, 0)'`);
  assert.deepEqual(await evaluate(`[...document.querySelectorAll('.bulk-roster li')].map(row =>
    [...row.children].map(cell => cell.textContent))`), [['HTTP-001', 'Ada Example'], ['HTTP-002', 'Ben Example']]);
  assert.equal(await evaluate(`document.querySelector('.bulk-details').hidden`), true);
  await screenshot('poc22-disclosure-s04-roster-1366.png');
  await cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  await evaluate(`document.querySelector('.bulk-roster summary').focus()`);
  await key(' ', 'Space', 32);
  assert.equal(await evaluate(`{
    const summary = document.querySelector('.bulk-roster summary');
    !summary.parentElement.open && summary.matches(':focus-visible') && getComputedStyle(summary).outlineStyle === 'solid' &&
      getComputedStyle(summary.lastElementChild).transitionDuration === '0s';
  }`), true);
  await cdp('Emulation.setEmulatedMedia', { features: [] });
  const firstAssessorCell = () => evaluate(`{
    const box = document.querySelector('.bulk-assessors tbody tr td:last-child').getBoundingClientRect();
    ({ x: box.x + box.width / 2, y: box.y + box.height / 2 })
  }`);
  const assessorCell = await firstAssessorCell();
  const assessorFill = () => evaluate(`getComputedStyle(document.querySelector('.bulk-assessors tbody tr')).backgroundColor`);
  const idleFill = await assessorFill();
  await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', ...assessorCell });
  const hoverFill = await assessorFill();
  assert.notEqual(hoverFill, idleFill);
  await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', ...assessorCell, button: 'left', clickCount: 1 });
  await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', ...assessorCell, button: 'left', clickCount: 1 });
  assert.deepEqual(await bulkCounts(), ['2', '—', '—']);
  assert.equal(await evaluate(`document.querySelector('.bulk-assessors tr.is-selected input') === document.activeElement`), true);
  assert.match(await evaluate(`getComputedStyle(document.querySelector('.bulk-assessors tr.is-selected td')).boxShadow`), /inset/);
  await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', ...await firstAssessorCell() });
  const selectedHoverFill = await assessorFill();
  await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 10, y: 10 });
  assert.notEqual(await assessorFill(), selectedHoverFill);
  assert.notEqual(await assessorFill(), hoverFill);
  await evaluate(`document.querySelector('.bulk-assessors input').click()`);
  assert.equal(await bulkConfirm(), true, 'clicking the checkbox toggles once');
  await key(' ', 'Space', 32);
  assert.equal(await bulkConfirm(), false);
  assert.equal(await bulkProgress(), '');
  assert.equal(await evaluate(`document.querySelector('.bulk-progress').checkVisibility()`), false);
  assert.equal(await evaluate(`document.querySelector('.bulk-dialog .primary').textContent`), '2 deelnemers toewijzen');
  assert.equal(await evaluate(`document.querySelector('.bulk-details summary').textContent`), 'Verdeling bekijken en aanpassen');
  await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 10, y: 10 });
  for (const [width, height] of [[1366, 768], [1920, 1080], [1366, 600]]) {
    await cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    assert.equal(await evaluate(`{
      const { width, height, top } = document.querySelector('.bulk-dialog').getBoundingClientRect();
      width >= 700 && width <= 800 && height < 360 && Math.abs(2 * top + height - innerHeight) <= 2;
    }`), true);
    assert.deepEqual(await bulkScrollAreas(), []);
    if (height !== 600) await screenshot(`poc22-ux-after-compact-${width}.png`);
  }
  await evaluate(`document.querySelectorAll('.bulk-assessors input')[1].click()`);
  assert.deepEqual(await bulkCounts(), ['1', '1', '—']);
  await evaluate(`document.querySelector('.bulk-increase').focus()`);
  await key(' ', 'Space', 32);
  assert.deepEqual(await bulkCounts(), ['2', '0', '—']);
  assert.equal(await evaluate(`document.querySelectorAll('.bulk-assessors input:checked').length`), 2);
  assert.equal(await evaluate(`document.querySelector('.bulk-increase').disabled && !document.querySelector('.bulk-reset').hidden`), true);
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1366, height: 600, deviceScaleFactor: 1, mobile: false });
  await screenshot('poc22-quantities-disabled-1366x600.png');
  await evaluate(`document.querySelector('.bulk-details summary').click()`);
  await waitFor(`document.querySelectorAll('.bulk-participants select').length === 2`);
  await evaluate(`{
    const choice = document.querySelector('.bulk-participants select');
    choice.selectedIndex = 2;
    choice.onchange();
  }`);
  assert.match(await bulkProgress(), /past niet bij de handmatig ingestelde aantallen/);
  assert.deepEqual(await bulkCounts(), ['2', '0', '—']);
  assert.equal(await evaluate(`document.querySelector('.bulk-participants select').selectedIndex`), 1);
  await evaluate(`document.querySelector('.bulk-details summary').click();
    window.confirm = () => true; document.querySelector('.bulk-reset').click()`);
  assert.deepEqual(await bulkCounts(), ['1', '1', '—']);
  await key('Escape', 'Escape', 27);
  await waitFor(`!document.querySelector('dialog')`);

  // Use the stateful example adapter behind the HTTP transport to inspect actual command bodies.
  await navigate('/?bulk-validation#dashboard');
  await waitFor(`!!document.querySelector('#page [role=alert]')`);
  const demo = 'fb000000-0000-4000-8000-000000000002';
  await evaluate(`(async () => {
    const { startApp } = await import('/js/app.js');
    const { createExampleAdapter, createHttpAdapter } = await import('/js/client.js');
    let examples = createExampleAdapter();
    window.resetBulkDemo = () => { examples = createExampleAdapter(); };
    let demoCandidates, largeRows;
    window.bulkPosts = [];
    window.bulkCandidates = [];
    window.manualConfirmations = [];
    window.confirm = message => { manualConfirmations.push(message); return window.acceptManualChange; };
    history.replaceState(null, '', '#toetsmomenten/${demo}');
    window.bulkApp = startApp({ adapter: createHttpAdapter({ fetchImpl: async (path, options) => {
      if (options.method === 'POST') {
        const body = JSON.parse(options.body);
        const key = options.headers.get('Idempotency-Key');
        const user = options.headers.get('X-Demo-User-Id');
        bulkPosts.push({ path, body, key, user });
        if (bulkPosts.length === 1) {
          // One row becomes invalid between preview and confirmation.
          body.items[1].assessorId = '254431f0-25be-5305-b928-f0f4027e4aca';
        }
        if (window.failThree) {
          window.failThree = false;
          const items = body.items.map((row, i) => i < 3 ? { ...row, expectedRevision: 100 } : row);
          return Response.json(await examples.request(path, { ...options, body: JSON.stringify({ items }) }));
        }
        if (window.loseBulkResult) {
          window.loseBulkResult = false;
          await examples.request(path, { ...options, body: JSON.stringify({ items: body.items.slice(0, 1) }) });
          throw new Error('Verbinding verbroken.');
        }
        return Response.json(await examples.request(path, { ...options, body: JSON.stringify(body) }));
      }
      const [, , resource, id] = path.split('/');
      const data = await examples.request(path, options);
      if (path === '/api/sessions/${demo}/participations') {
        if (window.bulkSnapshotVariant === 'unassigned') {
          data.items = data.items.filter(row => !row.activeAssignment);
          data.totalCount = data.items.length;
          Object.assign(data.session, { enrolledParticipantCount: 25, validAssignmentCount: 0,
            missingAssignmentCount: 25, readiness: 'notAssigned' });
        } else if (window.bulkSnapshotVariant === 'large') {
          const sample = data.items[0];
          const existing = data.items.filter(row => row.activeAssignment);
          data.items = [...existing,
            ...Array.from({ length: 250 }, (_, index) => {
              const suffix = String(index + 1).padStart(12, '0');
              return { ...sample, participationId: 'fc000000-0000-4000-8000-' + suffix,
                activeAssignment: null, assignmentValidity: 'notAssigned', availableActions: ['assign'], revision: 0,
                student: { ...sample.student, studentNumber: 'TEST-' + suffix.slice(-3),
                  displayName: 'Alexandra van den Heuvel-Schoenmakers de Vries ' + (index + 1) } };
            })];
          largeRows = data.items.filter(row => !row.activeAssignment);
          data.totalCount = data.items.length;
          Object.assign(data.session, { enrolledParticipantCount: data.totalCount, missingAssignmentCount: 250,
            readiness: 'partiallyAssigned' });
        } else if (window.bulkSnapshotVariant === 'incomplete') {
          Object.assign(data.session, { sourceInformation: 'incomplete', enrolledParticipantCount: null,
            validAssignmentCount: null, missingAssignmentCount: null, readiness: 'unavailable' });
        }
      }
      if (path.includes('/candidates')) {
        bulkCandidates.push({ path, signal: options.signal });
        if (resource === 'sessions' && id === '${demo}') {
          demoCandidates ??= structuredClone(data.items.find(row => row.totalCount === 4));
          if (window.bulkSnapshotVariant === 'large') {
            data.items.push(...largeRows.map(row => ({ ...demoCandidates, participationId: row.participationId })));
          } else if (window.bulkSnapshotVariant === 'unassigned') {
            data.items = data.items.filter(row => !row.activeAssignmentId);
          } else if (window.bulkSnapshotVariant === 'stale') {
            data.items.find(row => row.items.length).currentRevision += 2;
          }
          data.totalCount = data.items.length;
          const restricted = data.items.find(row => row.participationId.endsWith('207'));
          if (restricted?.items.length) {
            restricted.items = restricted.items.slice(-1);
            restricted.totalCount = 1;
          }
        }
        if (window.delayBulkCandidates) await new Promise(resolve => (window.finishBulkCandidates ??= []).push(resolve));
      }
      return Response.json(data);
    } }) });
  })()`);
  const openRemaining = async () => {
    await evaluate(`document.querySelector('.participant-meta button').click()`);
    await waitFor(`document.querySelectorAll('.bulk-assessors input').length === 4`);
  };
  const selectAssessors = indices => evaluate(`
    for (const index of ${JSON.stringify(indices)}) document.querySelectorAll('.bulk-assessors input')[index].click()
  `);
  const closeBulk = async () => {
    await key('Escape', 'Escape', 27);
    await waitFor(`!document.querySelector('dialog')`);
  };
  await waitFor(`document.querySelectorAll('.participant-table tbody tr').length === 31`);
  await evaluate(`window.bulkSnapshotVariant = 'unassigned'; bulkApp.context.navigate('toetsmomenten', '${demo}')`);
  await waitFor(`document.querySelector('.participant-meta button')?.textContent === 'Alle deelnemers toewijzen'`);
  await openRemaining();
  assert.equal(await bulkContext(), '25 deelnemers');
  assert.deepEqual(await bulkHeaders(), ['Beoordelaar', 'Verdeling']);
  assert.equal(await evaluate(`document.querySelector('.bulk-balance') === null`), true);
  await selectAssessors([3]);
  assert.deepEqual(await bulkCounts(), ['—', '—', '—', '25']);
  assert.equal(await evaluate(`[...document.querySelectorAll('.bulk-assessors .is-selected button')].every(button => button.disabled)`), true);
  assert.equal(await bulkConfirm(), false);
  assert.equal(await bulkProgress(), '');
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1366, height: 768, deviceScaleFactor: 1, mobile: false });
  await screenshot('poc22-ux-after-all-1366.png');
  await closeBulk();
  await evaluate(`window.bulkSnapshotVariant = 'incomplete'; bulkApp.context.navigate('toetsmomenten', '${demo}')`);
  await waitFor(`document.querySelector('.participant-source')`);
  assert.equal(await evaluate(`document.querySelector('.participant-meta button') === null`), true);
  await evaluate(`for (const row of [...document.querySelectorAll('.participant-table tbody tr')].slice(5, 7)) row.cells[1].click()`);
  assert.ok(await evaluate(`document.querySelector('[data-action=assign]').disabled`));
  assert.match(await evaluate(`document.querySelector('.participant-action-hint').textContent`), /Bestaande toewijzingen onbekend/);
  await evaluate(`document.querySelectorAll('.participant-table tbody tr')[6].cells[1].click()`);
  await openAction('assign');
  await waitFor(`document.querySelector('#assignment-assessor:enabled')`);
  await closeBulk();
  await evaluate(`window.bulkSnapshotVariant = ''; bulkApp.context.navigate('toetsmomenten', '${demo}')`);
  await waitFor(`document.querySelector('.participant-meta button')`);
  assert.equal(await evaluate(`document.querySelector('.participant-meta button').textContent`), 'Resterende deelnemers toewijzen');
  await evaluate(`{ const status = document.querySelector('#participant-status'); status.value = 'assigned'; status.onchange() }`);
  assert.equal(await evaluate(`document.querySelectorAll('.participant-table tbody tr').length`), 5);
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1366, height: 768, deviceScaleFactor: 1, mobile: false });
  await screenshot('poc22-s03-remaining-1366.png');
  await openRemaining();
  assert.equal(await bulkContext(), '25 resterende deelnemers');
  assert.match(await evaluate(`document.querySelector('.bulk-roster .disclosure-note').textContent`), /5 bestaande toewijzingen blijven behouden/);
  assert.deepEqual(await bulkHeaders(), ['Beoordelaar', 'Bestaand', 'Nieuw', 'Totaal']);
  assert.equal(await evaluate(`document.querySelector('.bulk-balance') === null`), true);
  assert.equal(await bulkConfirm(), true);
  await selectAssessors([0, 1, 2]);
  assert.equal(await bulkConfirm(), true, 'one row requires the fourth assessor');
  assert.equal(await bulkProgress(), '1 van 25 deelnemers heeft nog geen beoordelaar.');
  await screenshot('poc22-ux-after-incomplete-1366.png');
  await selectAssessors([3]);
  assert.equal(await bulkProgress(), '');
  assert.deepEqual(await bulkCounts(), ['8', '8', '7', '7']);
  assert.deepEqual(await newCounts(), [4, 7, 7, 7]);
  const preservedRelationships = await evaluate(`bulkApp.client.getParticipations('${demo}').then(({ items }) =>
    items.filter(row => row.activeAssignment).map(row => [row.participationId, row.activeAssignment, row.revision]))`);
  for (const [width, height] of [[1920, 1080], [1366, 768]]) {
    await cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    await screenshot(`poc22-ux-after-expanded-${width}.png`);
  }
  await screenshot('poc22-s04-proposal-1366.png');
  await screenshot('poc22-quantities-automatic-1366.png');
  await clickQuantity(0, 'increase');
  assert.deepEqual(await newCounts(), [5, 6, 7, 7], 'first transfer uses the highest-loaded eligible donor');
  assert.equal(await evaluate(`document.querySelectorAll('.bulk-assessors input:checked').length`), 4);
  await screenshot('poc22-quantities-manual-1366.png');
  await clickQuantity(0, 'increase');
  await clickQuantity(3, 'decrease');
  const pinned = await newCounts();
  assert.equal(pinned[0], 6);
  assert.equal(pinned.reduce((sum, value) => sum + value, 0), 25);
  await selectAssessors([2]);
  assert.deepEqual((await newCounts()).filter((_, i) => i === 0 || i === 3), [pinned[0], pinned[3]]);
  await selectAssessors([2]);
  assert.deepEqual((await newCounts()).filter((_, i) => i === 0 || i === 3), [pinned[0], pinned[3]]);
  for (let click = 0; click < 4; click++) await clickQuantity(0, 'increase');
  const uneven = await newCounts();
  assert.equal(uneven[0], 10);
  assert.equal(uneven.reduce((sum, value) => sum + value, 0), 25);
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false });
  await screenshot('poc22-quantities-uneven-1920.png');
  await evaluate(`window.acceptManualChange = true; document.querySelector('.bulk-reset').click(); window.acceptManualChange = false;
    manualConfirmations.length = 0`);
  assert.deepEqual(await newCounts(), [4, 7, 7, 7]);
  await evaluate(`document.querySelector('.bulk-details summary').click()`);
  await waitFor(`document.querySelectorAll('.bulk-participants select').length === 25`);
  await evaluate(`document.querySelector('.bulk-roster summary').click()`);
  await waitFor(`document.querySelectorAll('.bulk-dialog details.disclosure[open]').length === 2 &&
    getComputedStyle(document.querySelector('.bulk-roster summary svg:last-child')).transform === 'matrix(-1, 0, 0, -1, 0, 0)'`);
  for (const [width, height] of [[1366, 768], [1920, 1080]]) {
    await cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    assert.deepEqual(await bulkScrollAreas(), ['assignment-dialog-body']);
    assert.equal(await evaluate(`{
      const roster = document.querySelector('.bulk-roster ul');
      const confirm = document.querySelector('.bulk-dialog .primary');
      roster.children.length === 25 && roster.scrollHeight === roster.clientHeight &&
        confirm.getBoundingClientRect().bottom < innerHeight && !confirm.disabled;
    }`), true);
    if (width === 1366) {
      await checkBulkWheel(25);
      await evaluate(`document.querySelector('.bulk-details summary').scrollIntoView({ block: 'center' })`);
      await screenshot('poc22-wheel-after-s04-25-1366.png');
    }
    await evaluate(`document.querySelector('.bulk-details summary').scrollIntoView({ block: 'start' })`);
    await screenshot(`poc22-scroll-after-s04-25-${width}.png`);
  }
  await evaluate(`document.querySelector('.bulk-roster summary').click()`);
  assert.equal(await evaluate(`document.querySelectorAll('.bulk-participants select')[2].options.length`), 2);
  await evaluate(`{
    const selections = [...document.querySelectorAll('.bulk-participants select')];
    window.initialChoices = selections.map(choice => choice.value);
    for (const choice of selections.slice(0, 2)) {
      choice.selectedIndex = choice.selectedIndex === 1 ? 2 : 1;
      choice.onchange();
    }
    window.manualChoices = selections.slice(0, 2).map(choice => choice.value);
  }`);
  assert.deepEqual(await evaluate(`[...document.querySelectorAll('.bulk-participants select')].slice(2).map(choice => choice.value)`),
    await evaluate(`initialChoices.slice(2)`));
  await evaluate(`[...document.querySelectorAll('.bulk-assessors tr')].find(row => row.querySelector('input') &&
    [...document.querySelector('.bulk-participants select').options].find(option => option.value === manualChoices[0]).text ===
    row.querySelector('label').textContent).querySelector('input').click()`);
  assert.equal(await evaluate(`manualConfirmations.length`), 1);
  assert.equal(await evaluate(`document.querySelectorAll('.bulk-assessors input:checked').length`), 4);
  await clickQuantity(0, 'increase');
  assert.deepEqual(await evaluate(`[...document.querySelectorAll('.bulk-participants select')].slice(0, 2).map(choice => choice.value)`),
    await evaluate(`manualChoices`));
  assert.deepEqual(await newCounts(), await evaluate(`[...document.querySelectorAll('.bulk-assessors tbody input')].map(check => {
    const name = check.labels[0].textContent;
    return [...document.querySelectorAll('.bulk-participants select')].filter(choice => choice.selectedOptions[0].text === name).length;
  })`));
  await evaluate(`document.querySelector('.bulk-details summary').scrollIntoView({ block: 'center' })`);
  await waitFor(`getComputedStyle(document.querySelector('.bulk-roster summary svg:last-child')).transform === 'none'`);
  await screenshot('poc22-quantities-individual-1920.png');
  await evaluate(`{
    const search = document.querySelector('.bulk-tools input');
    search.value = 'Schoenmakers'; search.oninput();
  }`);
  assert.equal(await evaluate(`document.querySelectorAll('.bulk-participants select').length`), 6);
  assert.equal(await evaluate(`document.querySelector('.bulk-dialog .primary').textContent`), '25 deelnemers toewijzen');
  await evaluate(`document.querySelector('.bulk-tools input').value = ''; document.querySelector('.bulk-tools input').oninput()`);
  for (const [width, height] of [[1366, 768], [1920, 1080], [1366, 600]]) {
    await cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    const layout = await evaluate(`{
      const list = document.querySelector('.bulk-participants');
      const body = document.querySelector('.assignment-dialog-body');
      const actions = document.querySelector('.assignment-dialog-actions');
      ({ tableHeightOverflow: list.scrollHeight - list.clientHeight, tableWidthOverflow: list.scrollWidth - list.clientWidth,
        bodyWidthOverflow: body.scrollWidth - body.clientWidth, footerBottom: actions.getBoundingClientRect().bottom });
    }`);
    assert.ok(layout.tableHeightOverflow <= 1 && layout.tableWidthOverflow <= 1 &&
      layout.bodyWidthOverflow <= 1 && layout.footerBottom < height, JSON.stringify(layout));
    assert.deepEqual(await bulkScrollAreas(), ['assignment-dialog-body']);
    if (height === 600) {
      await evaluate(`document.querySelector('.bulk-participants tbody tr:last-child select').focus()`);
      await waitFor(`(() => {
        const choice = document.activeElement.getBoundingClientRect();
        const actions = document.querySelector('.assignment-dialog-actions').getBoundingClientRect();
        return document.querySelector('.assignment-dialog-body').scrollTop > 0 && choice.bottom <= actions.top;
      })()`);
    }
    await screenshot(`poc22-s04-individual-${width}x${height}.png`);
  }
  await evaluate(`window.acceptManualChange = true; document.querySelector('.bulk-reset').click()`);
  assert.equal(await evaluate(`document.querySelector('.bulk-reset').disabled`), true);
  await closeBulk();
  assert.equal(await evaluate(`document.activeElement === document.querySelector('.participant-meta button')`), true);
  assert.equal(await evaluate(`bulkPosts.length`), 0);
  assert.match(await evaluate(`document.querySelector('.participant-meta').textContent`), /5 van 30/);

  await cdp('Emulation.setDeviceMetricsOverride', { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false });
  await evaluate(`{ const status = document.querySelector('#participant-status'); status.value = 'notAssigned'; status.onchange() }`);
  await evaluate(`for (const row of [...document.querySelectorAll('.participant-table tbody tr')].slice(0, 2)) row.cells[1].click()`);
  await openAction('assign');
  await waitFor(`document.querySelectorAll('.bulk-assessors input').length === 4`);
  assert.equal(await bulkContext(), '2 geselecteerde deelnemers');
  assert.deepEqual(await bulkHeaders(), ['Beoordelaar', 'Bestaand', 'Nieuw', 'Totaal']);
  await selectAssessors([0, 1]);
  assert.equal(await bulkProgress(), '');
  await screenshot('poc22-ux-after-two-existing-1920.png');
  await evaluate(`const button = document.querySelector('.bulk-dialog .primary'); button.click(); button.click()`);
  await waitFor(`!document.querySelector('dialog') && document.querySelector('.processing-results')`);
  assert.equal(await evaluate(`bulkPosts.length`), 1);
  assert.equal(await evaluate(`bulkPosts[0].path`), '/api/assignments');
  assert.deepEqual(await evaluate(`bulkPosts[0].body.items.map(row => row.participationId.slice(-3))`), ['205', '206']);
  assert.deepEqual(await evaluate(`bulkPosts[0].body.items.map(row => Object.keys(row).sort())`),
    Array.from({ length: 2 }, () => ['assessorId', 'expectedRevision', 'participationId']));
  assert.match(await evaluate(`document.querySelector('.result-table').textContent`), /Jules De Vries.*niet meer bevoegd/);
  assert.equal(await evaluate(`document.querySelectorAll('.processing-results input').length`), 1);
  await screenshot('poc22-s08-mixed-1920.png');
  await evaluate(`document.querySelector('.processing-results input').click(); document.querySelector('.result-actions button').click()`);
  await waitFor(`document.querySelector('#assignment-assessor')?.options.length === 5`);
  assert.equal(await evaluate(`bulkPosts.length`), 1);
  await screenshot('poc22-s08-recovery-1920.png');
  await evaluate(`const choice = document.querySelector('#assignment-assessor'); choice.selectedIndex = 2; choice.onchange(); document.querySelector('dialog .primary').click()`);
  await waitFor(`!document.querySelector('dialog') && document.querySelector('.processing-results')?.textContent.includes('succesvol toegewezen')`);
  assert.deepEqual(await evaluate(`bulkPosts[1].body.items.map(row => row.participationId.slice(-3))`), ['206']);
  assert.equal(await evaluate(`bulkPosts[0].key !== bulkPosts[1].key && bulkPosts.every(post => post.user === bulkApp.context.user.userId)`), true);
  await backToParticipants();
  assert.match(await evaluate(`document.querySelector('.participant-meta').textContent`), /7 van 30/);
  await openRemaining();
  await selectAssessors([0, 1, 2, 3]);
  const automaticCount = (await newCounts())[0];
  await clickQuantity(0, 'increase');
  assert.equal((await newCounts())[0], automaticCount + 1);
  await evaluate(`document.querySelector('.bulk-details summary').click()`);
  await waitFor(`document.querySelectorAll('.bulk-participants select').length === 23`);
  const submittedChoices = await evaluate(`[...document.querySelectorAll('.bulk-participants select')].map(choice => choice.value)`);
  await evaluate(`document.querySelector('.bulk-dialog .primary').click()`);
  await waitFor(`!document.querySelector('dialog') && document.querySelector('#result-title')?.textContent.includes('23 van de 23')`);
  assert.equal(await evaluate(`bulkPosts[2].body.items.length`), 23);
  assert.deepEqual(await evaluate(`bulkPosts[2].body.items.map(row => row.assessorId)`), submittedChoices);
  await evaluate(`document.querySelector('.processing-results > .back-button').click()`);
  await waitFor(`document.querySelector('.participant-meta .assignment-progress-count')?.textContent === 'Volledig toegewezen'`);
  await progress(30, 30);
  assert.equal(await evaluate(`document.querySelector('.participant-meta button') === null`), true);
  const previousIds = preservedRelationships.map(([id]) => id);
  assert.deepEqual(await evaluate(`bulkApp.client.getParticipations('${demo}').then(({ items }) =>
    items.filter(row => ${JSON.stringify(previousIds)}.includes(row.participationId))
      .map(row => [row.participationId, row.activeAssignment, row.revision]))`), preservedRelationships);
  assert.equal(await evaluate(`bulkPosts.every(post => post.body.items.every(item =>
    !${JSON.stringify(previousIds)}.includes(item.participationId)))`), true);

  // The production example remains small. The controlled adapter supplies a larger scoped snapshot for layout and keyboard checks.
  await evaluate(`window.bulkSnapshotVariant = 'large'; bulkApp.context.navigate('toetsmomenten', '${demo}')`);
  await waitFor(`document.querySelectorAll('.participant-table tbody tr').length === 280`);
  const backgroundScroll = await evaluate(`window.scrollTo(0, 180); window.scrollY`);
  assert.ok(backgroundScroll > 0);
  await openRemaining();
  await selectAssessors([0, 3]);
  // The existing successful demo assignments precede the synthetic candidates in this snapshot.
  await waitFor(`document.querySelector('.bulk-dialog .primary:enabled')`);
  assert.equal(await bulkContext(), '250 resterende deelnemers');
  await evaluate(`for (const summary of document.querySelectorAll('.bulk-dialog summary')) summary.click()`);
  await waitFor(`document.querySelectorAll('.bulk-participants select').length === 250`);
  const bulkFrame = () => evaluate(`[...document.querySelectorAll('.bulk-dialog .assignment-dialog-heading,.bulk-dialog .assignment-dialog-actions')]
    .map(element => { const bounds = element.getBoundingClientRect(); return [bounds.top, bounds.bottom]; })`);
  for (const [width, height] of [[1366, 600], [1366, 768], [1920, 1080]]) {
    await cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    assert.deepEqual(await bulkScrollAreas(), ['assignment-dialog-body']);
    if (height === 600) await checkBulkWheel(250);
    await evaluate(`document.querySelector('.assignment-dialog-body').scrollTop = 0`);
    const frame = await bulkFrame();
    assert.ok(frame[0][0] >= 0 && frame[1][1] <= height);
    await evaluate(`document.querySelector('.bulk-participants tbody tr:nth-last-child(2) select').focus()`);
    await key('Tab', 'Tab', 9);
    await waitFor(`(() => {
      const last = document.querySelector('.bulk-participants tbody tr:last-child select');
      const sticky = document.querySelector('.bulk-participants thead th').getBoundingClientRect();
      const footer = document.querySelector('.bulk-dialog .assignment-dialog-actions').getBoundingClientRect();
      const bounds = last.getBoundingClientRect();
      return document.activeElement === last && bounds.top >= sticky.bottom && bounds.bottom <= footer.top;
    })()`);
    assert.deepEqual(await bulkFrame(), frame);
    const positionBefore = await evaluate(`document.activeElement.getBoundingClientRect().top`);
    const candidate = await evaluate(`document.activeElement.value`);
    const firstOption = await evaluate(`document.activeElement.selectedIndex === 1`);
    await key(firstOption ? 'ArrowDown' : 'ArrowUp', firstOption ? 'ArrowDown' : 'ArrowUp', firstOption ? 40 : 38);
    await waitFor(`document.activeElement.value !== ${JSON.stringify(candidate)}`);
    const edited = await evaluate(`document.activeElement.value`);
    assert.ok(Math.abs((await evaluate(`document.activeElement.getBoundingClientRect().top`)) - positionBefore) <= 1);
    const before = await evaluate(`document.querySelector('.assignment-dialog-body').scrollTop`);
    await evaluate(`document.querySelector('.bulk-increase:enabled').click()`);
    assert.deepEqual(await evaluate(`[document.querySelector('.assignment-dialog-body').scrollTop,
      document.querySelector('.bulk-participants tbody tr:last-child select').value]`), [before, edited]);
    await evaluate(`document.querySelector('.bulk-participants tbody tr:last-child select').focus()`);
    await key('Tab', 'Tab', 9);
    assert.equal(await evaluate(`document.activeElement.textContent`), 'Annuleren');
    await key('Tab', 'Tab', 9);
    assert.equal(await evaluate(`document.activeElement.textContent`), '250 deelnemers toewijzen');
    await cdp('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 10, y: height - 10, deltaX: 0, deltaY: 400 });
    await evaluate(`new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))`);
    assert.equal(await evaluate(`window.scrollY`), backgroundScroll);
    await screenshot(`poc22-scroll-after-s04-250-${width}x${height}.png`);
  }
  await closeBulk();
  await evaluate(`window.bulkSnapshotVariant = ''`);

  await evaluate(`bulkApp.context.navigate('toetsmomenten', '8d727e93-6e53-5f3a-b3c8-d17fab40a6b6')`);
  await waitFor(`document.querySelector('.participant-meta button')?.textContent === 'Alle deelnemers toewijzen'`);
  await evaluate(`window.delayBulkCandidates = true; document.querySelector('.participant-meta button').click()`);
  await waitFor(`window.finishBulkCandidates?.length === 1`);
  await switchUser(1);
  await waitFor(`!document.querySelector('dialog') && document.querySelector('.session-results tbody')?.textContent.includes('HTTP-BUS')`);
  assert.equal(await evaluate(`bulkCandidates.slice(-1).every(request => request.signal.aborted)`), true);
  await evaluate(`finishBulkCandidates.forEach(finish => finish())`);
  assert.equal(await evaluate(`bulkPosts.length`), 3);

  await switchUser(0);
  await evaluate(`window.delayBulkCandidates = false; window.loseBulkResult = true;
    bulkApp.context.navigate('toetsmomenten', '8d727e93-6e53-5f3a-b3c8-d17fab40a6b6')`);
  await waitFor(`document.querySelector('.participant-meta button')?.textContent === 'Alle deelnemers toewijzen'`);
  await evaluate(`document.querySelector('.participant-meta button').click()`);
  await waitFor(`document.querySelectorAll('.bulk-assessors input').length === 3`);
  await selectAssessors([0, 1]);
  await evaluate(`for (const summary of document.querySelectorAll('.bulk-dialog summary')) summary.click()`);
  await waitFor(`document.querySelectorAll('.bulk-participants select').length === 3 &&
    getComputedStyle(document.querySelector('.bulk-roster summary svg:last-child')).transform === 'matrix(-1, 0, 0, -1, 0, 0)'`);
  assert.deepEqual(await bulkScrollAreas(), []);
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1366, height: 600, deviceScaleFactor: 1, mobile: false });
  await checkBulkWheel(3);
  await screenshot('poc22-wheel-after-s04-3-1366x600.png');
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false });
  await screenshot('poc22-scroll-after-s04-3-1920.png');
  await evaluate(`document.querySelector('.bulk-dialog .primary').click()`);
  await waitFor(`!document.querySelector('dialog') && document.querySelector('.bulk-interrupted')`);
  assert.match(await evaluate(`document.querySelector('.bulk-interrupted').textContent`), /1 volgens opdracht toegewezen.*2 open/);
  assert.equal(await evaluate(`bulkPosts.length`), 4, 'no automatic replay after a lost response');
  await evaluate(`document.querySelector('.bulk-interrupted button').click()`);
  await waitFor(`document.querySelector('.bulk-dialog .primary:enabled')`);
  await evaluate(`document.querySelector('.bulk-dialog .primary').click()`);
  await waitFor(`!document.querySelector('dialog') && document.querySelector('#result-title')?.textContent.includes('2 van de 2')`);
  assert.deepEqual(await evaluate(`bulkPosts[4].body.items`), await evaluate(`bulkPosts[3].body.items.slice(1)`));
  assert.notEqual(await evaluate(`bulkPosts[3].key`), await evaluate(`bulkPosts[4].key`));

  // A stale candidate read cannot silently advance the reviewed roster revision.
  await evaluate(`resetBulkDemo(); window.bulkSnapshotVariant = 'stale'; bulkApp.context.navigate('toetsmomenten', '${demo}')`);
  await waitFor(`document.querySelector('#assign-remaining')`);
  await evaluate(`document.querySelector('#assign-remaining').click()`);
  await waitFor(`document.querySelector('.assignment-dialog-status')?.textContent.includes('gewijzigd')`);
  assert.equal(await bulkConfirm(), true);
  await closeBulk();
  await evaluate(`window.bulkSnapshotVariant = ''; window.failThree = true`);
  await openRemaining();
  await selectAssessors([3]);
  await evaluate(`document.querySelector('.bulk-dialog .primary').click()`);
  await waitFor(`document.querySelectorAll('.processing-results input').length === 3`);
  await evaluate(`for (const input of [...document.querySelectorAll('.processing-results input')].slice(0, 2)) input.click();
    document.querySelector('.result-actions button').click()`);
  await waitFor(`document.querySelector('.bulk-dialog .primary:enabled')`);
  assert.equal(await bulkContext(), '2 geselecteerde deelnemers');
  assert.equal(await evaluate(`document.querySelector('.assignment-review').hidden`), true);
  assert.equal(await evaluate(`bulkPosts.length`), 6);
  await evaluate(`document.querySelector('.bulk-dialog .primary').click()`);
  await waitFor(`document.querySelector('#result-title')?.textContent.includes('2 van de 2')`);
  assert.deepEqual(await evaluate(`bulkPosts[6].body.items`), await evaluate(`bulkPosts[5].body.items.slice(0, 2)`));
  console.log('PASS: stale revision blocks submit, S08 restores only two selected failures without spurious conflicts');
  assert.deepEqual(runtimeErrors, []);
  console.log('PASS: POC-22 filtered remaining scope, explicit selection, eligibility, manual edits and reset, cancellation, mixed result and targeted recovery, group success, layout and domain change');
  console.log('PASS: POC-22 context-dependent tables, scope disclosure, row and checkbox selection, confirmation and compact/expanded layouts');
  console.log('PASS: S04 wheel over student rows with 3, 25 and 250 participants, single scroll position, pinned heading and footer, keyboard editing and scroll position retention');
} finally {
  socket?.close();
  browser.kill();
  // Chrome helper processes can release profile files slightly after the parent.
  try { await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }
  catch { console.warn(`Temporary browser profile remains: ${profile}`); }
}

