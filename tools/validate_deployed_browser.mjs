// Exercise the deployed rehearsal through HTTPS. Browser operations use the ordinary frontend.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { getCACertificates, setDefaultCACertificates } from 'node:tls';
import { parseArgs } from 'node:util';
import { setTimeout as sleep } from 'node:timers/promises';
import { chromium } from 'playwright-core';

const { values } = parseArgs({ options: {
  url: { type: 'string' }, project: { type: 'string' }, ca: { type: 'string' },
  date: { type: 'string' }, 'skip-bulk': { type: 'boolean' }, 'skip-restart': { type: 'boolean' }
} });
const origin = new URL(values.url);
assert.equal(origin.protocol, 'https:');
assert.ok(['localhost', '127.0.0.1'].includes(origin.hostname), 'Use a loopback rehearsal origin');
assert.equal(origin.href, origin.origin + '/', 'Provide only the rehearsal origin');
assert.match(values.project, /^[a-z0-9][a-z0-9-]+$/, 'Provide the isolated Compose project name');
assert.ok(values.ca, 'Provide the rehearsal CA with --ca');
setDefaultCACertificates([...getCACertificates('default'), readFileSync(values.ca, 'utf8')]);

const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8', windowsHide: true, timeout: 90000 }).trim();
const container = service => {
  const id = docker('ps', '--filter', `label=com.docker.compose.project=${values.project}`,
    '--filter', `label=com.docker.compose.service=${service}`, '--format', '{{.ID}}');
  assert.match(id, /^[0-9a-f]{12,64}$/, 'Expected exactly one rehearsal ' + service + ' container');
  return id;
};
const proxy = container('proxy');
assert.equal(docker('inspect', '--format', '{{index .Config.Labels "org.assessor-assignment.rehearsal"}}', proxy),
  'true', 'The proxy must belong to a prepared rehearsal');
const ports = JSON.parse(docker('inspect', '--format', '{{json .NetworkSettings.Ports}}', proxy));
const matchesOrigin = ports['8443/tcp']?.some(binding =>
  binding.HostIp === '127.0.0.1' && binding.HostPort === (origin.port || '443'));
assert.ok(matchesOrigin, 'The HTTPS origin must match the selected rehearsal proxy');
const curl = 'curlimages/curl:8.20.0@sha256:b3f1fb2a51d923260350d21b8654bbc607164a987e2f7c84a0ac199a67df812a';
const control = (service, path, body) => JSON.parse(docker('run', '--rm',
  '--network', 'container:' + container(service), curl, '-fsS', '--max-time', '20',
  ...(body === undefined ? ['-X', 'POST'] : ['--json', JSON.stringify(body)]), 'http://127.0.0.1:8080' + path));

async function until(label, action, matches = Boolean, timeout = 45000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const value = await action();
    if (matches(value)) return value;
    await sleep(350);
  }
  throw new Error('Timed out waiting for ' + label);
}

async function call(path, user, body, expected = 200) {
  const headers = user ? { 'X-Demo-User-Id': user.userId } : {};
  if (body !== undefined) Object.assign(headers, { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() });
  const response = await fetch(origin.origin + path, { headers, method: body === undefined ? 'GET' : 'POST',
    body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(20000) });
  assert.equal(response.status, expected, path);
  if (response.headers.get('content-type')?.includes('application/json')) return response.json();
  return response.text();
}

function one(results) {
  assert.equal(results.length, 1);
  assert.equal(results[0].status, 'processed');
  return results[0];
}

const pathFor = row => '/api/participations/' + row.participationId;
const rowSelector = id => `tr[data-participation-id="${id}"]`;
const sessionLink = session => `.session-row-link[href="#toetsmomenten/${session.sessionId}"]`;
const mode = name => assert.equal(control('assessment-consumer', '/api/mode/' + name).mode, name);

const { dependencies } = await call('/health/dependencies');
assert.deepEqual(dependencies, { database: 'Healthy', 'student-source': 'Healthy',
  'assessor-source': 'Healthy', broker: 'Healthy' });
await call('/api/mode/Silent', undefined, {}, 404);
await call('/simulation/participations/3aab019d-61a0-d17b-28e3-996e779fb2da/enrollment', undefined, { enabled: false }, 404);

const users = (await call('/api/users')).items;
const tech = users[0];
const colleague = users.find(user => user.userId !== tech.userId && user.domain.domainId === tech.domain.domainId);
assert.ok(colleague, 'Enable the additional demo users in the rehearsal profile');
const sessions = (await call('/api/sessions', tech)).items;
const session = sessions.find(item => item.status === 'scheduled' && item.enrolledParticipantCount >= 10);
assert.ok(session, 'An enrolled rehearsal session is required');
const rosterPath = '/api/sessions/' + session.sessionId + '/participations';
const roster = () => call(rosterPath, tech).then(result => result.items);
const eligible = (row, purpose = 'assign') => call(pathFor(row) + '/candidates?purpose=' + purpose, tech)
  .then(result => result.items);
const write = async (item, action = '') => one((await call('/api/assignments' + action, tech, { items: [item] })).results);
const transfer = (row, status, eventId) => until(status, () => call(pathFor(row) + '/transfer', tech),
  state => state.status === status && (!eventId || state.eventId === eventId));
const current = (row) => call(pathFor(row), tech).then(result => result.participation);
const original = (row, result) => ({ participationId: row.participationId,
  expectedRevision: result.currentRevision, expectedActiveAssignmentId: result.assignmentId });
const end = async (row, result) => write({ ...original(row, result), reason: 'Deployed browser cleanup' }, '/terminate');
const assign = async (row, assessorId) => write({ participationId: row.participationId, assessorId, expectedRevision: row.revision });
const rows = [];
for (const row of await roster()) {
  if (!row.availableActions.includes('assign')) continue;
  const candidates = await eligible(row);
  if (candidates.length > 1) rows.push({ row, id: candidates[0].assessorId });
  if (rows.length === 4) break;
}
assert.equal(rows.length, 4, 'Four assignable participants with alternatives are required');

const executablePath = process.env.CHROME_PATH || [
  'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/usr/bin/google-chrome', '/usr/bin/chromium'
].find(existsSync) || chromium.executablePath();
const browser = await chromium.launch({ executablePath });
try {
  async function visit(user) {
    const context = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    page.setDefaultTimeout(15000);
    const stats = { ready: 0, changes: [], reads: [], errors: [] };
    page.on('pageerror', error => stats.errors.push(error.message));
    page.on('request', request => {
      if (request.method() === 'GET') stats.reads.push(new URL(request.url()).pathname);
    });
    page.on('websocket', ws => {
      if (!ws.url().includes('/live/assignments')) return;
      assert.equal(new URL(ws.url()).protocol, 'wss:');
      ws.on('framereceived', ({ payload }) => {
        for (const part of String(payload).split('\x1e').filter(Boolean)) {
          const frame = JSON.parse(part);
          if (frame.target === 'Ready') stats.ready++;
          if (frame.target === 'Changed') stats.changes.push(frame.arguments[0]);
        }
      });
    });
    await page.goto(origin.origin + '/#dashboard');
    await page.locator('.dashboard-metrics').waitFor();
    await page.selectOption('#user', user.userId);
    await page.reload();
    await page.locator('.dashboard-metrics').waitFor();
    assert.equal(await page.inputValue('#user'), user.userId);
    await page.click('[data-page="beoordelaars"]');
    await page.locator('.assessors tbody tr').first().waitFor();
    await openRoster(page);
    await until('SignalR ready', () => stats.ready);
    return { page, stats };
  }

  async function openRoster(page) {
    await page.click('[data-page="toetsmomenten"]');
    await page.locator(sessionLink(session)).click();
    await page.locator('.participants').waitFor();
  }

  const a = await visit(tech);
  const b = await visit(colleague);
  const presence = () => until('multi-user presence', () => a.page.locator('.session-presence').textContent(),
    text => text.includes(colleague.displayName));
  await presence();
  if (values.date) {
    assert.equal((await call('/api/dashboard', tech)).demoReferenceDate, values.date);
    console.log('PASS configured demonstration date');
  }
  console.log('PASS S01 dashboard, S02 sessions, S03 roster, assessor overview, restored identity and live presence');

  mode('Normal');
  const { row, id } = rows[0];
  const target = rowSelector(row.participationId);
  const oldChanges = b.stats.changes.length;
  const oldReads = b.stats.reads.length;
  await a.page.locator(target + ' input').check();
  await a.page.click('[data-action=assign]');
  await a.page.selectOption('#assignment-assessor', id);
  const createdResponse = a.page.waitForResponse(response => response.url().endsWith('/api/assignments') &&
    response.request().method() === 'POST');
  await a.page.click('dialog [type=submit]');
  let latest = one((await (await createdResponse).json()).results);
  await a.page.locator('.processing-results').waitFor();
  await transfer(row, 'confirmed', latest.transfer.eventId);
  await until('targeted SignalR refresh', () => b.stats.changes.slice(oldChanges).some(change =>
    change.sessionIds?.includes(session.sessionId)) && b.stats.reads.slice(oldReads).includes(rosterPath));
  await b.page.click(target + ' button');
  await b.page.locator('.details-current').waitFor();
  for (const kind of ['correct', 'replace']) {
    const replacement = (await eligible(row, kind))[0];
    assert.ok(replacement, 'Expected a ' + kind + ' candidate');
    latest = await write({ ...original(row, latest), replacementAssessorId: replacement.assessorId,
      reason: 'Deployed browser ' + kind, kind }, '/replace');
    await transfer(row, 'confirmed', latest.transfer.eventId);
  }
  const terminated = await end(row, latest);
  await transfer(row, 'confirmed', terminated.transfer.eventId);
  await until('termination visible', () => current(row), value => value.activeAssignment === null);
  const history = await call(pathFor(row) + '/history', tech);
  assert.equal(history.revision, row.revision + 4);
  assert.ok(history.audit.length >= 4);
  assert.ok(history.assignments.every(assignment => assignment.endedAt));
  await b.page.locator('.details-history summary').click();
  await b.page.locator('.details-audit summary').click();
  console.log('PASS S04 individual, S05 correction and replacement, S06 details and audit history, S07 terminate, S08 results');

  try {
    for (const [index, processing, expected] of [[1, 'Failure', 'failed'], [2, 'Silent', 'unconfirmed']]) {
      mode(processing);
      const { row, id } = rows[index];
      const assigned = await assign(row, id);
      const before = await transfer(row, expected, assigned.transfer.eventId);
      assert.ok(before.retryAllowed);
      mode('Normal');
      await call(pathFor(row) + '/transfer/retry', tech, { expectedRevision: before.revision, originalEventId: before.eventId });
      await transfer(row, 'confirmed', before.eventId);
      await transfer(row, 'confirmed', (await end(row, assigned)).transfer.eventId);
      console.log('PASS', processing, 'feedback and targeted transfer replay');
    }

    const { row, id } = rows[3];
    const assigned = await assign(row, id);
    await transfer(row, 'confirmed', assigned.transfer.eventId);
    const endpoint = '/simulation/participations/' + row.participationId + '/enrollment';
    try {
      assert.equal(control('student-publisher', endpoint, { enabled: false }).eventType, 'ParticipationUpserted');
      await until('automatic withdrawal termination', () => current(row),
        value => value.activeAssignment === null && value.revision === assigned.currentRevision + 1);
      await transfer(row, 'confirmed');
      const history = await call(pathFor(row) + '/history', tech);
      assert.ok(history.audit.some(entry => entry.reason?.includes('withdraw')));
      console.log('PASS student-source mutation, automatic termination, audit and confirmed feedback');
    } finally {
      control('student-publisher', endpoint, { enabled: true });
    }

    const reassignment = await assign({ ...row, revision: (await current(row)).revision }, id);
    await transfer(row, 'confirmed', reassignment.transfer.eventId);
    const qualification = '/simulation/assessors/' + id + '/qualifications/' + session.assessment.assessmentId;
    try {
      assert.equal(control('assessor-publisher', qualification, { enabled: false }).eventType, 'AssessorQualificationUpserted');
      await until('automatic qualification termination', () => current(row),
        value => value.activeAssignment === null && value.revision === reassignment.currentRevision + 1);
      await transfer(row, 'confirmed');
      const history = await call(pathFor(row) + '/history', tech);
      assert.ok(history.audit.some(entry => entry.reason?.includes('qualification revoked')));
      console.log('PASS assessor qualification mutation, automatic termination, audit and confirmed feedback');
    } finally {
      control('assessor-publisher', qualification, { enabled: true });
    }

    if (!values['skip-restart']) {
      await Promise.all([openRoster(a.page), openRoster(b.page)]);
      await presence();
      const ready = [a.stats.ready, b.stats.ready];
      const persisted = await call(pathFor(row) + '/transfer', tech);
      docker('restart', container('api'));
      await until('both browser contexts reconnect', () => a.stats.ready > ready[0] && b.stats.ready > ready[1]);
      await presence();
      const after = await call(pathFor(row) + '/transfer', tech);
      assert.equal(after.eventId, persisted.eventId);
      assert.equal(after.status, persisted.status);
      console.log('PASS API restart, WebSocket reconnect, restored presence and persisted transfer');
    }

    if (!values['skip-bulk']) await verifyBulk({ page: a.page, session, tech, roster });
  } finally { mode('Normal'); }
  assert.deepEqual([...a.stats.errors, ...b.stats.errors], []);
} finally { await browser.close(); }

async function verifyBulk({ page, session, tech, roster }) {
  const fixture = '/control/bulk';
  const domainId = tech.domain.domainId;
  const database = container('mariadb');
  const sql = command => execFileSync('docker', ['exec', '-i', database, 'sh', '-ec',
    'test "$MARIADB_USER" = assignment_migrator && test "$MARIADB_DATABASE" = assignments && ' +
      'export MYSQL_PWD="$MARIADB_PASSWORD" && exec mariadb -u"$MARIADB_USER" -D "$MARIADB_DATABASE" --batch --skip-column-names'],
  { input: command, encoding: 'utf8', windowsHide: true, timeout: 50000 }).trim();
  const submit = 'dialog [type=submit]';
  const resultPage = '.processing-results';
  const browserWrite = async () => {
    const sent = page.waitForResponse(response => response.url().endsWith('/api/assignments') &&
      response.request().method() === 'POST', { timeout: 90000 });
    await page.click(submit);
    const response = await sent;
    assert.equal(response.status(), 200);
    const payload = response.request().postDataJSON().items;
    const result = await response.json();
    await page.locator(resultPage).waitFor();
    return { payload, result };
  };
  const stable = roster => roster.filter(row => row.activeAssignment)
    .map(row => [row.participationId, row.activeAssignment.assignmentId, row.revision]);

  try {
    for (const partial of [false, true]) {
      const { count, ids } = control('student-fixture', fixture, { domainId, sessionId: session.sessionId });
      assert.equal(count, 300);
      assert.equal(new Set(ids).size, 300);
      assert.ok(ids.every(id => /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id)));
      const blocked = ids[149];
      const trigger = 'rehearsal_' + blocked.replaceAll('-', '');
      await page.goto(origin.origin + '/#toetsmomenten');
      await page.click(sessionLink(session));
      await page.waitForFunction(() => document.querySelectorAll('tr[data-participation-id]').length === 300);
      await page.click('#assign-remaining');
      await page.locator('.bulk-assessors input').first().check();
      if (partial) sql(`
DELIMITER //
CREATE TRIGGER ${trigger} BEFORE INSERT ON OutboxMessages FOR EACH ROW
BEGIN
  IF NEW.ParticipationId='${blocked}' THEN
    SIGNAL SQLSTATE 'HY000' SET MYSQL_ERRNO=1205;
  END IF;
END//
`);
      let first;
      try { first = await browserWrite(); }
      finally { if (partial) sql('DROP TRIGGER ' + trigger + ';'); }
      assert.equal(first.payload.length, 300);
      assert.deepEqual(first.payload.map(item => item.participationId).sort(), [...ids].sort());
      assert.equal(first.result.summary.processedCount, partial ? 299 : 300);
      assert.equal(first.result.summary.failedCount, partial ? 1 : 0);
      if (partial) {
        const before = stable(await roster());
        assert.equal(before.length, 299);
        const failure = first.result.results.find(row => row.participationId === blocked);
        assert.equal(failure.errorCode, 'temporaryWriteConflict');
        await page.locator(resultPage + ' ' + rowSelector(blocked) + ' input').check();
        await page.click('.result-actions button:first-child');
        const item = first.payload.find(item => item.participationId === blocked);
        await page.selectOption('#assignment-assessor', item.assessorId);
        const retry = await browserWrite();
        assert.deepEqual(retry.payload, [item]);
        assert.equal(retry.result.summary.processedCount, 1);
        assert.deepEqual(stable(await roster()).filter(([id]) => id !== blocked), before);
      }
      assert.equal(stable(await roster()).length, 300);
      const keys = ids.map(id => "'" + id + "'").join(',');
      const counts = sql(`
SELECT COUNT(*) FROM Assignments WHERE EndedAt IS NULL AND ParticipationId IN (${keys});
SELECT COUNT(*) FROM AssignmentAuditLogs a JOIN Assignments b ON b.Id=a.AssignmentId WHERE b.ParticipationId IN (${keys});
SELECT COUNT(*) FROM AssignmentRevisions WHERE Revision=1 AND ParticipationId IN (${keys});
SELECT COUNT(*) FROM OutboxMessages WHERE Revision=1 AND ParticipationId IN (${keys});
`);
      assert.equal(counts, '300\n300\n300\n300');
      console.log(partial
        ? 'PASS 299/300 partial assignments, one targeted retry, 299 unchanged IDs and revisions, full database evidence'
        : 'PASS 300 browser group assignments with matching database, audit, revision and outbox counts');
    }
  } finally { control('student-fixture', fixture, { reset: true }); }
}
