// Invoked by validate_live_browser.mjs --dashboard. Uses its isolated schema, browser and hosts.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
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
async function studentProxy(student, standard) {
  const root = '/api/domains/448cea16-2697-7880-da31-9b05a4d8cd78';
  const list = root + '/sessions';
  const get = async path => (await fetch(student.url + path)).json();
  const source = await get(list);
  const enrolled = source.filter(s => s.status === 'scheduled').reduce((n, s) => n + s.enrolledParticipationIds.length, 0);
  assert.equal(enrolled, 85);
  const target = source.find(s => s.status === 'scheduled' && s.enrolledParticipationIds.length === 29);
  const path = list + '/' + target.sessionId;
  const template = standard ? null : (await get(path + '/participations')).find(p => p.enrollmentStatus === 'enrolled');
  const rows = standard ? [] : Array.from({ length: 300 }, (_, i) => ({ ...template, participationId: crypto.randomUUID(),
    studentId: crypto.randomUUID(), student: { ...template.student, studentNumber: 'S01-' + String(i).padStart(3, '0') } }));
  if (!standard) assert.equal(enrolled - target.enrolledParticipationIds.length + rows.length, 356);
  const ids = rows.map(r => r.participationId);
  const requests = [];
  let offline = false;
  const overrides = {};
  const server = createServer(async (req, res) => {
    requests.push(req.url);
    res.setHeader('Content-Type', 'application/json');
    if (offline) { res.writeHead(503); res.end('{}'); return; }
    let input = '';
    for await (const chunk of req) input += chunk;
    const send = body => res.end(JSON.stringify(body));
    if (!standard && req.url === path + '/participations') return send(rows);
    if (!standard && req.url === root + '/participations/lookup') {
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
    const session = req.url === path ? result : req.url === list ? result.find(s => s.sessionId === target.sessionId) : null;
    if (session) Object.assign(session, standard ? overrides : { enrolledParticipationIds: ids });
    send(result);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return { server, requests, overrides, sid: target.sessionId, setOffline(value) { offline = value; } };
}

async function screenshots(page, output, name = 'dashboard') {
  for (const [width, height] of [[1366, 768], [1536, 864], [1920, 1080]]) {
    await page.setViewportSize({ width, height });
    await page.screenshot({ path: join(output, name + '-' + width + '.png') });
    assert.ok(await page.evaluate(() => {
      const panel = document.querySelector('.dashboard-upcoming');
      const table = document.querySelector('.session-scroll');
      return document.documentElement.scrollWidth <= innerWidth &&
        (panel ? panel.getBoundingClientRect().bottom <= innerHeight : !table || table.scrollWidth <= table.clientWidth);
    }));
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
    ['missingAssignmentCount', 'missing', 4], ['attentionSessionCount', 'attention', 4]]) {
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
  await page.waitForFunction(() => document.querySelectorAll('tbody tr').length === 1);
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

// The standard run starts with an empty schema, unchanged rosters and no status overrides.
async function validateStandard({ page, read, post, student, assessor, consumer, fixture, mutate, output, wait, open }) {
  const expect = (active, missing, attention = 5) =>
    wait(async () => (await values(page)).join() === [6, active, missing, attention].join());
  const selection = async key => (await read('sessions?selection=' + key)).items;
  const historical = async () => {
    const rows = await selection('attention');
    assert.equal(rows.length, 5);
    assert.equal(new Set(rows.map(s => s.sessionId)).size, 5);
    for (const s of rows) {
      assert.equal(s.status, 'scheduled');
      assert.deepEqual(s.attentionReasons, ['missing']);
    }
    const past = (await read('sessions')).items.find(s => s.status === 'completed');
    assert.equal(past.attentionReasons, undefined);
    assert.deepEqual([past.validAssignmentCount, past.missingAssignmentCount, past.readiness], [0, 29, 'notAssigned']);
    return past;
  };
  await expect(0, 85);
  await screenshots(page, output, 'standard');
  const past = await historical();
  const work = await selection('missing');
  assert.equal(work.length, 5);
  assert.ok(work.every(s => s.status === 'scheduled'));
  assert.ok(work.some(s => s.type === 'submission'));
  assert.equal(work.reduce((n, s) => n + s.missingAssignmentCount, 0), 85);
  const target = work.find(s => s.sessionId === fixture.sid);
  const row = s => 'tr[data-session-id="' + s.sessionId + '"]';
  const drill = async (card, filter, count) => {
    await page.focus('#metric-' + card);
    await page.keyboard.press('Enter');
    await page.waitForSelector('.session-overview');
    assert.equal(await page.inputValue('#session-selection'), filter);
    assert.equal(await page.locator('tbody tr').count(), count);
  };
  await drill('missingAssignmentCount', 'missing', 5);
  assert.equal(await page.locator(row(past)).count(), 0);
  await screenshots(page, output, 'missing');
  await home(page);
  await drill('attentionSessionCount', 'attention', 5);
  assert.equal(await page.locator(row(past)).count(), 0);
  await screenshots(page, output, 'attention');
  await home(page);
  await drill('sessionCount', '', 6);
  assert.match(await page.textContent(row(past)), /Afgerond.*0 van 29 toegewezen/s);
  await screenshots(page, output, 'all');
  await home(page);
  console.log('PASS Technology 6/0/85/5, five scheduled sessions and one historical 0/29');

  const roster = (await read('sessions/' + target.sessionId + '/participations')).items;
  const [first, second, third] = roster.filter(p => p.enrollmentStatus === 'enrolled');
  const { participationId } = first;
  const [a, b] = (await read('participations/' + participationId + '/candidates')).items;
  const command = async (path, item) => {
    const result = await post('assignments' + path, { items: [item] });
    assert.equal(result.summary.processedCount, 1);
    return result.results[0];
  };
  const change = result => ({ participationId: result.participationId, expectedRevision: result.currentRevision,
    expectedActiveAssignmentId: result.assignmentId, reason: 'Controle werkvoorraad' });
  const create = p => command('', { participationId: p.participationId, expectedRevision: 0, assessorId: a.assessorId });
  const created = await create(first);
  await expect(1, 84);
  assert.deepEqual(await historical(), past);
  await command('/terminate', change(created));
  await expect(0, 85);
  assert.deepEqual(await historical(), past);

  const enrollment = 'participations/' + participationId + '/enrollment';
  await page.evaluate(() => Object.defineProperty(document, 'hidden', { value: true, configurable: true }));
  await mutate(student, enrollment, false);
  await page.evaluate(() => { delete document.hidden; document.dispatchEvent(new Event('visibilitychange')); });
  await expect(0, 84);
  await mutate(student, enrollment, true);
  await expect(0, 85);
  assert.equal((await fetch(consumer.url + '/api/mode/Failure', { method: 'POST' })).status, 200);
  const failed = await create(second);
  await expect(1, 84);
  await wait(async () => (await read('participations/' + second.participationId + '/transfer')).status === 'failed');
  await drill('attentionSessionCount', 'attention', 5);
  assert.deepEqual(await page.locator(row(target) + ' .hint').allTextContents(), ['Toewijzingen ontbreken', 'Overdracht mislukt']);
  await screenshots(page, output, 'multiple');
  assert.equal((await fetch(consumer.url + '/api/mode/Normal', { method: 'POST' })).status, 200);
  await command('/replace', { ...change(failed), kind: 'replace', replacementAssessorId: b.assessorId });
  await page.locator(row(target)).getByText('Overdracht mislukt').waitFor({ state: 'detached' });
  await home(page);
  await expect(1, 84);
  await mutate(assessor, 'assessors/' + b.assessorId + '/qualifications/' + target.assessment.assessmentId, false);
  await expect(0, 85);
  console.log('PASS assignment, termination, tab return, withdrawal, re-enrolment, failure, replacement and qualification loss');

  // StudentPublisher lacks a status mutation route. Override only this fact and send the real session event.
  function changeStatus(status) {
    fixture.overrides.status = status;
    const { sessionId, assessment, type, startsAt, deadline } = target;
    const event = { eventId: crypto.randomUUID(), eventType: 'AssessmentSessionUpserted', schemaVersion: 1,
      occurredAt: new Date().toISOString(), source: 'StudentPublisher',
      data: { sessionId, assessmentId: assessment.assessmentId, type, status, startsAt, deadline } };
    execFileSync('dotnet', ['run', '--file', 'tools/BusProbe.cs', '--', 'send', 'student-events'],
      { input: JSON.stringify(event) + '\n', windowsHide: true });
  }
  async function filteredList(selection) {
    const list = (await open()).page;
    await list.selectOption('#session-selection', selection);
    await list.click('.session-filters [type=submit]');
    await wait(async () => await list.locator('tbody tr').count() === 5);
    return list;
  }
  const missingList = await filteredList('missing');
  const attentionList = await filteredList('attention');
  const checkList = async (list, filter, included) => {
    await wait(async () => await list.locator('tbody tr').count() === (included ? 5 : 4));
    assert.equal(await list.inputValue('#session-selection'), filter);
    assert.equal(await list.locator(row(target)).count(), included ? 1 : 0);
  };
  for (const status of ['completed', 'scheduled', 'cancelled', 'scheduled']) {
    changeStatus(status);
    const scheduled = status === 'scheduled';
    await expect(0, scheduled ? 85 : 56, scheduled ? 5 : 4);
    await checkList(missingList, 'missing', scheduled);
    await checkList(attentionList, 'attention', scheduled);
    const reasons = (await selection('attention')).find(s => s.sessionId === target.sessionId)?.attentionReasons;
    assert.deepEqual(reasons, scheduled ? ['missing'] : undefined);
  }

  // A partial session can close with a failed transfer. Recovery must clear its last reason live.
  assert.equal((await fetch(consumer.url + '/api/mode/Failure', { method: 'POST' })).status, 200);
  const rejected = await create(third);
  const transfer = 'participations/' + third.participationId + '/transfer';
  await attentionList.locator(row(target)).getByText('Overdracht mislukt').waitFor();
  changeStatus('completed');
  await expect(1, 56, 5);
  await checkList(missingList, 'missing', false);
  await checkList(attentionList, 'attention', true);
  await wait(async () => await attentionList.locator(row(target) + ' .hint').count() === 1);
  assert.deepEqual(await attentionList.locator(row(target) + ' .hint').allTextContents(), ['Overdracht mislukt']);
  assert.match(await attentionList.textContent(row(target)), /Afgerond.*1 van 29 toegewezen/s);
  await screenshots(attentionList, output, 'completed-failure');
  assert.equal((await fetch(consumer.url + '/api/mode/Normal', { method: 'POST' })).status, 200);
  await post(transfer + '/retry', { originalEventId: rejected.transfer.eventId, expectedRevision: rejected.currentRevision });
  await wait(async () => (await read(transfer)).status === 'confirmed');
  await expect(1, 56, 4);
  await checkList(attentionList, 'attention', false);
  const recovered = (await read('sessions')).items.find(s => s.sessionId === target.sessionId);
  assert.deepEqual([recovered.status, recovered.validAssignmentCount, recovered.missingAssignmentCount], ['completed', 1, 28]);
  console.log('PASS completed transfer failure and recovery, progress retained at 1/29');
  await command('/terminate', change(rejected));
  await expect(0, 56, 4);
  Object.assign(fixture.overrides, { status: 'scheduled', startsAt: null, deadline: null });
  await page.evaluate(() => window.dispatchEvent(new Event('pageshow')));
  await page.waitForSelector('.metric-unknown');
  assert.equal(await page.locator('[data-metric=missingAssignmentCount][href]').count(), 0);
  await screenshots(page, output, 'unknown');
  await drill('attentionSessionCount', 'attention', 5);
  await page.locator(row(target)).getByText('Broninformatie ontbreekt').waitFor();
  await screenshots(page, output, 'unavailable');
  console.log('PASS live session transitions, filtered S02 and incomplete source data');
}

async function validateDemoDate({ start, stop, open, wait, output, counters }) {
  const totals = ['6', '0', '85', '5'];
  const date = '2026-12-14';
  const label = 'Demodatum · 14 december 2026';
  const modes = [
    { date: null, names: null, capture: 'poc43-live' },
    { date, names: ['Database Design', 'Software Architecture', 'Java Programming'], capture: 'poc43-demo' },
    { date: '2027-03-01', names: [], capture: 'poc43-empty' },
  ];
  const difference = (after, before) => Object.fromEntries(Object.keys(after).map(k => [k, after[k] - before[k]]));
  let liveStartup;
  for (const mode of modes) {
    const api = await start(mode.date);
    const before = counters(api);
    const { context, page, stats } = await open(false, false, true);
    try {
      await sleep(600); // Let the Ready refresh settle before measuring the idle dashboard.
      const readDashboard = () => page.evaluate(async () => {
        const headers = { 'X-Demo-User-Id': document.querySelector('#user').value };
        const response = await fetch('/api/dashboard', { headers });
        if (!response.ok) throw new Error('Dashboard status ' + response.status);
        return response.json();
      });
      assert.deepEqual(await values(page), totals);
      const startup = { ...difference(counters(api), before), browser: stats.reads.length, sockets: stats.sockets };
      const snapshot = counters(api);
      const dashboard = await readDashboard();
      const single = difference(counters(api), snapshot);
      if (mode.date === null) liveStartup = startup;
      assert.deepEqual(startup, liveStartup);
      const dashboardReads = startup.browser - 1; // One user discovery, then the dashboard.
      assert.ok(dashboardReads > 0);
      assert.deepEqual(startup, { student: dashboardReads, assessor: 0, sql: dashboardReads * 2,
        browser: startup.browser, sockets: 1 });
      assert.deepEqual(single, { student: 1, assessor: 0, sql: 2 });
      console.log('POC-43 performance', mode.date, { startup, single });
      assert.equal(dashboard.demoReferenceDate, mode.date ?? undefined);
      assert.ok(Math.abs(Date.parse(dashboard.asOf) - Date.now()) < 30000);
      if (mode.names) assert.deepEqual(dashboard.upcomingSessions.map(s => s.assessment.name), mode.names);
      if (mode.date === null) assert.equal(await page.getByText('Demodatum', { exact: false }).count(), 0);
      if (mode.names?.length === 0) await page.locator('.dashboard-empty').waitFor();
      await screenshots(page, output, mode.capture);
      if (mode.date !== date) continue;

      await page.getByText(label, { exact: true }).waitFor();
      await page.locator('.dashboard-session').nth(1).getByText('Inleverdeadline', { exact: true }).waitFor();
      const readCount = () => stats.reads.filter(path => path === '/api/dashboard').length;
      let baseline = readCount();
      await sleep(3500);
      assert.equal(readCount(), baseline, 'Fixed dashboard must remain idle.');
      await page.clock.install();
      const first = dashboard.upcomingSessions[0];
      await page.route('**/api/dashboard', route => route.fulfill({ json: { ...dashboard,
        asOf: new Date(Date.parse(first.startsAt) - 1000).toISOString(),
      } }));
      baseline = readCount();
      await page.reload();
      await wait(() => readCount() >= baseline + dashboardReads);
      await page.getByText(label, { exact: true }).waitFor();
      baseline = readCount();
      await page.clock.fastForward(10000);
      assert.equal(readCount(), baseline, 'Crossing a session time must not refresh a fixed dashboard.');
      await page.unroute('**/api/dashboard');
      await page.evaluate(() => {
        Object.defineProperty(document, 'hidden', { value: true, configurable: true });
        document.dispatchEvent(new Event('visibilitychange'));
        delete document.hidden;
        document.dispatchEvent(new Event('visibilitychange'));
      });
      await wait(() => readCount() === baseline + 1);
      const ready = stats.ready;
      await page.evaluate(() => window.testSocket.close());
      await wait(() => stats.ready > ready);
      await wait(() => readCount() >= baseline + 2);
      assert.deepEqual(await page.locator('.dashboard-assessment strong').allTextContents(), mode.names);

      await page.click('#dashboard-all');
      await page.locator('.session-footer').filter({ hasText: label }).waitFor();
      assert.doesNotMatch(await page.locator('.session-footer').textContent(), /Europe\/Amsterdam|UTC/);
      await screenshots(page, output, 'poc43-s02');
      for (const [index, session] of dashboard.upcomingSessions.entries()) {
        const shortDate = new Intl.DateTimeFormat('nl-NL', { dateStyle: 'medium', timeStyle: 'short',
          timeZone: 'Europe/Amsterdam' }).format(new Date(session.startsAt ?? session.deadline));
        const row = page.locator(`tr[data-session-id="${session.sessionId}"]`);
        await row.getByText(session.assessment.code, { exact: true }).waitFor();
        await row.getByText(session.assessment.name, { exact: true }).waitFor();
        assert.ok((await row.textContent()).includes(shortDate));
        assert.ok((await row.textContent()).includes(`0 van ${session.enrolledParticipantCount} toegewezen`));
        await row.locator('.session-row-link').click();
        const summary = page.locator(`.participant-meta[data-session-id="${session.sessionId}"]`);
        await summary.getByText(label, { exact: true }).waitFor();
        assert.ok((await summary.textContent()).includes(session.assessment.name));
        assert.ok((await summary.textContent()).includes(shortDate));
        assert.ok((await summary.textContent()).includes(`0 van ${session.enrolledParticipantCount} toegewezen`));
        assert.equal(await page.getByRole('cell', { name: 'Herkansing', exact: true }).count(), index === 2 ? 3 : 0);
        if (index < 2) await screenshots(page, output, index === 0 ? 'poc43-s03-toets' : 'poc43-s03-inlevering');
        await page.locator('.participants .back-button').click();
        await page.locator('.session-overview').waitFor();
      }
      await home(page);
      await page.selectOption('#user', { index: 1 });
      await page.getByText('Business', { exact: true }).and(page.locator('.dashboard-domain')).waitFor();
      await page.getByText(label, { exact: true }).waitFor();
      console.log('PASS fixed date, clock jump, tab return, reconnect, S01/S02/S03 and domain switch');
    } finally {
      await context.close();
      await stop(api.child);
    }
  }
}

export async function validateDashboard({ student, assessor, host, wait, open, output, setApi, standard, demoDate, stop, mutate }) {
  const fixture = await studentProxy(student, standard);
  try {
    const settings = [
      '--webroot=' + resolve('src/AssessorAssignment.Api/wwwroot'),
      '--Sources:Student:TimeoutSeconds=10', '--Sources:Assessor:TimeoutSeconds=10',
      '--AssignmentFeedback:TimeoutSeconds=12',
      '--Sources:Student:BaseAddress=http://127.0.0.1:' + fixture.server.address().port + '/',
      '--Sources:Assessor:BaseAddress=' + assessor.url + '/',
      '--Logging:LogLevel:Microsoft.EntityFrameworkCore.Database.Command=Information',
    ];
    const start = async date => {
      const api = await host('src/AssessorAssignment.Api', date ? [...settings, '--Demo:ReferenceDate=' + date] : settings);
      setApi(api);
      return api;
    };
    const counters = api => ({
      student: fixture.requests.length,
      assessor: assessor.child.log.split("Executing endpoint 'HTTP:").length - 1,
      sql: api.child.log.split('-- Session overview:').length - 1,
    });
    if (demoDate) return await validateDemoDate({ start, stop, open, wait, output, counters });
    const consumer = await host('mocks/AssessmentConsumer', []);
    const api = await start();
    const measure = () => counters(api);
    const delta = before => Object.fromEntries(Object.entries(measure()).map(([k, v]) => [k, v - before[k]]));
    const a = await open(false, false, true);
    await sleep(900);
    assert.deepEqual(a.stats.reads, ['/api/users', '/api/dashboard']);
    const page = a.page;
    const headers = { 'X-Demo-User-Id': await page.inputValue('#user') };
    if (standard) {
      await validateStandard({ page, read, post, student, assessor, consumer, fixture, mutate, output, wait, open });
      return;
    }
    assert.deepEqual(await values(page), ['6', '0', '356', '5']);
    console.log('Initial', { ms: a.stats.initialMs, gets: a.stats.reads, ...measure() });
    const b = await open();
    const c = await open(true, false, true);
    await b.page.click('.session-row-link[href="#toetsmomenten/' + fixture.sid + '"]');
    await b.page.click('#assign-remaining');
    const boxes = b.page.locator('.bulk-assessors input');
    await boxes.nth(0).check();
    await boxes.nth(1).check();
    await sleep(1200);
    for (const { stats } of [a, b, c]) { stats.changes.length = stats.reads.length = 0; }
    const initial = measure();
    const timing = performance.now();
    const posts = [];
    b.page.on('request', request => {
      if (request.method() === 'POST' && new URL(request.url()).pathname.startsWith('/api/')) posts.push(request.url());
    });
    const response = b.page.waitForResponse(r => r.url().endsWith('/api/assignments'), { timeout: 90000 });
    await b.page.click('dialog [type=submit]');
    const result = await (await response).json();
    assert.equal(result.summary.processedCount, 300);
    const postMs = Math.round(performance.now() - timing);
    await wait(async () => (await values(page)).join() === '6,300,56,4', 60000);
    const updatedMs = Math.round(performance.now() - timing);
    await wait(() => api.child.log.split('Completed assignment-feedback message').length === 301, 120000);
    const confirmedMs = Math.round(performance.now() - timing);
    await sleep(3600);
    assert.equal((await (await fetch(consumer.url + '/api/state')).json()).activeAssignments, 300);
    assert.deepEqual(await values(page), ['6', '300', '56', '4']);
    assert.ok(a.stats.changes.length > 0 && a.stats.reads.length <= a.stats.changes.length);
    assert.ok(a.stats.reads.every(path => path === '/api/dashboard'));
    assert.equal(c.stats.changes.length + c.stats.reads.length, 0);
    assert.deepEqual(posts, [api.url + '/api/assignments']);
    console.log('Bulk', { posts: posts.length, postMs, updatedMs, confirmedMs, ...delta(initial), browsers:
      [a, b, c].map(({ stats }) => ({ frames: stats.changes.length, gets: stats.reads.length })) });

    // Compare the separate dashboard read with the bulk-window totals.
    async function read(path) {
      const res = await fetch(api.url + '/api/' + path, { headers });
      assert.equal(res.status, 200);
      return res.json();
    }
    const before = measure();
    const snapshot = await read('dashboard');
    await sleep(250);
    console.log('Single dashboard with 300 active', delta(before));
    assert.deepEqual(delta(before), { student: 1, assessor: 1, sql: 2 });
    assert.equal(snapshot.validAssignmentCount, 300);
    const roster = await read('sessions/' + fixture.sid + '/participations');
    assert.equal(roster.items.filter(r => r.transfer.status === 'confirmed').length, 300);
    const missing = await read('sessions?selection=missing');
    assert.equal(missing.totalCount, 4);
    assert.ok(missing.items.every(s => s.status === 'scheduled'));
    assert.equal(missing.items.reduce((n, s) => n + s.missingAssignmentCount, 0), 56);
    const flagged = await read('sessions?selection=attention');
    assert.equal(flagged.totalCount, 4);
    assert.deepEqual(flagged.items, missing.items.map(s => ({ ...s, attentionReasons: ['missing'] })));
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
    assert.deepEqual(await values(page), ['6', '300', '56', '4']);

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
    await wait(async () => (await values(page)).join() === '6,314,42,4');
    await mode('Failure');
    const id = await assign(small[1], 1);
    const transfer = 'participations/' + id + '/transfer';
    await wait(async () => (await read(transfer)).status === 'failed');
    await wait(async () => (await values(page)).join() === '6,315,41,4');
    const failure = await read(transfer);
    const retry = () => post(transfer + '/retry', { originalEventId: failure.eventId, expectedRevision: 1 });
    await mode('Silent');
    await retry();
    await expectAttention(3);
    await expectAttention(4);
    assert.equal((await read(transfer)).status, 'unconfirmed');
    await page.click('#metric-attentionSessionCount');
    await page.getByText('Bevestiging uitgebleven').waitFor();
    await home(page);
    await mode('Normal');
    await retry();
    await wait(async () => (await read(transfer)).status === 'confirmed');
    await expectAttention(3);
    await sleep(1500);
    assert.deepEqual(await values(page), ['6', '315', '41', '3']);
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
    assert.equal(await page.locator('[data-metric=missingAssignmentCount][href]').count(), 0);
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
