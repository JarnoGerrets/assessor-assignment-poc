// Run from the application's baseline checkout with the dedicated demo Compose service up.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const expectedProject = /^assessor-p46-demo(?:-[a-z0-9-]+)?$/;
assert.match(process.env.COMPOSE_PROJECT_NAME ?? '', expectedProject);
assert.match(process.env.ASSIGNMENT_TEST_PASSWORD ?? '', /^[A-Za-z0-9]+$/);
const dbPort = Number(process.env.ASSIGNMENT_TEST_PORT);
assert.ok(Number.isInteger(dbPort) && dbPort > 1024 && dbPort < 65536 && ![3315, 3316].includes(dbPort));
const gitCommit = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
assert.equal(gitCommit, '231f335532f1f545491a184148c7510ec023275d');
const require = createRequire(resolve('tools/package.json'));
const { chromium } = require('playwright-core');
const out = resolve(process.env.DEMO_EVIDENCE_DIRECTORY || '.artifacts/demo');
mkdirSync(out, { recursive: true });
const evidence = { commit: gitCommit, startedAt: new Date().toISOString(), routes: [] };
const processes = new Set();
const schemas = [];
const run = (...args) => execFileSync('python', ['tools/test_database.py', ...args], { encoding: 'utf8' }).trim();
const java = 'a84bdec6-4d71-0327-872f-1dfbfdd0fe4e';
const unauthorized = '8c9cacc4-494c-059c-0090-56315d720bec';
const rowSelector = id => 'tr[data-participation-id="' + id + '"]';
const rosterPath = id => '/api/sessions/' + id + '/participations';
const participationPath = item => '/api/participations/' + item.participationId;
const candidatePath = item => participationPath(item) + '/candidates';
let api, tech, business, people;

async function until(description, check) {
  for (let attempt = 0; attempt < 160; attempt++) {
    const result = await check();
    if (result) return result;
    await sleep(75);
  }
  throw Error('Timed out waiting for ' + description);
}

async function stop(host) {
  if (host.child.exitCode !== null || host.child.signalCode) return;
  const done = once(host.child, 'exit');
  host.child.kill();
  await done;
}

async function launch(project, args, connection = '', address = 'http://127.0.0.1:0') {
  const dll = resolve(project, 'bin/Release/net10.0', basename(project) + '.dll');
  const child = spawn('dotnet', [dll, ...args, '--urls=' + address,
    '--Logging:LogLevel:Default=Warning', '--Logging:LogLevel:Microsoft.Hosting.Lifetime=Information'],
  { windowsHide: true, cwd: out, env: { ...process.env, DOTNET_ENVIRONMENT: 'Development',
    ASPNETCORE_ENVIRONMENT: 'Development', SERVICE_BUS_CONNECTION_STRING: '',
    ConnectionStrings__DefaultConnection: connection } });
  const host = { child, url: '', log: '' };
  processes.add(host);
  for (const stream of [child.stdout, child.stderr]) {
    stream.on('data', data => host.log += data);
  }
  host.url = await until(project, () => {
    if (child.exitCode !== null) throw Error(project + ' exited: ' + host.log.slice(-1000));
    return host.log.match(/Now listening on: (http:\/\/127\.0\.0\.1:\d+)/)?.[1];
  });
  return host;
}

async function request(path, user, items = null, expected = 200) {
  const headers = user ? { 'X-Demo-User-Id': user.userId } : {};
  const started = performance.now();
  if (items) Object.assign(headers, { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() });
  const response = await fetch(api.url + path, { method: items ? 'POST' : 'GET', headers,
    body: items ? JSON.stringify({ items }) : undefined, signal: AbortSignal.timeout(10000) });
  const responseMs = Math.round(performance.now() - started);
  assert.equal(response.status, expected, path);
  const data = await response.json();
  return items ? { ...data, responseMs } : data;
}

const browser = await chromium.launch({ executablePath: chromium.executablePath() });
evidence.chromium = browser.version();
async function newBrowser(user) {
  const context = await browser.newContext({ viewport: { width: 1536, height: 864 } });
  const page = await context.newPage();
  const readings = { errors: [], apiGets: 0 };
  page.on('pageerror', error => readings.errors.push(error.message));
  page.on('request', event => {
    if (event.method() === 'GET' && new URL(event.url()).pathname.startsWith('/api/')) readings.apiGets++;
  });
  page.setDefaultTimeout(7500);
  await page.goto(api.url + '/#dashboard');
  await page.locator('.dashboard-metrics').waitFor();
  await page.selectOption('#user', user.userId);
  await page.locator('.dashboard-metrics').waitFor();
  assert.match(await page.locator('.dashboard-heading').first().innerText(), /Demodatum/);
  return { context, page, readings };
}

async function enter(page, id) {
  const url = api.url + '/#toetsmomenten/' + id;
  if (page.url() === url) {
    const back = page.locator('.processing-results .back-button, .participation-details .back-button');
    if (await back.isVisible()) await back.click();
    else await page.reload();
  } else {
    await page.goto(url);
  }
  await page.locator('.participants').waitFor();
  assert.match(await page.locator('main').innerText(), /Demodatum/);
}

async function openDialog(page, item, action = 'assign') {
  await page.locator(rowSelector(item.participationId) + ' input').check();
  await page.locator('[data-action=' + action + ']').click();
  const dialog = page.locator('dialog[open]');
  await dialog.waitFor();
  return dialog;
}

async function submit(page, endpoint, expected) {
  const pending = page.waitForResponse(response => new URL(response.url()).pathname === endpoint &&
    response.request().method() === 'POST');
  const started = performance.now();
  await page.locator('dialog[open] [type=submit]').click();
  const response = await pending;
  const responseMs = Math.round(performance.now() - started);
  assert.equal(response.status(), 200);
  assert.deepEqual(response.request().postDataJSON().items, [expected]);
  const result = (await response.json()).results[0];
  assert.equal(result.status, 'processed');
  assert.equal(result.currentRevision, expected.expectedRevision + 1);
  assert.equal(result.transfer.status, 'pendingPublication');
  await page.locator('.processing-results.result-success').waitFor();
  return { ...result, responseMs };
}

async function assign(page, item, assessorId) {
  await openDialog(page, item);
  await page.locator('#assignment-assessor option[value]:not([value=""])').first().waitFor({ state: 'attached' });
  await page.selectOption('#assignment-assessor', assessorId);
  return submit(page, '/api/assignments',
    { participationId: item.participationId, assessorId, expectedRevision: item.revision });
}

async function roster(user, id = java) {
  return (await request(rosterPath(id), user)).items;
}

async function readHistory(user, row) {
  return request(participationPath(row) + '/history', user);
}

async function inspectDetails(page, user, id, item) {
  await enter(page, id);
  await page.locator(rowSelector(item.participationId) + ' button').click();
  await page.locator('.participation-details').waitFor();
  await page.locator('.details-audit summary').click();
  await page.locator('.details-audit tbody tr').first().waitFor();
  return readHistory(user, item);
}

const student = (items, number) => items.find(item => item.student?.studentNumber === 'STU-' + number);
const compact = items => items.map(({ participationId, revision, activeAssignment, transfer }) =>
  ({ participationId, revision, assignmentId: activeAssignment?.assignmentId, eventId: transfer?.eventId }));
function record(id, value) {
  const result = { id, ...value };
  evidence.routes.push(result);
  console.log('PASS', id, JSON.stringify(value));
}

try {
  const studentSource = await launch('mocks/StudentPublisher', ['serve']);
  const assessorSource = await launch('mocks/AssessorPublisher', ['serve']);
  const fresh = () => {
    const schema = run('create');
    assert.match(schema, /^poc_test_[0-9a-f]{32}$/);
    schemas.push(schema);
    return schema;
  };
  async function startApi(schema, colleagues = false, reusePort = false) {
    const previous = api?.url;
    if (api) await stop(api);
    const connection = 'Server=127.0.0.1;Port=' + dbPort + ';Database=' + schema +
      ';User ID=assignment_test;Password=' + process.env.ASSIGNMENT_TEST_PASSWORD;
    api = await launch('src/AssessorAssignment.Api', [
      '--webroot=' + resolve('src/AssessorAssignment.Api/wwwroot'),
      '--Demo:ReferenceDate=2026-12-14', '--Demo:TechnologyColleagues=' + colleagues,
      '--Sources:Student:TimeoutSeconds=10', '--Sources:Assessor:TimeoutSeconds=10',
      '--AssignmentFeedback:TimeoutSeconds=60',
      '--Sources:Student:BaseAddress=' + studentSource.url + '/',
      '--Sources:Assessor:BaseAddress=' + assessorSource.url + '/',
    ], connection, reusePort ? previous : undefined);
    ({ items: people } = await request('/api/users'));
    tech = people.find(person => person.displayName === 'Demo Technology');
    business = people.find(person => person.displayName === 'Demo Business');
    assert.ok(tech && business);
  }

  const shared = fresh();
  await startApi(shared);
  const tab = await newBrowser(tech);
  const page = tab.page;
  const starting = await roster(tech);
  assert.equal(starting.filter(item => item.enrollmentStatus === 'enrolled').length, 9);
  assert.ok(starting.every(item => item.revision === 0 && !item.activeAssignment));
  const s2 = student(starting, '0002'), s3 = student(starting, '0003'), s4 = student(starting, '0004');
  const candidate = async (item, number, user = tech) => (await request(candidatePath(item), user)).items
    .find(assessor => assessor.employeeNumber === 'EMP-' + number).assessorId;
  await enter(page, java);
  const first = await assign(page, s2, await candidate(s2, '0001'));
  const firstHistory = await inspectDetails(page, tech, java, s2);
  assert.equal(firstHistory.assignments[0].assignmentId, first.assignmentId);
  assert.equal(firstHistory.audit.length, 1);
  record('D01', { enrollment: 9, startingAssignments: 0, first, history: firstHistory });

  await enter(page, java);
  const second = await assign(page, s3, await candidate(s3, '0002'));
  const secondHistory = await inspectDetails(page, tech, java, s3);
  assert.equal(secondHistory.assignments[0].assignmentId, second.assignmentId);
  assert.deepEqual(await readHistory(tech, s2), firstHistory);
  await enter(page, java);
  await openDialog(page, s4);
  await page.locator('#assignment-assessor option[value]:not([value=""])').first().waitFor({ state: 'attached' });
  assert.equal(await page.locator('#assignment-assessor option[value="' + unauthorized + '"]').count(), 0);
  await page.getByRole('button', { name: 'Annuleren' }).click();
  assert.equal(s4.participationId, '392f9d4e-f132-fa04-4ce2-ce98e6b502f7');
  const rejected = await request('/api/assignments', tech,
    [{ participationId: s4.participationId, assessorId: unauthorized, expectedRevision: 0 }]);
  assert.equal(rejected.results[0].errorCode, 'assessorNotQualified');
  assert.equal(rejected.results[0].currentRevision, 0);
  assert.deepEqual((await readHistory(tech, s4)).assignments, []);
  record('D02', { second, history: secondHistory, rejected: rejected.results[0] });

  const before = compact(await roster(tech));
  await page.selectOption('#user', business.userId);
  await page.goto(api.url + '/#toetsmomenten');
  await page.locator('.session-row-link').first().waitFor();
  assert.equal(await page.locator('.session-row-link[href="#toetsmomenten/' + java + '"]').count(), 0);
  await page.goto(api.url + '/#toetsmomenten/' + java);
  await page.getByText('Dit toetsmoment is niet beschikbaar voor de geselecteerde gebruiker.').waitFor();
  await request(rosterPath(java), business, null, 404);
  const other = (await request('/api/sessions', business)).items.find(item => item.assessment.code === 'ASM-004');
  assert.ok(other);
  await enter(page, other.sessionId);
  await page.reload();
  await page.locator('.participants').waitFor();
  assert.equal(await page.inputValue('#user'), business.userId);
  assert.ok(page.url().endsWith(other.sessionId));
  await page.selectOption('#user', tech.userId);
  await enter(page, java);
  const snapshotBefore = JSON.parse(run('snapshot', shared));
  await startApi(shared, false, true);
  await enter(page, java);
  assert.equal(await page.inputValue('#user'), tech.userId);
  assert.deepEqual(compact(await roster(tech)), before);
  assert.deepEqual(await inspectDetails(page, tech, java, s2), firstHistory);
  assert.deepEqual(await inspectDetails(page, tech, java, s3), secondHistory);
  assert.deepEqual(JSON.parse(run('snapshot', shared)), snapshotBefore);
  assert.equal(snapshotBefore.Assignments.length, 2);
  assert.equal(studentSource.child.exitCode, null);
  assert.equal(assessorSource.child.exitCode, null);
  assert.deepEqual(tab.readings.errors, []);
  record('D05', { businessResponse: 404, restoredBusinessSession: other.sessionId, assignments: before.filter(item => item.assignmentId),
    unchangedFullTables: Object.keys(snapshotBefore), sourcesKeptRunning: true });
  await tab.context.close();

  const management = fresh();
  await startApi(management);
  const manager = await newBrowser(tech);
  const p = manager.page;
  assert.ok((await roster(tech)).every(item => !item.activeAssignment && item.revision === 0));
  const owner = await candidate(s2, '0001'), replacement = await candidate(s2, '0002');
  await enter(p, java);
  const original = await assign(p, s2, owner);
  const originalHistory = await inspectDetails(p, tech, java, s2);
  const change = (item, result, extra = {}) => ({ participationId: item.participationId,
    expectedRevision: result.currentRevision, expectedActiveAssignmentId: result.assignmentId, ...extra });
  await enter(p, java);
  await openDialog(p, s2, 'replace');
  await p.locator('input[value=replace]').check();
  await p.locator('#change-assessor option[value]:not([value=""])').first().waitFor({ state: 'attached' });
  assert.equal(await p.locator('#change-assessor option[value="' + unauthorized + '"]').count(), 0);
  await p.getByRole('button', { name: 'Annuleren' }).click();
  const invalid = (await request('/api/assignments/replace', tech,
    [change(s2, original, { replacementAssessorId: unauthorized, reason: 'Controle niet bevoegd', kind: 'replace' })])).results[0];
  assert.equal(invalid.errorCode, 'assessorNotQualified');
  assert.deepEqual(await readHistory(tech, s2), originalHistory);
  async function modify(item, result, kind, reason) {
    await enter(p, java);
    const ending = kind === 'terminate';
    await openDialog(p, item, ending ? 'terminate' : 'replace');
    let fields = { reason };
    if (!ending) {
      await p.locator('input[value=' + kind + ']').check();
      await p.locator('#change-assessor option[value]:not([value=""])').first().waitFor({ state: 'attached' });
      await p.selectOption('#change-assessor', replacement);
      fields = { ...fields, replacementAssessorId: replacement, kind };
    }
    await p.fill('#change-reason', reason);
    return submit(p, '/api/assignments/' + (ending ? 'terminate' : 'replace'), change(item, result, fields));
  }
  const replaced = await modify(s2, original, 'replace', 'Andere beoordelaar beschikbaar');
  const replacedHistory = await inspectDetails(p, tech, java, s2);
  const earlier = replacedHistory.assignments.find(item => item.assignmentId === original.assignmentId);
  const later = replacedHistory.assignments.find(item => item.assignmentId === replaced.assignmentId);
  assert.notEqual(earlier.assignmentId, later.assignmentId);
  assert.equal(earlier.endedAt, later.startedAt);
  const conflict = (await request('/api/assignments/terminate', tech,
    [change(s2, original, { reason: 'Controle oude revisie' })])).results[0];
  assert.equal(conflict.errorCode, 'revisionConflict');
  assert.equal(conflict.currentRevision, 2);
  assert.deepEqual(await readHistory(tech, s2), replacedHistory);
  await modify(s2, replaced, 'terminate', 'Einde van de opdracht');
  const ended = await inspectDetails(p, tech, java, s2);
  assert.equal(ended.revision, 3);
  assert.equal(ended.audit.length, 3);
  assert.ok(ended.assignments.every(item => item.endedAt));
  assert.ok(!(await roster(tech)).find(item => item.participationId === s2.participationId).activeAssignment);
  await enter(p, java);
  const another = await assign(p, s3, await candidate(s3, '0001'));
  await modify(s3, another, 'correct', 'Onjuiste eerste keuze');
  const corrected = await inspectDetails(p, tech, java, s3);
  assert.equal(corrected.revision, 2);
  assert.match(await p.locator('.details-audit').innerText(), /Gecorrigeerd/);
  assert.deepEqual(manager.readings.errors, []);
  record('D03', { original, replaced, invalid, conflict, ended, corrected });
  await manager.context.close();

  await startApi(fresh());
  const bulkTab = await newBrowser(tech);
  const bp = bulkTab.page;
  const sessions = (await request('/api/sessions', tech)).items;
  const database = sessions.find(item => item.assessment.code === 'ASM-002' && item.startsAt?.startsWith('2026-12-15T09:00'));
  assert.ok(database);
  for (const [id, size] of [[java, 3], [database.sessionId, 20]]) {
    const available = (await roster(tech, id)).filter(item => item.enrollmentStatus === 'enrolled');
    assert.ok(available.every(item => !item.activeAssignment && item.revision === 0));
    const rows = available.slice(0, size);
    assert.equal(rows.length, size);
    const choices = await Promise.all(rows.map(item => request(candidatePath(item), tech)));
    const firstEligible = choices.map(choice => choice.items[0].assessorId);
    const assessmentId = sessions.find(item => item.sessionId === id).assessment.assessmentId;
    const response = await fetch(assessorSource.url + '/api/domains/' + tech.domain.domainId +
      '/assessments/' + assessmentId + '/candidates', { signal: AbortSignal.timeout(10000) });
    assert.equal(response.status, 200);
    const sourceCandidates = await response.json();
    const bad = sourceCandidates.find(item => item.assessor.isCertified && item.isQualified === false)?.assessor;
    assert.ok(bad);
    await enter(bp, id);
    for (const item of rows) await bp.locator(rowSelector(item.participationId) + ' input').check();
    assert.match(await bp.locator('.participant-selection').innerText(), new RegExp(size + ' geselecteerd'));
    await bp.locator('[data-action=assign]').click();
    const dialog = bp.locator('dialog[open]');
    await dialog.locator('.bulk-assessors input').first().check();
    await dialog.locator('.bulk-assessors input').nth(1).check();
    await dialog.locator('.bulk-details summary').click();
    const adaptable = dialog.locator('.bulk-details select').first();
    await adaptable.waitFor();
    const options = await adaptable.locator('option[value]:not([value=""])').evaluateAll(all => all.map(item => item.value));
    assert.ok(options.length > 1);
    const previous = await adaptable.inputValue();
    await adaptable.selectOption(options.find(option => option !== previous));
    assert.equal(await dialog.locator('[type=submit]').isEnabled(), true);
    await dialog.getByRole('button', { name: 'Annuleren' }).click();
    const items = rows.map((item, index) => ({ participationId: item.participationId, expectedRevision: 0,
      assessorId: index ? firstEligible[index] : bad.assessorId }));
    const result = await request('/api/assignments', tech, items);
    assert.equal(result.summary.processedCount, size - 1);
    assert.equal(result.summary.failedCount, 1);
    assert.equal(result.results[0].errorCode, 'assessorNotQualified');
    const current = await roster(tech, id);
    const target = current.find(item => item.participationId === items[0].participationId);
    assert.equal(target.revision, 0);
    assert.ok(!target.activeAssignment);
    const successes = new Set(rows.slice(1).map(item => item.participationId));
    const preserved = compact(current.filter(item => successes.has(item.participationId)));
    await enter(bp, id);
    const retried = await assign(bp, target, firstEligible[0]);
    const after = await roster(tech, id);
    assert.deepEqual(compact(after.filter(item => successes.has(item.participationId))), preserved);
    assert.equal(after.filter(item => item.activeAssignment).length, size);
    record('D04 (' + size + ')', { sessionId: id, startingEnrollment: available.length, items,
      unqualifiedAssessor: { id: bad.assessorId, employeeNumber: bad.employeeNumber, certified: bad.isCertified, qualified: false },
      outcome: result.summary, bulkResponseMs: result.responseMs, retried, preserved });
  }
  assert.deepEqual(bulkTab.readings.errors, []);
  await bulkTab.context.close();

  const collaboration = fresh();
  await startApi(collaboration, true);
  const jarno = people.find(person => person.displayName === 'Jarno');
  const bas = people.find(person => person.displayName === 'Bas');
  assert.ok(jarno && bas);
  const jt = await newBrowser(jarno), bt = await newBrowser(bas);
  const j = jt.page, b = bt.page;
  const dashboard = await request('/api/dashboard', jarno);
  assert.equal(dashboard.demoReferenceDate, '2026-12-14');
  for (const field of ['missingAssignmentCount', 'attentionSessionCount']) {
    await j.locator('#metric-' + field).click();
    await j.locator('#session-search').waitFor();
    await j.locator('[data-page=dashboard]').click();
  }
  await j.locator('[data-page=toetsmomenten]').click();
  const search = j.locator('#session-search');
  await search.fill('Java Programming');
  await search.press('Enter');
  const jLink = j.locator('.session-row-link[href="#toetsmomenten/' + java + '"]');
  await jLink.focus();
  await j.keyboard.press('Enter');
  await j.locator('.participants').waitFor();
  await j.click('.participants > .back-button');
  assert.equal(await search.inputValue(), 'Java Programming');
  await j.getByRole('button', { name: 'Wissen', exact: true }).click();
  const submission = sessions.find(item => item.type === 'submission');
  assert.ok(submission);
  await j.locator('.session-row-link[href="#toetsmomenten/' + submission.sessionId + '"]').click();
  await j.locator('.participants').waitFor();
  await enter(j, java);
  const firstTwo = (await roster(jarno)).filter(item => item.availableActions.includes('assign')).slice(0, 2);
  for (const item of firstTwo) {
    await j.locator(rowSelector(item.participationId) + ' input').focus();
    await j.keyboard.press('Space');
  }
  await j.locator('#participant-search').fill('p46-no-fixture-matches');
  assert.match(await j.locator('.participant-selection').innerText(), /2 buiten het huidige filter/);
  await j.locator('#participant-search').fill('');
  await j.locator('[data-action=assign]').click();
  const proposal = j.locator('dialog[open]');
  await proposal.locator('.bulk-assessors input').first().check();
  const quantity = proposal.locator('.bulk-assessors .is-selected .bulk-quantity-value').first();
  await until('two proposed assignments', async () => await quantity.innerText() === '2');
  const gets = jt.readings.apiGets;
  await enter(b, java);
  await until('same-session presence in the open proposal', async () =>
    (await proposal.locator('.session-presence').innerText()).includes('Bas'));
  assert.equal(await quantity.innerText(), '2');
  assert.equal(jt.readings.apiGets, gets);
  assert.match(await b.locator('.session-presence').innerText(), /Jarno/);
  const colleagueAssessor = await candidate(firstTwo[0], '0001', bas);
  await assign(b, firstTwo[0], colleagueAssessor);
  await proposal.locator('.review-change').waitFor();
  assert.equal(await proposal.locator('[type=submit]').isDisabled(), true);
  assert.match(await proposal.locator('.bulk-roster .disclosure-label').innerText(), /1 geselecteerde deelnemer/);
  await proposal.getByRole('button', { name: 'Annuleren' }).click();
  await enter(b, database.sessionId);
  await until('colleague left Java session', async () =>
    !(await j.locator('.session-presence').innerText()).includes('Bas'));
  await j.selectOption('#participant-status', 'assigned');
  await j.selectOption('#participant-assessor', colleagueAssessor);
  assert.equal(await j.locator('tr[data-participation-id]').count(), 1);
  assert.equal(await j.locator(rowSelector(firstTwo[0].participationId)).count(), 1);
  await j.locator('#participant-issues').check();
  assert.equal(await j.locator('tr[data-participation-id]').count(), 0);
  await j.getByRole('button', { name: 'Wissen', exact: true }).click();
  const large = await roster(bas, database.sessionId);
  assert.equal(large.filter(item => item.enrollmentStatus === 'enrolled').length, 29);
  await b.locator('#assign-remaining').click();
  await b.locator('dialog[open]').waitFor();
  assert.equal(await b.locator('.bulk-roster .disclosure-label').innerText(), '29 deelnemers');
  await b.getByRole('button', { name: 'Annuleren' }).click();
  await b.screenshot({ path: resolve(out, 'd07-database-design.png') });
  await j.locator('[data-page=beoordelaars]').click();
  const assessorRow = j.locator('.assessors tbody tr').first();
  await assessorRow.waitFor();
  const filter = j.getByPlaceholder('Naam of personeelsnummer');
  await filter.fill('EMP-0001');
  await filter.press('Enter');
  await until('assessor search', async () => await j.locator('.assessors tbody tr[data-assessor-id]').count() === 1);
  const test = j.getByLabel('Bevoegd voor');
  await test.selectOption(sessions.find(item => item.sessionId === java).assessment.assessmentId);
  await j.getByRole('button', { name: 'Actieve toewijzingen' }).click();
  await assessorRow.locator('summary').click();
  const workload = assessorRow.locator('td').last();
  const priorCount = Number(await workload.innerText());
  await enter(b, java);
  const remaining = (await roster(bas)).find(item => item.participationId === firstTwo[1].participationId);
  await assign(b, remaining, await candidate(remaining, '0001', bas));
  await until('assessor overview workload refresh', async () => Number(await workload.innerText()) === priorCount + 1);
  assert.deepEqual([...jt.readings.errors, ...bt.readings.errors], []);
  await j.getByRole('button', { name: 'Wissen', exact: true }).click();
  await jt.context.close();
  await bt.context.close();
  await startApi(collaboration, false, true);
  assert.equal(people.length, 5);
  record('D07', { assignment: firstTwo[0].participationId, hiddenSelections: 2, proposalBefore: 2,
    proposalAfter: 1, presenceOnlyGets: 0, bulkRoster: 29, assessorWorkload: [priorCount, priorCount + 1],
    usersAfterReset: people.length });
} finally {
  await browser.close();
  for (const host of processes) await stop(host);
  for (const schema of schemas) run('drop', schema);
  evidence.finishedAt = new Date().toISOString();
  writeFileSync(resolve(out, 'demo-routes.json'), JSON.stringify(evidence, null, 2) + '\n');
}
