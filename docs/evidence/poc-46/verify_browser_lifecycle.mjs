// Run from the baseline checkout after installing its locked Chromium tooling.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { getCACertificates, setDefaultCACertificates } from 'node:tls';
import { setTimeout as sleep } from 'node:timers/promises';

const [origin, ca, project, evidence] = process.argv.slice(2);
const target = new URL(origin);
assert.match(project, /^assessor-p46-[a-z\d-]+$/);
assert.equal(target.protocol, 'https:');
assert.equal(target.hostname, 'localhost');
assert.equal(target.pathname, '/');
const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8', windowsHide: true }).trim();
const proxy = docker('ps', '--filter', 'label=com.docker.compose.project=' + project,
  '--filter', 'label=com.docker.compose.service=proxy', '--format', '{{.ID}}');
assert.match(proxy, /^[a-f\d]{12}$/);
assert.equal(docker('inspect', '--format', '{{index .Config.Labels "org.assessor-assignment.rehearsal"}}', proxy), 'true');
const bindings = JSON.parse(docker('inspect', '--format', '{{json .NetworkSettings.Ports}}', proxy));
assert.ok(bindings['8443/tcp'].some(binding => binding.HostIp === '127.0.0.1' && binding.HostPort === target.port));
setDefaultCACertificates([...getCACertificates('default'), readFileSync(ca, 'utf8')]);

const { chromium } = createRequire(resolve('tools/package.json'))('playwright-core');
const report = { commit: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
  startedAt: new Date().toISOString(), viewports: [], commands: [], network: [] };
mkdirSync(evidence, { recursive: true });

async function get(path, user, expected = 200) {
  const headers = user ? { 'X-Demo-User-Id': user.userId } : {};
  const response = await fetch(target.origin + path, { headers, signal: AbortSignal.timeout(10000) });
  assert.equal(response.status, expected, path);
  return response.json();
}

async function until(label, read, matches) {
  const finish = Date.now() + 30000;
  while (Date.now() < finish) {
    const value = await read();
    if (matches(value)) return value;
    await sleep(200);
  }
  throw new Error('Timed out waiting for ' + label);
}

const sessionHash = id => '#toetsmomenten/' + id;
const rosterPath = id => '/api/sessions/' + id + '/participations';
const rowSelector = id => 'tr[data-participation-id="' + id + '"]';
const views = [{ width: 1366, height: 768 }, { width: 1536, height: 864 }, { width: 1920, height: 1080 }];
const [tech, ...others] = (await get('/api/users')).items;
const colleague = others.find(user => user.domain.domainId === tech.domain.domainId);
const business = others.find(user => user.domain.domainId !== tech.domain.domainId);
assert.ok(colleague && business);
const techSessions = (await get('/api/sessions', tech)).items;
const session = techSessions.find(item => item.status === 'scheduled' && item.enrolledParticipantCount >= 10);
assert.ok(session);
const businessSession = (await get('/api/sessions', business)).items.find(item => item.enrolledParticipantCount > 0);
assert.ok(businessSession);
await get(rosterPath(session.sessionId), business, 404);
const roster = (await get(rosterPath(session.sessionId), tech)).items;
let chosen;
for (const row of roster) {
  if (!row.availableActions.includes('assign') || !row.student?.studentNumber || row.revision !== 0) continue;
  const candidatePath = '/api/participations/' + row.participationId + '/candidates';
  if ((await get(candidatePath, tech)).items.length >= 2) { chosen = row; break; }
}
assert.ok(chosen, 'A clean fixture participation with alternative assessors is required');
const pid = chosen.participationId;
const detail = '/api/participations/' + pid;
const row = rowSelector(pid);
const browser = await chromium.launch({ executablePath: chromium.executablePath() });

async function open(user, viewport) {
  const context = await browser.newContext({ ignoreHTTPSErrors: true, viewport });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  const stats = { user: user.displayName, ready: 0, changes: [], reads: [], consoleErrors: [],
    exceptions: [], failures: [], errorResponses: [] };
  report.network.push(stats);
  page.on('pageerror', error => stats.exceptions.push(error.message));
  page.on('console', message => { if (message.type() === 'error') stats.consoleErrors.push(message.text()); });
  page.on('requestfailed', request => stats.failures.push([new URL(request.url()).pathname, request.failure()?.errorText]));
  page.on('response', response => {
    if (response.status() >= 400) stats.errorResponses.push([new URL(response.url()).pathname, response.status()]);
  });
  page.on('request', request => {
    const path = new URL(request.url()).pathname;
    if (request.method() === 'GET' && path.startsWith('/api/')) stats.reads.push(path);
  });
  page.on('websocket', socket => {
    if (!socket.url().includes('/live/assignments')) return;
    assert.equal(new URL(socket.url()).protocol, 'wss:');
    socket.on('framereceived', ({ payload }) => {
      for (const raw of String(payload).split('\x1e').filter(Boolean)) {
        const frame = JSON.parse(raw);
        if (frame.target === 'Ready') stats.ready++;
        if (frame.target === 'Changed') stats.changes.push(frame.arguments[0]);
      }
    });
  });
  await page.goto(target.origin + '/#dashboard');
  await page.locator('.dashboard-metrics').waitFor();
  await page.selectOption('#user', user.userId);
  await page.reload();
  await page.locator('.dashboard-metrics').waitFor();
  assert.equal(await page.inputValue('#user'), user.userId);
  return { page, stats };
}

async function enter(page, id) {
  await page.goto(target.origin + '/' + sessionHash(id));
  await page.locator('.participants').waitFor();
}

async function inspectLayout(page, label) {
  const viewport = page.viewportSize();
  const layout = await page.evaluate(() => ({
    viewport: document.documentElement.clientWidth, document: document.documentElement.scrollWidth,
    dialogs: [...document.querySelectorAll('dialog[open]')].map(element => {
      const { left, right, top, bottom } = element.getBoundingClientRect();
      return left >= 0 && top >= 0 && right <= innerWidth && bottom <= innerHeight;
    }),
  }));
  assert.equal(layout.viewport, layout.document, label + ' document horizontal overflow');
  assert.ok(layout.dialogs.every(Boolean), label + ' dialog outside viewport');
  report.viewports.push({ ...viewport, label, layout });
}

async function submit(page, endpoint, expected) {
  const seen = page.waitForResponse(response => new URL(response.url()).pathname === endpoint &&
    response.request().method() === 'POST');
  const started = Date.now();
  await page.locator('dialog[open] [type=submit]').click();
  const response = await seen;
  const responseMs = Date.now() - started;
  assert.equal(response.status(), 200);
  const request = response.request().postDataJSON().items;
  assert.deepEqual(request, [expected]);
  const data = await response.json();
  assert.equal(data.summary.processedCount, 1);
  await page.locator('.processing-results.result-success').waitFor();
  const result = data.results[0];
  assert.equal(result.currentRevision, expected.expectedRevision + 1);
  const feedback = await until('confirmed feedback',
    () => get('/api/participations/' + expected.participationId + '/transfer', tech),
    value => value.status === 'confirmed' && value.eventId === result.transfer.eventId);
  report.commands.push({ endpoint, request: request[0], assignmentId: result.assignmentId,
    revision: result.currentRevision, eventId: feedback.eventId, transfer: feedback.status,
    responseMs, confirmedMs: Date.now() - started, screen: await page.locator('#result-title').innerText() });
  return result;
}

try {
  const a = await open(tech, views[0]);
  const b = await open(colleague, views[1]);
  const c = await open(business, views[2]);
  const dashboard = await get('/api/dashboard', tech);
  assert.equal(dashboard.demoReferenceDate, '2026-12-14');
  assert.match(await a.page.locator('.dashboard-heading').first().innerText(), /Demodatum/);
  for (const field of ['sessionCount', 'activeAssignmentCount', 'missingAssignmentCount', 'attentionSessionCount']) {
    const number = await a.page.locator('[data-metric="' + field + '"] strong').innerText();
    assert.equal(number, dashboard[field].toLocaleString('nl-NL'));
  }
  const link = a.page.locator('#upcoming-' + session.sessionId);
  await link.click();
  await a.page.locator('.participants').waitFor();
  await a.page.goBack();
  await a.page.locator('.dashboard-metrics').waitFor();
  await enter(a.page, session.sessionId);
  await enter(b.page, session.sessionId);
  await enter(c.page, businessSession.sessionId);
  await until('colleague presence', () => a.page.locator('.session-presence').innerText(),
    value => value.includes(colleague.displayName));
  const search = a.page.locator('#participant-search');
  await a.page.locator(row + ' input').focus();
  await a.page.keyboard.press('Space');
  assert.ok(await a.page.locator(row + ' input').isChecked());
  await search.fill('p46-no-such-fixture');
  await a.page.locator(row).waitFor({ state: 'hidden' });
  assert.match(await a.page.locator('.participant-selection').innerText(), /1 geselecteerd/);
  await search.fill('');
  assert.ok(await a.page.locator(row + ' input').isChecked());
  await b.page.locator('#participant-search').fill(chosen.student.studentNumber);
  await b.page.locator(row).waitFor();
  await inspectLayout(a.page, 'S03 Technology roster');
  await inspectLayout(b.page, 'S03 colleague filtered roster');
  await inspectLayout(c.page, 'S03 independent domain');
  const unrelated = { reads: c.stats.reads.length, changes: c.stats.changes.length };
  const related = { reads: b.stats.reads.length, changes: b.stats.changes.length };

  const assign = a.page.locator('[data-action=assign]');
  await assign.focus();
  await a.page.keyboard.press('Enter');
  const candidate = a.page.locator('#assignment-assessor option[value]:not([value=""])').first();
  const assessorId = await candidate.getAttribute('value');
  await a.page.selectOption('#assignment-assessor', assessorId);
  const initial = await submit(a.page, '/api/assignments', { participationId: pid, assessorId, expectedRevision: 0 });
  await until('scoped session update and roster refetch', () => ({
    hints: b.stats.changes.slice(related.changes), reads: b.stats.reads.slice(related.reads),
  }), value => value.hints.some(hint => hint.sessionIds?.includes(session.sessionId)) &&
    value.reads.includes(rosterPath(session.sessionId)));
  assert.equal(await b.page.inputValue('#participant-search'), chosen.student.studentNumber);
  assert.equal(c.stats.changes.length, unrelated.changes);
  assert.equal(c.stats.reads.length, unrelated.reads);
  report.scopedUpdate = { sameDomainHints: b.stats.changes.length - related.changes,
    sameDomainRosterGets: b.stats.reads.slice(related.reads).filter(path => path === rosterPath(session.sessionId)).length,
    otherDomainHints: 0, otherDomainApiGets: 0, inputPreserved: true };

  await a.page.getByRole('button', { name: /Terug/ }).first().click();
  const details = a.page.locator(row).getByRole('button', { name: 'Details', exact: true });
  await details.click();
  await a.page.locator('.details-current').waitFor();
  await a.page.reload();
  await a.page.locator('.participants').waitFor();
  await details.click();
  await a.page.locator('.details-current').waitFor();
  const change = a.page.getByRole('button', { name: 'Beoordelaar wijzigen', exact: true });
  await change.click();
  const cancel = a.page.getByRole('button', { name: 'Annuleren', exact: true });
  assert.equal(await cancel.evaluate(element => element === document.activeElement), true);
  await a.page.keyboard.press('Escape');
  await a.page.locator('dialog[open]').waitFor({ state: 'hidden' });
  assert.equal(await change.evaluate(element => element === document.activeElement), true);

  let latest = initial;
  const reasons = [];
  for (const [index, kind] of ['replace', 'correct', 'terminate'].entries()) {
    await a.page.setViewportSize(views[index]);
    const terminating = kind === 'terminate';
    await a.page.getByRole('button', { name: terminating ? 'Beëindigen' : 'Beoordelaar wijzigen', exact: true }).click();
    const dialog = a.page.locator('dialog[open]');
    const submitButton = dialog.locator('[type=submit]');
    assert.equal(await submitButton.innerText(), terminating ? 'Toewijzing beëindigen' : 'Beoordelaar wijzigen');
    const item = { participationId: pid, expectedActiveAssignmentId: latest.assignmentId,
      expectedRevision: latest.currentRevision, reason: 'POC-46 Chromium ' + kind };
    reasons.push(item.reason);
    if (!terminating) {
      await dialog.getByRole('radio', { name: kind === 'replace' ? /Vervanging/ : /Correctie/ }).check();
      item.kind = kind;
      item.replacementAssessorId = await dialog.locator('#change-assessor option[value]:not([value=""])').first().getAttribute('value');
      await dialog.locator('#change-assessor').selectOption(item.replacementAssessorId);
    }
    assert.equal(await submitButton.isDisabled(), true, 'A reason is required');
    await dialog.getByLabel('Toelichting').fill(item.reason);
    await inspectLayout(a.page, kind + ' dialog');
    await a.page.screenshot({ path: resolve(evidence, 'browser-' + kind + '.png') });
    latest = await submit(a.page, terminating ? '/api/assignments/terminate' : '/api/assignments/replace', item);
    await a.page.getByRole('button', { name: 'Terug naar deelname' }).click();
    await a.page.locator('.details-current').waitFor();
  }
  assert.match(await a.page.locator('.details-assessor').innerText(), /Geen beoordelaar toegewezen/);
  await a.page.locator('.details-history summary').click();
  await a.page.locator('.details-audit summary').click();
  const audit = a.page.locator('.details-audit tbody');
  for (const label of ['Toegewezen', 'Vervangen', 'Gecorrigeerd', 'Beëindigd', ...reasons]) assert.ok((await audit.innerText()).includes(label));
  const history = await get(detail + '/history', tech);
  assert.equal(history.revision, 4);
  assert.equal(history.assignments.length, 3);
  assert.equal(history.audit.length, 4);
  const chronological = history.assignments.toSorted((left, right) => Date.parse(left.startedAt) - Date.parse(right.startedAt));
  for (let index = 0; index < chronological.length - 1; index++) assert.equal(chronological[index].endedAt, chronological[index + 1].startedAt);
  for (const entry of history.audit) {
    assert.equal(entry.actor.displayName, tech.displayName);
    assert.ok(Date.parse(entry.occurredAt) >= Date.parse(report.startedAt) - 2000);
    assert.ok(Date.parse(entry.occurredAt) <= Date.now() + 2000);
  }
  report.history = history;
  await a.page.screenshot({ path: resolve(evidence, 'browser-history.png') });
  await a.page.getByRole('button', { name: 'Terug naar deelnemers' }).click();
  await a.page.locator('.participants').waitFor();
  await until('presence before colleague leaves', () => a.page.locator('.session-presence').innerText(),
    value => value.includes(colleague.displayName));
  await b.page.click('[data-page="beoordelaars"]');
  await b.page.locator('.assessors tbody tr').first().waitFor();
  await until('colleague leaves presence', async () => await a.page.locator('.session-presence').count() === 0
    ? '' : a.page.locator('.session-presence').innerText(), value => !value.includes(colleague.displayName));
  const assessorOverview = (await get('/api/assessors', colleague)).items;
  const overviewRow = b.page.locator('.assessors tbody tr').first();
  const employee = await overviewRow.locator('td').first().innerText();
  const overviewAssessor = assessorOverview.find(person => person.employeeNumber === employee);
  assert.ok(overviewAssessor);
  const assessorSearch = b.page.getByPlaceholder('Naam of personeelsnummer');
  await assessorSearch.fill(employee);
  await assessorSearch.press('Enter');
  await until('one assessor result', () => b.page.locator('.assessors tbody tr[data-assessor-id]').count(), value => value === 1);
  assert.equal(await overviewRow.locator('td').last().innerText(), String(overviewAssessor.activeAssignmentCount));
  await b.page.getByRole('button', { name: 'Actieve toewijzingen' }).click();
  assert.ok(await b.page.locator('th[aria-sort]').count());
  const qualifications = overviewRow.locator('summary');
  if (await qualifications.count()) await qualifications.click();
  const qualificationFilter = b.page.getByLabel('Bevoegd voor');
  const option = await qualificationFilter.locator('option[value]:not([value=""])').first().getAttribute('value');
  await qualificationFilter.selectOption(option);
  assert.equal(await overviewRow.locator('td').first().innerText(), employee);
  await b.page.getByRole('button', { name: 'Wissen', exact: true }).click();

  const openRows = (await get(rosterPath(session.sessionId), tech)).items.filter(item => item.availableActions.includes('assign'));
  const [competing, spare] = openRows;
  assert.ok(competing && spare);
  for (const item of [competing, spare]) await a.page.locator(rowSelector(item.participationId) + ' input').check();
  await a.page.locator('[data-action=assign]').click();
  await a.page.locator('.bulk-assessors input').first().check();
  const proposal = a.page.locator('dialog[open]');
  const chosenControl = proposal.locator('.bulk-assessors .is-selected .bulk-quantity-value').first();
  await until('two proposed assignments', () => chosenControl.innerText(), value => value === '2');
  const presenceStart = a.stats.reads.length;
  await enter(b.page, session.sessionId);
  await until('colleague in open proposal', () => proposal.locator('.session-presence').innerText(),
    value => value.includes(colleague.displayName));
  assert.equal(await chosenControl.innerText(), '2');
  assert.equal(a.stats.reads.length, presenceStart);
  await b.page.locator(rowSelector(competing.participationId) + ' input').check();
  await b.page.locator('[data-action=assign]').click();
  const pick = await b.page.locator('#assignment-assessor option[value]:not([value=""])').first().getAttribute('value');
  await b.page.selectOption('#assignment-assessor', pick);
  await submit(b.page, '/api/assignments',
    { participationId: competing.participationId, assessorId: pick, expectedRevision: competing.revision });
  const review = proposal.locator('.review-change');
  await review.waitFor();
  assert.equal(await review.isChecked(), false);
  assert.equal(await proposal.locator('[type=submit]').isDisabled(), true);
  assert.equal(await proposal.locator('.bulk-roster .disclosure-label').innerText(), '1 geselecteerde deelnemer');
  report.proposal = { startingRows: 2, rowsAfterCompetingWrite: 1, presenceOnlyApiGets: 0, reviewRequired: true };
  await proposal.getByRole('button', { name: 'Annuleren' }).click();
  for (const stats of report.network) {
    assert.deepEqual(stats.exceptions, []);
    assert.deepEqual(stats.consoleErrors, []);
    assert.deepEqual(stats.errorResponses, []);
    assert.ok(stats.failures.every(([, failure]) => failure === 'net::ERR_ABORTED'), JSON.stringify(stats.failures));
  }
  console.log('PASS browser S04/S05/S07 writes, S08 results, S06 history, three viewports and scoped SignalR.');
} finally {
  report.finishedAt = new Date().toISOString();
  writeFileSync(resolve(evidence, 'browser-lifecycle.json'), JSON.stringify(report, null, 2) + '\n');
  await browser.close();
}
