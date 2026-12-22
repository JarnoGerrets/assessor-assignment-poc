// Run after a Release build with the isolated emulator on 5673. See docs/phase-4.md.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { resolve, join, basename } from 'node:path';
import { tmpdir } from 'node:os';
import { createServer } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as sleep } from 'node:timers/promises';
import { chromium } from '../.artifacts/live-tools/node_modules/playwright-core/index.mjs';

const bus = 'Endpoint=sb://localhost:5673;SharedAccessKeyName=RootManageSharedAccessKey;SharedAccessKey=SAS_KEY_VALUE;UseDevelopmentEmulator=true;';
const work = mkdtempSync(join(tmpdir(), 'poc73-'));
const output = resolve('.artifacts/live');
mkdirSync(output, { recursive: true });
const processes = new Set();
const errors = [];
const executablePath = process.env.CHROME_PATH || ['C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/google-chrome', '/usr/bin/chromium'].find(existsSync);
const browser = await chromium.launch({ executablePath });
const dll = project => resolve(process.argv[2] || project + '/bin/Release/net10.0', basename(project) + '.dll');
function launch(project, args, messaging) {
  const child = spawn('dotnet', [dll(project), ...args], { windowsHide: true, cwd: work,
    env: { ...process.env, DOTNET_ENVIRONMENT: 'Development', SERVICE_BUS_CONNECTION_STRING: messaging ? bus : '' } });
  processes.add(child);
  child.log = '';
  for (const stream of [child.stdout, child.stderr]) stream.on('data', data => child.log += data);
  child.once('exit', () => processes.delete(child));
  return child;
}
async function stop(child) {
  if (child.exitCode === null && !child.signalCode) {
    const done = once(child, 'exit');
    child.kill();
    await done;
  }
}
async function wait(check, timeout = 15000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (await check()) return;
    await sleep(60);
  }
  throw Error('Timed out waiting for ' + check);
}
async function host(project, args, messaging = true, address = 'http://127.0.0.1:0') {
  const child = launch(project, [...args, '--urls=' + address, '--Logging:LogLevel:Default=Warning',
    '--Logging:LogLevel:Microsoft.Hosting.Lifetime=Information',
    '--Logging:LogLevel:AssessorAssignment.Infrastructure.Messaging=Information'], messaging);
  const url = () => child.log.match(/Now listening on: (http:\/\/127\.0\.0\.1:\d+)/)?.[1];
  await wait(() => url() || child.exitCode !== null);
  assert.ok(url(), child.log.slice(-1000));
  return { child, url: url() };
}
let api, student, assessor;
async function central(messaging) {
  if (api) await stop(api.child);
  api = await host('src/AssessorAssignment.Api', [
    '--webroot=' + resolve('src/AssessorAssignment.Api/wwwroot'),
    '--ConnectionStrings:DefaultConnection=Data Source=live.db;Foreign Keys=True',
    '--Sources:Student:TimeoutSeconds=10', '--Sources:Assessor:TimeoutSeconds=10',
    '--Sources:Student:BaseAddress=' + student.url + '/', '--Sources:Assessor:BaseAddress=' + assessor.url + '/',
  ], messaging, api?.url);
}
async function mutate(source, path, enabled) {
  const response = await fetch(source.url + '/simulation/' + path, { method: 'POST',
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ enabled }) });
  assert.equal(response.status, 200);
  const { eventId } = await response.json();
  await wait(() => api.child.log.includes('message ' + eventId));
}
let A, B, C;
async function open(business = false, failFirst = false) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  const stats = { changes: [], reads: [], ready: 0 };
  page.on('pageerror', e => errors.push(e.message));
  page.on('request', request => {
    const path = new URL(request.url()).pathname;
    if (request.method() === 'GET' && path.startsWith('/api/')) stats.reads.push(path);
  });
  page.on('websocket', socket => socket.on('framereceived', ({ payload }) => {
    for (const chunk of String(payload).split('\x1e').filter(Boolean)) {
      const frame = JSON.parse(chunk);
      if (frame.target === 'Ready') stats.ready++;
      if (frame.target === 'Changed') stats.changes.push(frame.arguments[0]);
    }
  }));
  if (failFirst) await page.route('**/live/assignments/negotiate*', route => route.abort(), { times: 1 });
  await page.addInitScript(() => {
    const Native = window.WebSocket;
    window.WebSocket = class extends Native {
      constructor(...args) { super(...args); window.testSocket = this; }
    };
  });
  await page.goto(api.url + '/#toetsmomenten');
  await page.locator('.session-row-link').first().waitFor();
  if (failFirst) await page.locator('#live-warning').filter({ hasText: 'Liveverbinding' }).waitFor();
  await wait(() => stats.ready > 0);
  if (business) {
    await page.selectOption('#user', { index: 1 });
    await wait(() => stats.ready === 2);
    await page.locator('.session-row-link').first().waitFor();
  }
  return { context, page, stats };
}
const row = id => 'tr[data-participation-id="' + id + '"]';
const progress = (page, count, total = 29) => page.getByText(count + ' van ' + total + ' toegewezen', { exact: true }).waitFor();
function reset() {
  for (const { stats } of [A, B, C]) { stats.changes.length = stats.reads.length = 0; }
}
function report(label, foreign = false) {
  const counts = [A, B, C].map(({ stats }) => [stats.changes.length, stats.reads.length]);
  console.log(label, JSON.stringify(counts));
  if (!foreign) assert.equal(C.stats.changes.length, 0, 'foreign change in Business');
  reset();
}
async function call(path, items) {
  return A.page.evaluate(async ({ path, items }) => {
    const headers = { 'X-Demo-User-Id': document.querySelector('#user').value };
    if (items) Object.assign(headers, { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() });
    const res = await fetch('/api/' + path, { headers, method: items ? 'POST' : 'GET', body: items && JSON.stringify({ items }) });
    return res.ok ? res.json() : res.status;
  }, { path, items });
}
async function command(path, items) {
  const result = await call('assignments' + path, items);
  assert.equal(result.summary?.processedCount, items.length, JSON.stringify(result));
  return result.results;
}
const create = (id, assessorId, expectedRevision = 0) => ({ participationId: id, assessorId, expectedRevision });
const end = result => ({ participationId: result.participationId, expectedRevision: result.currentRevision,
  expectedActiveAssignmentId: result.assignmentId, reason: 'Controle fase 4' });
async function openAssign(page, id) {
  await page.locator(row(id) + ' input').check();
  await page.click('[data-action=assign]');
  await page.waitForSelector('#assignment-assessor:enabled');
}
async function cancel(page) { await page.click('dialog button[type=button]'); }
// The standard fixture has at most 29 enrolled per moment. Supply 300 distinct
// controlled rows over HTTP, using the same assessment and real assessor service.
async function largeBatch(session, candidate) {
  const root = '/api/domains/' + session.domain.domainId;
  const path = root + '/sessions/' + session.sessionId;
  const source = await (await fetch(student.url + path)).json();
  const template = (await (await fetch(student.url + path + '/participations')).json()).find(p => p.enrollmentStatus === 'enrolled');
  const rows = Array.from({ length: 300 }, (_, i) => ({ ...template, participationId: crypto.randomUUID(),
    studentId: crypto.randomUUID(), student: { ...template.student, studentNumber: 'LIVE-' + i } }));
  source.enrolledParticipationIds = rows.map(r => r.participationId);
  const controlled = createServer(async (req, res) => {
    res.setHeader('Content-Type', 'application/json');
    let body;
    if (req.url === root + '/sessions') body = [source];
    else if (req.url === path) body = source;
    else if (req.url === path + '/participations') body = rows;
    else if (req.url === root + '/participations/lookup') {
      let input = '';
      for await (const chunk of req) input += chunk;
      const keys = new Set(JSON.parse(input).keys);
      body = { items: rows.filter(row => keys.has(row.participationId)), notFound: [] };
    } else body = [];
    res.end(JSON.stringify(body));
  });
  controlled.listen(0, '127.0.0.1');
  await once(controlled, 'listening');
  try {
    student.url = 'http://127.0.0.1:' + controlled.address().port;
    const ready = B.stats.ready;
    await central(false);
    await wait(() => B.stats.ready > ready);
    await B.page.click('a[href="#toetsmomenten/' + session.sessionId + '"].session-row-link');
    await progress(B.page, 0, 300);
    await sleep(600);
    reset();
    await command('', rows.map(row => create(row.participationId, candidate.assessorId)));
    await progress(B.page, 300, 300);
    await sleep(900);
    assert.equal(B.stats.changes.length, 1);
    assert.equal(B.stats.reads.length, 1);
    report('300 controlled participations');
  } finally { controlled.close(); }
}

async function run() {
  student = await host('mocks/StudentPublisher', ['serve']);
  assessor = await host('mocks/AssessorPublisher', ['serve']);
  await central(false);
  A = await open();
  B = await open(false, true);
  C = await open(true);
  const session = (await call('sessions')).items.find(s => s.enrolledParticipantCount === 29 && s.status === 'scheduled');
  const sid = session.sessionId;
  const roster = 'sessions/' + sid + '/participations';
  const items = (await call(roster)).items;
  const enrolled = items.filter(x => x.enrollmentStatus === 'enrolled').map(x => x.participationId);
  const [p, q, r, s, t, u, v] = enrolled;
  const extra = items.find(x => x.enrollmentStatus === 'withdrawn').participationId;
  const [a, b] = (await call('participations/' + p + '/candidates')).items;
  const ap = A.page, bp = B.page;
  for (const page of [ap, bp]) {
    await page.click('a[href="#toetsmomenten/' + sid + '"].session-row-link');
    await progress(page, 0);
    await page.locator('#live-warning').filter({ hasText: 'Service Bus' }).waitFor();
  }
  await sleep(500);
  await openAssign(ap, p);
  await ap.selectOption('#assignment-assessor', a.assessorId);
  reset();
  await ap.click('dialog [type=submit]');
  await ap.waitForSelector('#result-title');
  await progress(bp, 1);
  assert.ok(await ap.isVisible('#result-title'));
  assert.deepEqual(B.stats.changes, [{ kind: 'assignment', sessionIds: [sid] }]);
  assert.equal(B.stats.reads.length, 1);
  report('create, no broker, own S08');
  const resultText = await ap.innerText('.processing-results');
  await bp.locator(row(p) + ' input').check();
  await bp.click('[data-action=replace]');
  await bp.check('input[value=replace]');
  await bp.selectOption('#change-assessor', b.assessorId);
  await bp.fill('#change-reason', 'Behoud mijn toelichting');
  const current = (await call(roster)).items.find(x => x.participationId === p);
  reset();
  const [replacement] = await command('/replace', [{ participationId: p, expectedRevision: current.revision,
    expectedActiveAssignmentId: current.activeAssignment.assignmentId, replacementAssessorId: b.assessorId,
    reason: 'Andere medewerker', kind: 'replace' }]);
  await bp.waitForSelector('.review-change');
  assert.equal(await bp.inputValue('#change-reason'), 'Behoud mijn toelichting');
  assert.ok(await bp.isChecked('input[value=replace]'));
  assert.ok(await bp.isDisabled('dialog [type=submit]'));
  await bp.locator('.assignment-person-assessor').filter({ hasText: b.displayName }).waitFor();
  await bp.selectOption('#change-assessor', a.assessorId);
  assert.ok(await bp.isDisabled('dialog [type=submit]'));
  await bp.check('.review-change');
  assert.ok(await bp.isEnabled('dialog [type=submit]'));
  await bp.uncheck('.review-change');
  await bp.screenshot({ path: join(output, 'conflict.png') });
  report('replace + dialog conflict');
  await cancel(bp);
  await bp.locator(row(p) + ' button').click();
  await bp.waitForSelector('.details-current');
  reset();
  await command('/terminate', [end(replacement)]);
  await bp.locator('.details-assessor').filter({ hasText: 'Geen beoordelaar' }).waitFor();
  assert.equal(await ap.innerText('.processing-results'), resultText);
  report('terminate + S06');
  await bp.click('.participation-details .back-button');
  await progress(bp, 0);
  await bp.click('.clear-selection');
  const ready = B.stats.ready;
  reset();
  await central(true);
  await wait(() => B.stats.ready > ready);
  await bp.waitForSelector('#live-warning', { state: 'hidden' });
  assert.ok(B.stats.reads.includes('/api/' + roster));
  report('API restart');

  const enrollment = id => 'participations/' + id + '/enrollment';
  const qualification = 'assessors/' + a.assessorId + '/qualifications/' + session.assessment.assessmentId;
  await bp.locator(row(q) + ' input').check();
  await bp.locator(row(r) + ' input').check();
  await bp.fill('#participant-search', 'STU');
  reset();
  await mutate(student, enrollment(q), false);
  await progress(bp, 0, 28);
  assert.equal(await bp.locator('tbody input:checked').count(), 1);
  assert.ok(await bp.isChecked(row(r) + ' input'));
  assert.ok(await bp.isVisible('.participants .notice'));
  assert.equal(await bp.inputValue('#participant-search'), 'STU');
  assert.equal(await bp.evaluate(() => document.activeElement.id), 'participant-search');
  await bp.evaluate(() => window.scrollTo(0, 0));
  await bp.screenshot({ path: join(output, 'selection.png') });
  report('withdrawal with selection');
  await mutate(student, enrollment(extra), true);
  await progress(bp, 0);
  assert.ok(await bp.isEnabled(row(extra) + ' input'));
  report('enrollment without local relationship');
  await bp.fill('#participant-search', '');
  await bp.click('[data-action=assign]');
  await bp.selectOption('#assignment-assessor', a.assessorId);
  reset();
  await mutate(assessor, qualification, false);
  await bp.locator('.assignment-dialog-status').filter({ hasText: 'niet meer bevoegd' }).waitFor();
  assert.ok(await bp.isDisabled('dialog [type=submit]'));
  assert.ok(await bp.isChecked(row(r) + ' input'));
  report('invalid candidate');
  await mutate(assessor, qualification, true);
  await bp.waitForFunction(id => [...document.querySelector('#assignment-assessor').options].some(o => o.value === id), a.assessorId);
  await bp.selectOption('#assignment-assessor', a.assessorId);
  reset();
  await command('', [create(r, a.assessorId)]);
  await bp.locator('.assignment-dialog-status').filter({ hasText: 'inmiddels toegewezen' }).waitFor();
  assert.ok(await bp.isDisabled('dialog [type=submit]'));
  await cancel(bp);
  report('competing assignment');
  await mutate(assessor, qualification, false);
  await progress(bp, 0);
  await bp.locator(row(r)).filter({ hasText: 'Zonder toewijzing' }).waitFor();
  report('automatic termination after revocation');
  await mutate(assessor, qualification, true);
  await wait(() => B.stats.reads.length > 0);
  await sleep(250);
  reset();
  await command('', [create(s, a.assessorId)]);
  await progress(bp, 1);
  reset();
  await mutate(student, enrollment(s), false);
  await progress(bp, 0, 28);
  await bp.locator(row(s)).filter({ hasText: 'Uitgetekend' }).waitFor();
  report('automatic termination after withdrawal');

  const db = new DatabaseSync(join(work, 'live.db'));
  db.exec("CREATE TRIGGER FailLive BEFORE INSERT ON OutboxMessages BEGIN SELECT RAISE(ABORT, 'rollback'); END");
  assert.equal(await call('assignments', [create(t, a.assessorId)]), 500);
  db.exec('DROP TRIGGER FailLive');
  db.close();
  await sleep(1100);
  assert.equal(B.stats.changes.length, 0);
  report('rollback');

  // SignalR-only outage. HTTP stays usable and the tab can still open and cancel S04.
  const negotiate = '**/live/assignments/negotiate*';
  await bp.route(negotiate, route => route.abort());
  const connected = B.stats.ready;
  await bp.evaluate(() => window.testSocket.close());
  await bp.locator('#live-warning').filter({ hasText: 'Liveverbinding' }).waitFor();
  await openAssign(bp, t);
  await cancel(bp);
  await bp.unroute(negotiate);
  await wait(() => B.stats.ready > connected);
  await bp.waitForSelector('#live-warning', { state: 'hidden' });
  assert.ok(await bp.isChecked(row(t) + ' input'));
  await bp.click('.clear-selection');
  report('SignalR only interrupted');
  for (const [status, text] of [[503, 'Brongegevens'], [0, 'centrale API']]) {
    await bp.route('**/api/' + roster, route => status
      ? route.fulfill({ status, json: { error: { code: 'sourceUnavailable' } } }) : route.abort(), { times: 1 });
    await bp.evaluate(() => window.dispatchEvent(new Event('pageshow')));
    await bp.locator('#live-warning').filter({ hasText: text }).waitFor();
    await bp.waitForSelector('#live-warning', { state: 'hidden' });
    assert.equal(B.stats.reads.length, 2);
    report('simulated HTTP failure ' + status);
  }

  const prior = B.stats.ready;
  await B.context.setOffline(true);
  await bp.evaluate(() => window.testSocket.close());
  await bp.locator('#live-warning').filter({ hasText: 'Liveverbinding' }).waitFor();
  await command('', [create(t, a.assessorId)]);
  await sleep(900);
  assert.equal(B.stats.changes.length, 0);
  await B.context.setOffline(false);
  await wait(() => B.stats.ready > prior);
  await progress(bp, 1, 28);
  await bp.waitForSelector('#live-warning', { state: 'hidden' });
  report('offline + reconnect');
  await bp.evaluate(() => Object.defineProperty(document, 'hidden', { value: true, configurable: true }));
  await command('', [create(u, b.assessorId)]);
  await sleep(1000);
  assert.equal(B.stats.reads.length, 0);
  await bp.evaluate(() => {
    delete document.hidden;
    document.dispatchEvent(new Event('visibilitychange'));
    window.dispatchEvent(new Event('pageshow'));
    window.dispatchEvent(new Event('focus'));
  });
  await progress(bp, 2, 28);
  assert.equal(B.stats.reads.length, 1);
  report('simulated sleep + resume');

  let release;
  const barrier = new Promise(resolve => release = resolve);
  let holding = false;
  await bp.route('**/api/' + roster, async route => {
    const response = await route.fetch();
    holding = true;
    await barrier;
    await route.fulfill({ response });
  }, { times: 1 });
  await command('', [create(v, a.assessorId)]);
  await wait(() => holding);
  await command('', [create(enrolled[7], a.assessorId)]);
  await wait(() => B.stats.changes.length === 2);
  await command('', [create(enrolled[8], b.assessorId)]);
  await wait(() => B.stats.changes.length === 3);
  assert.equal(B.stats.reads.length, 1);
  release();
  await progress(bp, 5, 28);
  assert.equal(B.stats.reads.length, 2);
  report('three changes during slow HTTP');

  const batch = enrolled.slice(9).map(id => create(id, b.assessorId));
  const created = await command('', batch);
  await progress(bp, 5 + batch.length, 28);
  await sleep(450);
  assert.equal(B.stats.changes.length, 1);
  assert.equal(B.stats.reads.length, 1);
  report('bulk create ' + batch.length);
  for (const id of enrolled.slice(9, 11)) await bp.locator(row(id) + ' input').check();
  await bp.click('[data-action=terminate]');
  await bp.fill('#change-reason', 'Groepsactie');
  const changed = await command('/replace', created.map(x => ({ ...end(x), kind: 'replace', replacementAssessorId: a.assessorId })));
  await bp.locator(row(batch[0].participationId)).filter({ hasText: a.displayName }).waitFor();
  await bp.waitForSelector('.review-change');
  assert.equal(await bp.inputValue('#change-reason'), 'Groepsactie');
  assert.ok(await bp.isDisabled('dialog [type=submit]'));
  assert.equal(await bp.locator('.assignment-group input:checked').count(), 2);
  await cancel(bp);
  report('bulk replace ' + batch.length);
  await command('/terminate', changed.map(end));
  await progress(bp, 5, 28);
  assert.equal(B.stats.changes.length, 1);
  assert.equal(B.stats.reads.length, 1);
  report('bulk terminate ' + batch.length);
  assert.equal(await ap.innerText('.processing-results'), resultText);

  await bp.click('.participants .back-button');
  await bp.waitForSelector('.session-overview');
  await bp.fill('#session-search', session.assessment.code);
  await bp.click('.session-filters [type=submit]');
  await bp.waitForSelector('.session-overview');
  reset();
  await command('', [create(enrolled[9], a.assessorId, 3)]);
  await bp.locator('tr[data-session-id="' + sid + '"]').filter({ hasText: '6 van 28' }).waitFor();
  assert.equal(await bp.inputValue('#session-search'), session.assessment.code);
  report('S02 filtered');
  const before = B.stats.ready;
  await bp.selectOption('#user', { index: 1 });
  await wait(() => B.stats.ready > before);
  await sleep(500);
  assert.equal(await bp.locator('tr[data-session-id="' + sid + '"]').count(), 0);
  reset();
  await command('', [create(enrolled[10], a.assessorId, 3)]);
  await sleep(1100);
  assert.equal(B.stats.changes.length, 0);
  assert.equal(B.stats.reads.length, 0);
  report('switch to Business');
  await bp.selectOption('#user', { index: 0 });
  await wait(() => B.stats.ready > before + 1);
  await sleep(500);
  reset();
  for (const [name, count] of [['StudentPublisher', 900], ['AssessorPublisher', 100]]) {
    const marker = 'Completed ' + (count === 900 ? 'student' : 'assessor') + '-events message';
    const priorCount = api.child.log.split(marker).length;
    const publisher = launch('mocks/' + name, [], true);
    assert.equal((await once(publisher, 'exit'))[0], 0);
    await wait(() => api.child.log.split(marker).length >= priorCount + count, 300000);
  }
  await sleep(3000);
  assert.ok(B.stats.changes.length > 0 && B.stats.reads.length < 100);
  report('1000 replay', true);
  await largeBatch(session, a);
  console.log('PASS real SignalR, isolated Service Bus and three browser contexts');
}
try { await run(); assert.deepEqual(errors, []); }
catch (error) {
  console.error(error, errors, api?.child.log.slice(-700));
  for (const test of [A, B, C]) if (test) console.error(test.stats, (await test.page.innerText('body')).slice(0, 460));
  process.exitCode = 1;
} finally {
  await browser.close();
  await Promise.all([...processes].map(stop));
  rmSync(work, { recursive: true, force: true });
}
