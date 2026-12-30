// Run after a Release build with the isolated emulator on 5673. See docs/service-bus-setup.md.
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { resolve, join, basename } from 'node:path';
import { tmpdir } from 'node:os';
import { createServer } from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';
import { chromium } from 'playwright-core';

const bus = 'Endpoint=sb://localhost:5673;SharedAccessKeyName=RootManageSharedAccessKey;SharedAccessKey=SAS_KEY_VALUE;UseDevelopmentEmulator=true;';
const work = mkdtempSync(join(tmpdir(), 'poc73-'));
const demoDate = process.argv.includes('--dashboard-demo-date');
const standard = demoDate || process.argv.includes('--dashboard-standard');
const dashboard = standard || process.argv.includes('--dashboard');
const output = resolve(dashboard ? '.artifacts/dashboard' : '.artifacts/live');
mkdirSync(output, { recursive: true });
const database = (...args) => execFileSync(process.env.PYTHON || 'python',
  ['tools/test_database.py', ...args], { encoding: 'utf8', windowsHide: true }).trim();
const schema = database('create');
const issues = process.argv.includes('--transfer-issues');
const bulkOnly = process.argv.includes('--bulk-only');
const testBus = issues && process.env.POC40_BUS_PORT ? bus.replace(':5673;', ':' + Number(process.env.POC40_BUS_PORT) + ';') : bus;
const processes = new Set();
const errors = [];
const executablePath = process.env.CHROME_PATH || ['C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/google-chrome', '/usr/bin/chromium'].find(existsSync);
const browser = await chromium.launch({ executablePath });
const bin = process.argv.slice(2).find(arg => !arg.startsWith('--'));
const dll = project => resolve(bin ||
  join(process.env.LIVE_ROOT || '.', project, 'bin/Release/net10.0'), basename(project) + '.dll');
function launch(project, args, messaging) {
  const child = spawn('dotnet', [dll(project), ...args], { windowsHide: true, cwd: work,
    env: { ...process.env,
      ConnectionStrings__DefaultConnection: project.endsWith('.Api')
        ? `Server=127.0.0.1;Port=${process.env.ASSIGNMENT_TEST_PORT || 3316};Database=${schema};User ID=assignment_test;Password=${process.env.ASSIGNMENT_TEST_PASSWORD}`
        : '',
      DOTNET_ENVIRONMENT: 'Development', SERVICE_BUS_CONNECTION_STRING: messaging ? testBus : '' } });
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
    '--Logging:LogLevel:Microsoft.AspNetCore.Routing.EndpointMiddleware=Information',
    '--Logging:LogLevel:AssessorAssignment.Infrastructure.Messaging=Information'], messaging);
  const url = () => child.log.match(/Now listening on: (http:\/\/127\.0\.0\.1:\d+)/)?.[1];
  await wait(() => url() || child.exitCode !== null);
  assert.ok(url(), child.log.slice(-1000));
  return { child, url: url() };
}
let api, student, assessor;
// This suite normally runs without a consumer. Keep unrelated deadlines out of the
// exact frame/GET counts, and exercise an actual deadline separately below.
async function central(messaging, feedbackSeconds = 600, colleagues = process.env.LIVE_PRESENCE) {
  if (api) await stop(api.child);
  api = await host('src/AssessorAssignment.Api', [
    ...(typeof colleagues === 'boolean' ? ['--Demo:TechnologyColleagues=' + colleagues]
      : colleagues || issues ? ['--Demo:TechnologyColleagues=true'] : []),
    '--AssignmentFeedback:TimeoutSeconds=' + feedbackSeconds,
    ...(process.env.LIVE_ASSESSORS || process.env.LIVE_PRESENCE || issues || process.argv.includes('--identity')
      ? ['--Logging:LogLevel:Microsoft.EntityFrameworkCore.Database.Command=Information'] : []),
    '--webroot=' + resolve('src/AssessorAssignment.Api/wwwroot'),
    '--Sources:Student:TimeoutSeconds=10', '--Sources:Assessor:TimeoutSeconds=10',
    '--Sources:Student:BaseAddress=' + student.url + '/', '--Sources:Assessor:BaseAddress=' + assessor.url + '/',
  ], messaging, api?.url);
}
async function mutate(source, path, value) {
  const response = await fetch(source.url + '/simulation/' + path, { method: 'POST',
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(typeof value === 'boolean' ? { enabled: value } : value) });
  assert.equal(response.status, 200);
  const event = await response.json();
  await wait(() => api.child.log.includes('message ' + event.eventId));
  return event;
}
let A, B, C;
async function open(business = false, failFirst = false, home = false) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  const stats = { changes: [], presence: [], reads: [], ready: 0, sockets: 0 };
  page.on('pageerror', e => errors.push(e.message));
  page.on('request', request => {
    const path = new URL(request.url()).pathname;
    if (request.method() === 'GET' && path.startsWith('/api/')) stats.reads.push(path);
  });
  page.on('websocket', socket => {
    stats.sockets++;
    socket.on('framereceived', ({ payload }) => {
      for (const chunk of String(payload).split('\x1e').filter(Boolean)) {
        const frame = JSON.parse(chunk);
        if (frame.target === 'Ready') stats.ready++;
        if (frame.target === 'PresenceChanged') stats.presence.push(frame.arguments[0]);
        if (frame.target === 'Changed') stats.changes.push(frame.arguments[0]);
      }
    });
  });
  if (failFirst) await page.route('**/live/assignments/negotiate*', route => route.abort(), { times: 1 });
  await page.addInitScript(() => {
    const Native = window.WebSocket;
    window.WebSocket = class extends Native {
      constructor(...args) { super(...args); window.testSocket = this; }
    };
  });
  const started = performance.now();
  await page.goto(api.url + (home ? '/' : '/#toetsmomenten'));
  const loaded = home ? '.dashboard-metrics' : '.session-row-link';
  await page.locator(loaded).first().waitFor();
  stats.initialMs = Math.round(performance.now() - started);
  if (failFirst) await page.locator('#live-warning').filter({ hasText: 'Liveverbinding' }).waitFor();
  await wait(() => stats.ready > 0);
  if (business) {
    await page.selectOption('#user', { index: 1 });
    await wait(() => stats.ready === 2);
    await page.locator(loaded).first().waitFor();
  }
  return { context, page, stats };
}
const row = id => 'tr[data-participation-id="' + id + '"]';
const progress = (page, count, total = 29) => page.locator('.participant-meta .assignment-progress')
  .filter({ hasText: new RegExp('(?:^|[^0-9])' + count + ' van ' + total + ' toegewezen') }).waitFor();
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
async function largeBatch(session, candidate, measureTransfers) {
  const root = '/api/domains/' + session.domain.domainId;
  const path = root + '/sessions/' + session.sessionId;
  const source = await (await fetch(student.url + path)).json();
  const template = (await (await fetch(student.url + path + '/participations')).json()).find(p => p.enrollmentStatus === 'enrolled');
  // Repeat the same fixture on both sides of a refactoring, each time in a fresh schema.
  let sequence = 0;
  const nextId = () => bulkOnly ? 'f1520000-0000-4000-8000-' + String(++sequence).padStart(12, '0') : crypto.randomUUID();
  const rows = Array.from({ length: 300 }, (_, i) => ({ ...template, participationId: nextId(),
    studentId: nextId(), student: { ...template.student, studentNumber: 'LIVE-' + String(i).padStart(3, '0') } }));
  source.enrolledParticipationIds = rows.map(r => r.participationId);
  const studentReads = [];
  const original = student.url;
  const controlled = createServer(async (req, res) => {
    studentReads.push(req.url);
    res.setHeader('Content-Type', 'application/json');
    let body;
    if (issues && req.url === root + '/sessions') {
      const list = await (await fetch(original + req.url)).json();
      list.find(s => s.sessionId === session.sessionId).enrolledParticipationIds = source.enrolledParticipationIds;
      res.end(JSON.stringify(list));
      return;
    }
    if (process.env.LIVE_ASSESSORS && req.url === root + '/enrollments/lookup') {
      let input = '';
      for await (const chunk of req) input += chunk;
      const keys = new Set(JSON.parse(input).keys);
      const items = rows.filter(r => keys.delete(r.participationId))
        .map(({ domainId, participationId, enrollmentStatus }) => ({ domainId, participationId, enrollmentStatus }));
      res.end(JSON.stringify({ items, notFound: [...keys] }));
      return;
    }
    if (measureTransfers && !req.url.startsWith(path) && !req.url.startsWith(root + '/participations/')) {
      const result = await fetch(original + req.url, { method: req.method,
        headers: { 'Content-Type': 'application/json' },
        ...(req.method === 'POST' && { body: req, duplex: 'half' }) });
      res.statusCode = result.status;
      res.end(await result.text());
      return;
    }
    if (req.url === root + '/sessions') body = [source];
    else if (req.url === path) body = source;
    else if (req.url === path + '/participations') body = rows;
    else if (req.url === root + '/participations/lookup') {
      let input = '';
      for await (const chunk of req) input += chunk;
      const keys = new Set(JSON.parse(input).keys);
      body = { items: rows.filter(row => keys.has(row.participationId)), notFound: [] };
    } else if (req.url.startsWith(root + '/participations/')) {
      body = rows.find(r => req.url === root + '/participations/' + r.participationId);
    } else body = [];
    res.end(JSON.stringify(body));
  });
  controlled.listen(0, '127.0.0.1');
  await once(controlled, 'listening');
  try {
    student.url = 'http://127.0.0.1:' + controlled.address().port;
    if (measureTransfers) return await measureTransfers(rows, studentReads);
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

    // Keep 300 real relationships and add a third enrolment after the two-row proposal opens.
    const addRow = i => {
      const current = { ...template, participationId: nextId(), studentId: nextId(),
        student: { ...template.student, studentNumber: 'NEW-' + i } };
      rows.push(current);
      source.enrolledParticipationIds.push(current.participationId);
    };
    const roster = 'sessions/' + session.sessionId + '/participations';
    const preserved = async () => (await call(roster)).items.slice(0, 300)
      .map(row => [row.participationId, row.activeAssignment.assignmentId, row.revision]);
    const before = await preserved();
    addRow(1);
    addRow(2);
    const page = B.page;
    await page.evaluate(() => window.dispatchEvent(new Event('pageshow')));
    await progress(page, 300, 302);
    await page.click('#assign-remaining');
    await page.locator('.bulk-assessors input').first().check();
    addRow(3);
    const refreshed = page.waitForResponse('**/candidates?purpose=assign');
    await page.evaluate(() => window.dispatchEvent(new Event('pageshow')));
    await refreshed;
    await progress(page, 300, 303);
    await page.waitForSelector('dialog [type=submit]:enabled');
    assert.equal(await page.isVisible('.review-change'), false);
    const submitted = page.waitForRequest('**/api/assignments');
    await page.click('dialog [type=submit]');
    assert.deepEqual((await submitted).postDataJSON().items.map(r => r.participationId),
      rows.slice(300, 302).map(r => r.participationId));
    await page.click('.processing-results .back-button');
    await progress(page, 302, 303);
    assert.deepEqual(await preserved(), before);
    console.log('PASS frozen group, 302/303 after late enrolment, 300 active IDs and revisions preserved');
    rows.length = 300;

    // Fresh controlled roster for the partial result. The ordinary 300-row case above remains independent.
    for (const item of rows) item.participationId = nextId();
    source.enrolledParticipationIds = rows.map(r => r.participationId);
    await recoverLockedRow(rows, studentReads, session.sessionId);
  } finally { student.url = original; controlled.close(); }
}

async function recoverLockedRow(rows, studentReads, sessionId) {
  const { page, stats } = B;
  const blocked = rows[149].participationId;
  await page.reload();
  await progress(page, 0, 300);
  await sleep(600);
  const path = '**/api/assignments';
  const measure = () => {
    stats.reads.length = 0;
    studentReads.length = 0;
    const offset = assessor.child.log.length;
    return label => {
      const assessorReads = assessor.child.log.slice(offset).split('\n').filter(line => line.includes("Executing endpoint 'HTTP:"));
      console.log(label, { browserGets: stats.reads.length, student: studentReads.length, assessor: assessorReads.length });
      assert.equal(studentReads.length, 1);
      assert.equal(assessorReads.length, 1);
    };
  };
  const posts = [];
  page.on('request', request => {
    if (request.method() === 'POST' && new URL(request.url()).pathname === '/api/assignments') posts.push(request);
  });
  const candidates = measure();
  const groupPath = '/api/sessions/' + sessionId + '/candidates';
  const groupResponse = page.waitForResponse('**' + groupPath + '?purpose=assign');
  await page.click('#assign-remaining');
  assert.equal((await (await groupResponse).json()).totalCount, 300);
  const choices = page.locator('.bulk-assessors input');
  await choices.nth(0).check();
  await choices.nth(1).check();
  const selected = await choices.evaluateAll(inputs => inputs.filter(i => i.checked).map(i => i.value));
  assert.deepEqual(await page.locator('.bulk-assessors .is-selected .bulk-quantity-value').allTextContents(), ['150', '150']);
  assert.deepEqual(stats.reads, [groupPath]);
  assert.equal(posts.length, 0);
  candidates('300 candidates');
  await page.screenshot({ path: join(output, 'poc22-live-300.png') });
  database('lock', schema, blocked);
  let items;
  try {
    const writes = measure();
    const response = page.waitForResponse(path, { timeout: 60000 });
    await page.click('dialog [type=submit]');
    const result = await (await response).json();
    writes('300 assignments');
    assert.equal(posts.length, 1);
    items = posts[0].postDataJSON().items;
    assert.deepEqual(items.map(i => i.participationId), rows.map(r => r.participationId));
    assert.ok(items.every(i => i.expectedRevision === 0));
    for (const id of selected) assert.equal(items.filter(i => i.assessorId === id).length, 150);
    assert.deepEqual(result.summary, { totalSubmitted: 300, processedCount: 299, failedCount: 1,
      skippedCount: 0, unchangedCount: 0 });
    assert.equal(result.results[149].errorCode, 'temporaryWriteConflict');
    assert.deepEqual(result.results.map(r => [r.participationId, r.status]), items.map((item, index) =>
      [item.participationId, index === 149 ? 'failed' : 'processed']));
    await page.waitForSelector('.processing-results [data-failed]');
    assert.equal(await page.locator('.processing-results tbody input').count(), 1);
    await page.screenshot({ path: join(output, 'poc22-live-299.png') });
    assert.match(await page.innerText(row(blocked)), /LIVE-149.*gelijktijdige verwerking/s);
  } finally { database('recover', schema); }

  const snapshot = roster => roster.filter(r => r.participationId !== blocked)
    .map(r => [r.participationId, r.activeAssignment.assignmentId, r.revision]);
  const partial = (await call('sessions/' + sessionId + '/participations')).items;
  assert.equal(partial.length, 300);
  assert.equal(partial.find(r => r.participationId === blocked).activeAssignment, null);
  const successes = snapshot(partial);
  assert.equal(successes.length, 299);
  stats.reads.length = 0;
  await page.check(row(blocked) + ' input');
  await page.click('.result-actions button:first-child');
  await page.waitForSelector('#assignment-assessor:enabled');
  assert.ok(stats.reads.includes('/api/sessions/' + sessionId + '/participations'));
  assert.ok(stats.reads.includes('/api/participations/' + blocked + '/candidates'));
  await page.selectOption('#assignment-assessor', items[149].assessorId);
  assert.equal(posts.length, 1, 'recovery must wait for confirmation');
  await page.click('dialog [type=submit]');
  await page.waitForSelector('.processing-results.result-success');
  assert.equal(posts.length, 2);
  assert.notEqual(posts[1].headers()['idempotency-key'], posts[0].headers()['idempotency-key']);
  assert.deepEqual(posts[1].postDataJSON().items, [items[149]]);
  await page.click('.processing-results .back-button');
  await progress(page, 300, 300);
  execFileSync(process.env.PYTHON || 'python', ['tools/test_database.py', 'verify-bulk', schema],
    { input: JSON.stringify(rows.map(r => r.participationId)), windowsHide: true });
  const actual = (await call('sessions/' + sessionId + '/participations')).items;
  assert.deepEqual(snapshot(actual), successes);
  assert.deepEqual(actual.map(r => r.activeAssignment.assessor.assessorId), items.map(r => r.assessorId));
  console.log('PASS 299 identical participation IDs, assignment IDs and revisions across recovery');
  if (bulkOnly) console.log('Ordered bulk assignments', JSON.stringify(items));
  console.log('PASS 300 matching active assignments, audits, revisions and outbox rows');
  console.log('PASS S08 299/300, fresh roster and candidates, confirmed retry of row 150 only');
}

// B is on an early Technology session. D sees another assessment's later session,
// E stays on S02 and C opens a Business roster. A stays on the historical result.
async function scopedChanges(session, items, candidate) {
  const d = await open(), e = await open();
  const observers = [B, d, e, C];
  const counts = () => observers.map(({ stats }) => stats.reads.length);
  const clear = () => {
    for (const { stats } of observers) stats.changes.length = stats.reads.length = 0;
  };
  const expected = async (label, reads) => {
    await sleep(350);
    assert.deepEqual(counts(), reads, label);
    console.log(label, 'GETs [B,D,E,C]', counts());
  };
  const later = (await call('sessions')).items.find(s =>
    s.assessment.assessmentId !== session.assessment.assessmentId && s.enrolledParticipantCount === 9);
  await d.page.click('.session-row-link[href="#toetsmomenten/' + later.sessionId + '"]');
  await progress(d.page, 0, 9);
  await C.page.locator('tbody tr').filter({ hasText: '0 van 29 toegewezen' }).first().locator('a').click();
  await progress(C.page, 0);
  await sleep(700);
  const id = number => items.find(x => x.student.studentNumber === number).studentId;
  const rename = (studentId, firstName) => mutate(student, 'students/' + studentId + '/name', { firstName });
  const staffName = 'assessors/' + candidate.assessorId + '/name';
  const qualification = 'assessors/' + candidate.assessorId + '/qualifications/' + session.assessment.assessmentId;
  try {
    clear();
    await rename(id('STU-0005'), 'Lokaal');
    await B.page.getByText('Lokaal 005', { exact: true }).waitFor();
    await expected('one domain, multiple sessions', [1, 0, 0, 0]);
    const [frame] = B.stats.changes;
    assert.equal(frame.kind, 'roster');
    assert.equal(frame.sessionIds.length, 3);
    assert.ok(!frame.sessionIds.includes(later.sessionId));
    assert.equal(C.stats.changes.length, 0);

    clear();
    await rename(id('STU-0052'), 'Gedeeld');
    for (const { page } of [B, C]) await page.getByText('Gedeeld 052', { exact: true }).waitFor();
    await expected('two domains', [1, 0, 0, 1]);
    const technology = B.stats.changes[0].sessionIds;
    const business = C.stats.changes[0].sessionIds;
    assert.equal(technology.length, 3);
    assert.equal(business.length, 6);
    assert.ok(technology.every(key => !business.includes(key)));

    clear();
    // STU-0050 exists in the source but has no participation in the fixture.
    await rename('91a399b1-5a4d-c148-12c4-4201e9c1067e', 'GeenDeelname');
    await sleep(1100);
    await expected('no sessions', [0, 0, 0, 0]);
    assert.ok(observers.every(x => !x.stats.changes.length));

    await openAssign(B.page, items.find(x => x.enrollmentStatus === 'enrolled').participationId);
    await B.page.selectOption('#assignment-assessor', candidate.assessorId);
    clear();
    await mutate(assessor, staffName, { firstName: 'Kandidaat' });
    await B.page.waitForFunction(() => document.querySelector('#assignment-assessor').selectedOptions[0]?.text.startsWith('Kandidaat'));
    await expected('candidate without assignment', [2, 1, 0, 0]);
    clear();
    await mutate(assessor, qualification, false);
    await B.page.locator('.assignment-dialog-status').filter({ hasText: 'niet meer bevoegd' }).waitFor();
    await expected('qualification revoked', [2, 0, 0, 0]);
    assert.ok(!B.stats.changes[0].sessionIds.includes(later.sessionId));
    clear();
    await mutate(assessor, qualification, true);
    await B.page.waitForFunction(id => [...document.querySelector('#assignment-assessor').options].some(o => o.value === id), candidate.assessorId);
    await expected('qualification restored', [2, 0, 0, 0]);
    await cancel(B.page);
    await B.page.click('.clear-selection');

    clear();
    await stop(student.child);
    await mutate(assessor, staffName, { firstName: 'Assessor' });
    await B.page.locator('#live-warning').filter({ hasText: 'Brongegevens' }).waitFor();
    assert.deepEqual(B.stats.changes, [{ kind: 'roster', sessionIds: [] }]);
    student = await host('mocks/StudentPublisher', ['serve'], true, student.url);
    await B.page.waitForSelector('#live-warning', { state: 'hidden' });
    await d.page.waitForSelector('#live-warning', { state: 'hidden' });
    await B.page.getByText('Student 005', { exact: true }).waitFor();
    assert.ok(B.stats.reads.length >= 2 && d.stats.reads.length >= 2);
    assert.equal(e.stats.reads.length + C.stats.reads.length, 0);
    console.log('source stopped, fallback and restart', counts());
  } finally {
    await d.context.close();
    await e.context.close();
    await C.page.click('.participants .back-button');
    await C.page.waitForSelector('.session-overview');
    reset();
  }
}

async function run() {
  student = await host('mocks/StudentPublisher', ['serve']);
  assessor = await host('mocks/AssessorPublisher', ['serve']);
  if (issues) {
    const { validateTransferIssues } = await import('./live_transfer_issues.mjs');
    await central(true);
    A = await open();
    B = await open();
    C = await open(true);
    const consumer = await host('mocks/AssessmentConsumer', []);
    return validateTransferIssues({ A, B, C, host, stop, consumer, call, command, create, row, wait, reset, largeBatch,
      central, current: () => api, student, assessor, schema, database, mutate, output });
  }
  if (process.argv.includes('--identity')) {
    const { validateIdentity } = await import('./live_identity.mjs');
    const restart = colleagues => central(true, 600, colleagues);
    await restart(true);
    return validateIdentity({ browser, current: () => api, student, assessor, restart, wait, output });
  }
  if (process.argv.includes('--exchange')) {
    const { exchange } = await import('./live_exchange.mjs');
    await central(true, 4);
    const consumer = await host('mocks/AssessmentConsumer', []);
    A = await open();
    B = await open();
    return exchange({ A, B, api, consumer, student, assessor, call, mutate, wait, row, openAssign, output,
      snapshot: () => JSON.parse(database('snapshot', schema), (_, value, context) =>
        typeof value === 'number' && !Number.isSafeInteger(value) ? context.source : value) });
  }
  if (process.env.LIVE_PRESENCE) {
    const { validatePresence } = await import('./live_presence.mjs');
    await central(true);
    A = await open();
    return validatePresence({ A, open, current: () => api, restart: () => central(true), wait,
      call, row, openAssign, cancel, largeBatch, assessor, output });
  }
  if (dashboard) {
    const { validateDashboard } = await import('./validate_dashboard_browser.mjs');
    return validateDashboard({ student, assessor, host, wait, open, output, standard, demoDate, stop, mutate,
      setApi: service => { api = service; } });
  }
  if (process.env.LIVE_ASSESSORS) {
    const { validateAssessors } = await import('./live_assessors.mjs');
    await central(true);
    A = await open();
    B = await open();
    C = await open(true);
    const session = (await call('sessions')).items.find(s => s.enrolledParticipantCount === 29 && s.status === 'scheduled');
    return largeBatch(session, null, async (rows, reads) => {
      const previous = [A, B, C].map(test => test.stats.ready);
      await central(true);
      await wait(() => [A, B, C].every((test, i) => test.stats.ready > previous[i]), 30000);
      await sleep(900);
      await validateAssessors({ A, B, C, api, session, rows, reads, assessor, mutate, wait, reset, schema, output });
    });
  }
  if (process.env.LIVE_TRANSFERS) {
    const { transfers } = await import('./live_transfers.mjs');
    await central(true);
    A = await open();
    B = await open();
    C = await open(true);
    await transfers({ A, B, C, host, call, command, create, end, row, openAssign, wait, reset, largeBatch,
      central, assessor, schema, output });
    return;
  }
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
  if (bulkOnly) return largeBatch(session, a);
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
  const resultText = await ap.innerText('.result-heading');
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
  assert.equal(await ap.innerText('.result-heading'), resultText);
  await ap.getByText('Inmiddels gewijzigd', { exact: true }).waitFor();
  report('terminate + S06');
  await bp.click('.participation-details .back-button');
  await progress(bp, 0);
  await bp.click('.clear-selection');
  const ready = B.stats.ready;
  reset();
  await central(true, 8);
  await wait(() => B.stats.ready > ready);
  await bp.waitForSelector('#live-warning', { state: 'hidden' });
  assert.ok(B.stats.reads.includes('/api/' + roster));
  report('API restart');

  // The terminated revision still requires confirmation. Let its publisher hint settle.
  const transferPath = 'participations/' + p + '/transfer';
  await wait(async () => (await call(transferPath)).status === 'awaitingFeedback');
  await sleep(1000);
  reset();
  await wait(() => B.stats.changes.length > 0 && B.stats.reads.length > 0);
  assert.equal((await call(transferPath)).status, 'unconfirmed');
  assert.deepEqual(B.stats.changes, [{ kind: 'source', sessionIds: [sid] }]);
  assert.deepEqual(B.stats.reads, ['/api/' + roster]);
  report('feedback deadline on terminated participation');
  const beforeRestart = B.stats.ready;
  await central(true);
  await wait(() => B.stats.ready > beforeRestart);
  await sleep(800);
  reset();
  await scopedChanges(session, items, a);

  const enrollment = id => 'participations/' + id + '/enrollment';
  const qualification = 'assessors/' + a.assessorId + '/qualifications/' + session.assessment.assessmentId;
  // SignalR and the actual source mutations drive the open group dialog.
  await bp.click('#assign-remaining');
  const choose = id => bp.locator('.bulk-assessors input[value="' + id + '"]');
  await choose(a.assessorId).check();
  await choose(b.assessorId).check();
  await bp.locator('.bulk-assessors .is-selected .bulk-increase').first().click();
  const totals = () => bp.locator('.bulk-assessors .is-selected .bulk-quantity-value').allTextContents();
  const pinned = await totals();
  await bp.click('.bulk-details summary');
  const individual = bp.locator('.bulk-participants select').first();
  const manual = (await individual.inputValue()) === a.assessorId ? b.assessorId : a.assessorId;
  await individual.selectOption(manual);
  assert.equal(await individual.inputValue(), manual);
  const refreshGroup = async (server, path, enabled) => {
    const read = bp.waitForResponse('**/candidates?purpose=assign');
    await mutate(server, path, enabled);
    await read;
    await bp.waitForFunction(() => !document.querySelector('.bulk-controls').disabled);
  };
  await refreshGroup(student, enrollment(extra), true);
  await progress(bp, 0, 30);
  await bp.waitForSelector('.bulk-dialog [type=submit]:enabled');
  assert.equal(await bp.isVisible('.review-change'), false);
  assert.deepEqual(await totals(), pinned);
  assert.equal(await individual.inputValue(), manual);
  await bp.click('.bulk-details summary');
  assert.equal(await bp.innerText('.bulk-roster .disclosure-label'), '29 deelnemers');
  await refreshGroup(student, enrollment(q), false);
  await bp.locator('.bulk-roster .disclosure-label').filter({ hasText: '28 deelnemers' }).waitFor();
  assert.ok(await bp.isDisabled('dialog [type=submit]'));
  await bp.check('.review-change');
  await bp.waitForSelector('dialog [type=submit]:enabled');
  await refreshGroup(assessor, qualification, false);
  await choose(a.assessorId).waitFor({ state: 'detached' });
  assert.equal(await bp.isChecked('.review-change'), false);
  assert.ok(await bp.isDisabled('dialog [type=submit]'));
  assert.ok(await choose(b.assessorId).isChecked());
  await bp.screenshot({ path: join(output, 'poc22-live-review.png') });
  await refreshGroup(assessor, qualification, true);
  await choose(a.assessorId).waitFor();
  await bp.click('dialog .assignment-dialog-actions button[type=button]');
  await mutate(student, enrollment(q), true);
  await progress(bp, 0, 30);
  await mutate(student, enrollment(extra), false);
  await progress(bp, 0);
  assert.ok(await bp.isVisible('#assign-remaining'));
  console.log('PASS S04 live enrolment, withdrawal, manual quantities, qualification loss and review');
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
  const staffName = 'assessors/' + a.assessorId + '/name';
  await mutate(assessor, staffName, { firstName: 'Actief' });
  await bp.locator(row(r)).filter({ hasText: 'Actief 001' }).waitFor();
  assert.ok(B.stats.changes[0].sessionIds.includes(sid));
  report('active assessor renamed');
  await mutate(assessor, staffName, { firstName: 'Assessor' });
  await bp.locator(row(r)).filter({ hasText: a.displayName }).waitFor();
  reset();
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
  // Let any separate publication hint for the committed termination drain before measuring rollback.
  await wait(async () => (await call('participations/' + s)).participation.transfer.status === 'awaitingFeedback');
  await sleep(900);
  report('automatic termination after withdrawal');

  database('fail', schema);
  assert.equal(await call('assignments', [create(t, a.assessorId)]), 500);
  database('recover', schema);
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

  await bp.click('#assign-remaining');
  await choose(b.assessorId).check();
  await bp.route('**/api/' + roster, route => route.fulfill({ status: 503,
    json: { error: { code: 'sourceUnavailable' } } }), { times: 1 });
  await bp.evaluate(() => window.dispatchEvent(new Event('pageshow')));
  await bp.locator('.assignment-dialog-status').filter({ hasText: 'verversen mislukt' }).waitFor();
  assert.ok(await bp.isDisabled('dialog [type=submit]'));
  await bp.waitForSelector('dialog [type=submit]:enabled');
  assert.ok(await choose(b.assessorId).isChecked());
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
  await bp.waitForSelector('.review-change');
  assert.ok(await bp.isDisabled('dialog [type=submit]'));
  assert.equal(await bp.innerText('.bulk-roster .disclosure-label'), '27 deelnemers');
  assert.ok(await choose(b.assessorId).isChecked());
  await bp.click('dialog .assignment-dialog-actions button[type=button]');
  assert.equal(await bp.innerText('#assign-remaining'), 'Resterende deelnemers toewijzen');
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
  assert.equal(await ap.innerText('.result-heading'), resultText);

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
  const sourceOffsets = [student, assessor].map(server => server.child.log.length);
  const eventOffset = api.child.log.length;
  for (const [name, count] of [['StudentPublisher', 900], ['AssessorPublisher', 100]]) {
    const marker = 'Completed ' + (count === 900 ? 'student' : 'assessor') + '-events message';
    const priorCount = api.child.log.split(marker).length;
    const publisher = launch('mocks/' + name, [], true);
    assert.equal((await once(publisher, 'exit'))[0], 0);
    await wait(() => api.child.log.split(marker).length >= priorCount + count, 300000);
  }
  await sleep(3000);
  assert.ok(B.stats.changes.length > 0 && B.stats.reads.length < 100);
  const events = api.child.log.slice(eventOffset).match(/Completed (student|assessor)-events message/g)?.length;
  assert.equal(events, 1000);
  const requests = [student, assessor].map((server, index) =>
    server.child.log.slice(sourceOffsets[index]).split('\n').filter(line => line.includes("Executing endpoint 'HTTP:")));
  assert.ok(requests.every(lines => lines.length > 0));
  assert.deepEqual(A.stats.changes, B.stats.changes);
  console.log('Replay totals', JSON.stringify({
    events, sourceRequests: requests.map(lines => lines.length),
    impactRequests: requests.map(lines => lines.filter(line => line.includes('/session-links/') || line.includes('/assessment-links/')).length),
    domainSends: B.stats.changes.length + C.stats.changes.length,
    receivedFrames: A.stats.changes.length + B.stats.changes.length + C.stats.changes.length,
    browserGets: A.stats.reads.length + B.stats.reads.length + C.stats.reads.length,
  }));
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
  database('drop', schema);
  rmSync(work, { recursive: true, force: true });
}
