// Invoked by validate_live_browser.mjs --dashboard. Uses its isolated schema, browser and hosts.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { resolve, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const metric = (page, name) => page.locator('[data-metric="' + name + '"] .metric-value');
const values = page => page.locator('.metric-value').allTextContents();
const home = async page => {
  await page.click('[data-page=dashboard]');
  await page.waitForSelector('.dashboard-metrics');
};

// The real fixture has at most 29 enrolled per session. Replace one roster only,
// leaving the other sessions, reverse links and other domains on StudentPublisher.
async function largeSession(student) {
  const root = '/api/domains/448cea16-2697-7880-da31-9b05a4d8cd78';
  const list = root + '/sessions';
  const get = async path => (await fetch(student.url + path)).json();
  const target = (await get(list)).find(s => s.status === 'scheduled' && s.enrolledParticipationIds.length === 29);
  const path = list + '/' + target.sessionId;
  const template = (await get(path + '/participations')).find(p => p.enrollmentStatus === 'enrolled');
  const rows = Array.from({ length: 300 }, (_, i) => ({ ...template, participationId: crypto.randomUUID(),
    studentId: crypto.randomUUID(), student: { ...template.student, studentNumber: 'S01-' + String(i).padStart(3, '0') } }));
  const ids = rows.map(r => r.participationId);
  const requests = [];
  let offline = false;
  const server = createServer(async (req, res) => {
    requests.push(req.url);
    res.setHeader('Content-Type', 'application/json');
    if (offline) { res.writeHead(503); res.end('{}'); return; }
    let input = '';
    for await (const chunk of req) input += chunk;
    const send = body => res.end(JSON.stringify(body));
    if (req.url === path + '/participations') return send(rows);
    if (req.url === root + '/participations/lookup') {
      const keys = new Set(JSON.parse(input).keys);
      const items = rows.filter(r => keys.has(r.participationId));
      if (items.length === keys.size) return send({ items, notFound: [] });
    }
    const row = rows.find(r => req.url === root + '/participations/' + r.participationId);
    if (row) return send(row);
    const upstream = await fetch(student.url + req.url, { method: req.method,
      headers: { 'Content-Type': 'application/json' }, body: input || undefined });
    res.statusCode = upstream.status;
    const result = await upstream.json();
    if (req.url === path) result.enrolledParticipationIds = ids;
    if (req.url === list) result.find(s => s.sessionId === target.sessionId).enrolledParticipationIds = ids;
    send(result);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return { server, requests, sid: target.sessionId, setOffline(value) { offline = value; } };
}

async function screenshots(page, output) {
  for (const [width, height] of [[1366, 768], [1536, 864], [1920, 1080]]) {
    await page.setViewportSize({ width, height });
    await page.screenshot({ path: join(output, 'dashboard-' + width + '.png') });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth &&
      document.querySelector('.dashboard-upcoming').getBoundingClientRect().bottom <= innerHeight));
  }
  await page.setViewportSize({ width: 1366, height: 768 });
}

async function navigation(page) {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.focus('[data-page=beoordelaars]');
  for (const name of ['sessionCount', 'activeAssignmentCount', 'missingAssignmentCount', 'attentionSessionCount']) {
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'metric-' + name);
    assert.equal(await page.evaluate(() => getComputedStyle(document.activeElement).outlineStyle), 'solid');
  }
  const forthcoming = page.locator('.dashboard-session').first();
  if (await forthcoming.count()) {
    const id = (await forthcoming.getAttribute('href')).split('/')[1];
    await forthcoming.click();
    await page.waitForSelector('.participant-meta[data-session-id="' + id + '"]');
    await page.goBack();
  }
  for (const [name, selection, count] of [['sessionCount', '', 6], ['activeAssignmentCount', 'active', 1],
    ['missingAssignmentCount', 'missing', 5], ['attentionSessionCount', 'attention', 5]]) {
    await page.focus('#metric-' + name);
    await page.keyboard.press('Enter');
    await page.waitForSelector('.session-overview');
    assert.equal(await page.inputValue('#session-selection'), selection);
    assert.equal(await page.locator('tbody tr').count(), count);
    await home(page);
  }
  await page.click('#metric-attentionSessionCount');
  await page.fill('#session-search', 'ASM-001');
  await page.selectOption('#session-readiness', 'notAssigned');
  await page.click('.session-filters [type=submit]');
  await page.waitForFunction(() => document.querySelectorAll('tbody tr').length === 2);
  await page.locator('.session-row-link').first().click();
  await page.waitForSelector('.participant-meta');
  await page.goBack();
  await page.waitForSelector('.session-overview');
  assert.equal(await page.inputValue('#session-selection'), 'attention');
  assert.equal(await page.inputValue('#session-search'), 'ASM-001');
  assert.equal(await page.inputValue('#session-readiness'), 'notAssigned');
  await page.click('[type=reset]');
  await page.waitForFunction(() => document.querySelectorAll('tbody tr').length === 6);
  assert.equal(await page.inputValue('#session-selection'), '');
  await home(page);
  console.log('PASS keyboard, cards, S03, back and reset');
}

export async function validateDashboard({ student, assessor, host, wait, open, output, setApi }) {
  const fixture = await largeSession(student);
  try {
    const consumer = await host('mocks/AssessmentConsumer', []);
    const api = await host('src/AssessorAssignment.Api', [
      '--webroot=' + resolve('src/AssessorAssignment.Api/wwwroot'),
      '--Sources:Student:TimeoutSeconds=10', '--Sources:Assessor:TimeoutSeconds=10',
      '--AssignmentFeedback:TimeoutSeconds=12',
      '--Sources:Student:BaseAddress=http://127.0.0.1:' + fixture.server.address().port + '/',
      '--Sources:Assessor:BaseAddress=' + assessor.url + '/',
      '--Logging:LogLevel:Microsoft.EntityFrameworkCore.Database.Command=Information',
    ]);
    setApi(api);
    const counters = () => ({
      student: fixture.requests.length,
      assessor: assessor.child.log.split("Executing endpoint 'HTTP:").length - 1,
      sql: api.child.log.split('-- Session overview:').length - 1,
    });
    const delta = before => Object.fromEntries(Object.entries(counters()).map(([k, v]) => [k, v - before[k]]));
    const a = await open(false, false, true);
    await sleep(900);
    const page = a.page;
    assert.deepEqual(await values(page), ['6', '0', '385', '6']);
    console.log('Initial', { ms: a.stats.initialMs, gets: a.stats.reads, ...counters() });
    const b = await open();
    const c = await open(true, false, true);
    await b.page.click('.session-row-link[href="#toetsmomenten/' + fixture.sid + '"]');
    await b.page.click('#assign-remaining');
    const boxes = b.page.locator('.bulk-assessors input');
    await boxes.nth(0).check();
    await boxes.nth(1).check();
    await sleep(1200);
    for (const { stats } of [a, b, c]) { stats.changes.length = stats.reads.length = 0; }
    const start = counters();
    const timing = performance.now();
    const response = b.page.waitForResponse(r => r.url().endsWith('/api/assignments'), { timeout: 90000 });
    await b.page.click('dialog [type=submit]');
    const result = await (await response).json();
    assert.equal(result.summary.processedCount, 300);
    const postMs = Math.round(performance.now() - timing);
    await wait(async () => (await values(page)).join() === '6,300,85,5', 60000);
    const updatedMs = Math.round(performance.now() - timing);
    await wait(() => api.child.log.split('Completed assignment-feedback message').length === 301, 120000);
    const confirmedMs = Math.round(performance.now() - timing);
    await sleep(3600);
    assert.equal((await (await fetch(consumer.url + '/api/state')).json()).activeAssignments, 300);
    assert.deepEqual(await values(page), ['6', '300', '85', '5']);
    assert.ok(a.stats.changes.length > 0 && a.stats.reads.length <= a.stats.changes.length);
    assert.ok(a.stats.reads.every(path => path === '/api/dashboard'));
    assert.equal(c.stats.changes.length + c.stats.reads.length, 0);
    console.log('Bulk', { postMs, updatedMs, confirmedMs, ...delta(start), browsers:
      [a, b, c].map(({ stats }) => ({ frames: stats.changes.length, gets: stats.reads.length })) });

    const headers = { 'X-Demo-User-Id': await page.inputValue('#user') };
    async function read(path) {
      const res = await fetch(api.url + '/api/' + path, { headers });
      assert.equal(res.status, 200);
      return res.json();
    }
    const before = counters();
    const snapshot = await read('dashboard');
    await sleep(250);
    console.log('Single dashboard with 300 active', delta(before));
    assert.deepEqual(delta(before), { student: 1, assessor: 1, sql: 2 });
    assert.equal(snapshot.validAssignmentCount, 300);
    const roster = await read('sessions/' + fixture.sid + '/participations');
    assert.equal(roster.items.filter(r => r.transfer.status === 'confirmed').length, 300);
    await navigation(page);

    // Exercise genuine disconnect/reconnect and recovery from unavailable student data.
    const ready = a.stats.ready;
    await page.evaluate(() => window.testSocket.close());
    await wait(() => a.stats.ready > ready);
    await page.waitForSelector('#live-warning[hidden]', { state: 'attached' });
    fixture.setOffline(true);
    await page.evaluate(() => window.dispatchEvent(new Event('pageshow')));
    await page.waitForSelector('.dashboard [role=alert]');
    assert.equal(await page.locator('.metric').count(), 0);
    fixture.setOffline(false);
    await page.click('.dashboard button');
    await page.waitForSelector('.dashboard-metrics');
    assert.deepEqual(await values(page), ['6', '300', '85', '5']);

    async function post(path, body) {
      const response = await fetch(api.url + '/api/' + path, { method: 'POST', body: JSON.stringify(body),
        headers: { ...headers, 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() } });
      assert.equal(response.status, 200);
      return response.json();
    }
    const mode = async name => assert.equal((await fetch(consumer.url + '/api/mode/' + name,
      { method: 'POST' })).status, 200);
    const attention = metric(page, 'attentionSessionCount');
    const expectAttention = n => wait(async () => await attention.textContent() === String(n), 35000);
    const small = (await read('sessions')).items.filter(s => s.enrolledParticipantCount === 9);
    async function assign(session, count) {
      const participants = (await read('sessions/' + session.sessionId + '/participations')).items;
      const items = participants.filter(p => p.enrollmentStatus === 'enrolled' && !p.activeAssignment)
        .slice(0, count).map(p => ({ participationId: p.participationId, expectedRevision: 0,
          assessorId: '72b0aaa0-c725-e98e-7994-baa900ff8162' }));
      const result = await post('assignments', { items });
      assert.equal(result.summary.processedCount, count);
      return items[0].participationId;
    }
    await assign(small[0], 6);
    await assign(small[1], 8);
    await wait(() => api.child.log.split('Completed assignment-feedback message').length === 315, 60000);
    await mode('Failure');
    const id = await assign(small[1], 1);
    const transfer = 'participations/' + id + '/transfer';
    await wait(async () => (await read(transfer)).status === 'failed');
    await wait(async () => (await values(page)).join() === '6,315,70,5');
    const failure = await read(transfer);
    const retry = () => post(transfer + '/retry', { originalEventId: failure.eventId, expectedRevision: 1 });
    await mode('Silent');
    await retry();
    await expectAttention(4);
    await expectAttention(5);
    assert.equal((await read(transfer)).status, 'unconfirmed');
    await page.click('#metric-attentionSessionCount');
    await page.getByText('Bevestiging uitgebleven').waitFor();
    await home(page);
    await mode('Normal');
    await retry();
    await wait(async () => (await read(transfer)).status === 'confirmed');
    await expectAttention(4);
    await sleep(1500);
    await screenshots(page, output);
    console.log('PASS resolutions, failed, silent, timeout and recovered transfer on a fully assigned session');

    // Controlled HTTP timing and a fixed reference date for the last two checks.
    let release;
    const delayed = new Promise(resolve => { release = resolve; });
    const slow = page.waitForRequest('**/api/dashboard');
    await page.route('**/api/dashboard', async route => {
      await delayed;
      await route.fulfill({ json: snapshot }).catch(() => {});
    }, { times: 1 });
    await page.evaluate(() => window.dispatchEvent(new Event('pageshow')));
    await slow;
    await page.selectOption('#user', { index: 1 });
    await page.waitForSelector('.dashboard-metrics');
    release();
    await sleep(800);
    assert.deepEqual(await values(page), ['6', '0', '114', '6']);
    assert.equal(await page.innerText('.dashboard-domain'), 'Business');
    await page.click('[data-page=toetsmomenten]');
    assert.equal(await page.inputValue('#session-selection'), '');
    const next = (await page.locator('.session-row-link').first().getAttribute('href')).split('/')[1];
    const business = await (await fetch(api.url + '/api/dashboard', {
      headers: { 'X-Demo-User-Id': await page.inputValue('#user') },
    })).json();
    let calls = 0;
    await page.route('**/api/dashboard', route => {
      const session = { ...roster.session, sessionId: next, domain: business.domain, type: 'scheduled',
        startsAt: '2027-01-01T10:00:01Z', deadline: null };
      const first = calls++ === 0;
      return route.fulfill({ json: { ...business, asOf: first ? '2027-01-01T10:00:00Z' : session.startsAt,
        upcomingSessions: first ? [session] : [] } });
    });
    await home(page);
    await page.waitForSelector('.dashboard-session');
    await page.waitForSelector('.dashboard-empty');
    assert.equal(calls, 2);
    await page.unroute('**/api/dashboard');
    await page.route('**/api/dashboard', route => route.fulfill({ json: { ...business,
      sourceInformation: 'incomplete', validAssignmentCount: null, missingAssignmentCount: null } }), { times: 1 });
    await page.evaluate(() => window.dispatchEvent(new Event('pageshow')));
    await page.getByText('Niet beschikbaar', { exact: true }).waitFor();
    assert.equal(await metric(page, 'sessionCount').textContent(), '6');
    await page.route('**/api/dashboard', route => route.fulfill({ status: 500,
      json: { message: 'INTERNAL_DIAGNOSTICS' } }), { times: 1 });
    await page.click('.dashboard button');
    await page.waitForSelector('.dashboard [role=alert]');
    assert.ok(!(await page.innerText('body')).includes('INTERNAL_DIAGNOSTICS'));
    await page.click('.dashboard button');
    await page.waitForSelector('.dashboard-metrics');
    assert.deepEqual(await values(page), ['6', '0', '114', '6']);
    console.log('PASS reconnect, temporary outage, stale response, user switch and expiry');
  } finally { fixture.server.close(); }
}
