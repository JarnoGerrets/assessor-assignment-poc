// Optional POC-27 run of validate_live_browser.mjs against the feedback-capable API.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

export async function transfers({ A, B, C, host, call, command, create, end, row, openAssign, wait, reset, largeBatch,
  central, assessor, schema, output }) {
  const consumer = await host('mocks/AssessmentConsumer', []);
  const mode = async name => assert.equal((await fetch(consumer.url + '/api/mode/' + name, { method: 'POST' })).status, 200);
  const state = async () => (await fetch(consumer.url + '/api/state')).json();
  const { page } = A;
  assert.ok(await page.evaluate(async () => (await fetch('/js/results.js')).text().then(text => text.includes('transferView'))),
    'The API must serve the POC-27 assets. Check the static web assets manifest.');
  const sessions = (await call('sessions')).items;
  const session = sessions.find(s => s.enrolledParticipantCount === 29 && s.status === 'scheduled');
  const other = sessions.find(s => s.assessment.assessmentId !== session.assessment.assessmentId && s.enrolledParticipantCount === 9);
  const link = id => '.session-row-link[href="#toetsmomenten/' + id + '"]';
  const sid = session.sessionId;
  const stats = [A, B, C].map(test => test.stats);
  const restart = async () => {
    const ready = stats.map(s => s.ready);
    await central(true);
    await wait(() => stats.every((s, i) => s.ready > ready[i]), 30000);
    await sleep(900);
  };
  await mode('Normal');
  await B.page.click(link(other.sessionId));
  await C.page.locator('.session-row-link').first().click();
  await largeBatch(session, null, async (rows, reads) => {
    await restart();
    await page.click(link(sid));
    await page.waitForSelector('#assign-remaining');
    await sleep(800);
    const requests = [];
    page.on('request', request => {
      if (new URL(request.url()).pathname.startsWith('/api/')) requests.push(request.method());
    });
    reset();
    reads.length = 0;
    const offset = assessor.child.log.length;
    const start = Date.now();
    await page.click('#assign-remaining');
    await page.locator('.bulk-assessors input').first().check();
    const response = page.waitForResponse('**/api/assignments', { timeout: 60000 });
    const submit = Date.now();
    await page.click('dialog [type=submit]');
    const result = await (await response).json();
    const local = Date.now() - submit;
    assert.equal(result.summary.processedCount, 300);
    await page.locator('.transfer-summary').filter({ hasText: '300 Bevestigd' }).waitFor({ timeout: 120000 });
    const elapsed = Date.now() - submit;
    await sleep(3200);
    const staff = assessor.child.log.slice(offset).split('\n').filter(line => line.includes("Executing endpoint 'HTTP:")).length;
    const totals = await page.locator('.result-transfer .status-label').allTextContents();
    console.log('POC27 bulk', JSON.stringify({ local, elapsed, includingSelection: elapsed + submit - start,
      localCounts: result.summary, confirmed: totals.filter(text => text === 'Bevestigd').length,
      failed: totals.filter(text => text.includes('mislukt')).length,
      silent: totals.filter(text => text.includes('uitgebleven')).length,
      frames: stats.map(s => s.changes.length), gets: stats.map(s => s.reads.length),
      browserRequests: requests.length, posts: requests.filter(m => m === 'POST').length,
      student: reads.length, assessor: staff }));
    assert.equal(totals.length, 300);
    assert.ok(totals.every(label => label === 'Bevestigd'));
    assert.equal(B.stats.reads.length + C.stats.reads.length + C.stats.changes.length, 0);
    assert.ok(A.stats.changes.length && A.stats.reads.length < 30);
    assert.equal((await state()).activeAssignments, 300);
    execFileSync(process.env.PYTHON || 'python', ['tools/test_database.py', 'verify-bulk', schema],
      { input: JSON.stringify(rows.map(r => r.participationId)), windowsHide: true });
    await page.screenshot({ path: join(output, 'poc27-bulk.png') });
    await page.click('.processing-results .back-button');
    await page.click('.participants .back-button');
  });
  process.env.AssignmentFeedback__TimeoutSeconds = '4';
  await restart();
  await page.click(link(sid));
  const roster = 'sessions/' + sid + '/participations';
  const [first, second] = (await call(roster)).items.filter(p => p.enrollmentStatus === 'enrolled');
  const id = first.participationId;
  const candidate = (await call('participations/' + id + '/candidates')).items[0].assessorId;
  const retry = '.transfer-tools button:last-child';
  const confirm = 'dialog [type=submit]';
  const history = key => call('participations/' + key + '/history');
  const transfer = key => call('participations/' + key + '/transfer');
  const confirmed = p => p.locator('.result-transfer .tone-positive').waitFor({ timeout: 20000 });
  await mode('Failure');
  await openAssign(page, id);
  await page.selectOption('#assignment-assessor', candidate);
  await page.click(confirm);
  await page.waitForSelector(retry);
  const before = await history(id);
  const rejected = await transfer(id);
  assert.equal(rejected.errorCode, 'externalProcessingFailed');
  await B.page.click('.participants .back-button');
  await B.page.click(link(sid));
  await B.page.click(row(id) + ' button');
  await B.page.waitForSelector('.details-history');
  await B.page.click('.details-history summary');
  await Promise.all([page.click(retry), B.page.click(retry)]);
  await mode('Normal');
  await B.page.click(confirm);
  await confirmed(page);
  await confirmed(B.page);
  assert.ok(await B.page.locator('.details-history').evaluate(d => d.open));
  assert.ok(await page.isDisabled(confirm));
  await page.keyboard.press('Escape');
  assert.deepEqual(await history(id), before);
  assert.equal((await transfer(id)).eventId, rejected.eventId);
  assert.equal((await state()).assignments.filter(a => a.participationId === id).length, 1);
  console.log('PASS Failure, S06 recovery, concurrent S08 dialog invalidated, history and event preserved');

  await mode('Silent');
  const [termination] = await command('/terminate', [end({ ...first, currentRevision: before.revision,
    assignmentId: before.assignments[0].assignmentId })]);
  await page.getByText('Inmiddels gewijzigd', { exact: true }).waitFor();
  await B.page.getByText('Bevestiging uitgebleven', { exact: true }).waitFor({ timeout: 20000 });
  await B.page.screenshot({ path: join(output, 'poc27-ended.png') });
  await page.screenshot({ path: join(output, 'poc27-superseded.png') });
  const ended = await history(id);
  await mode('Normal');
  await B.page.click(retry);
  await B.page.click(confirm);
  await confirmed(B.page);
  assert.deepEqual(await history(id), ended);
  assert.equal((await transfer(id)).eventId, termination.transfer.eventId);
  assert.equal((await state()).assignments.find(a => a.participationId === id).activeAssignmentId, null);
  console.log('PASS Silent, superseded S08, terminated transfer and duplicate handling');
  await mode('Failure');
  await command('', [create(second.participationId, candidate)]);
  await B.page.click('.participation-details .back-button');
  await B.page.click(row(second.participationId) + ' button');
  await B.page.waitForSelector(retry);
  await page.click('.processing-results .back-button');
  await page.click(row(second.participationId) + ' button');
  await page.waitForSelector(retry);
  await mode('Normal');
  const posts = [];
  for (const p of [page, B.page]) {
    await p.click(retry);
    await p.route('**/transfer/retry', async route => {
      posts.push(route);
      if (posts.length === 2) await Promise.all(posts.map(r => r.continue()));
    });
  }
  const responses = [page, B.page].map(p => p.waitForResponse('**/transfer/retry'));
  await Promise.all([page.click(confirm), B.page.click(confirm)]);
  assert.deepEqual((await Promise.all(responses)).map(r => r.status()).sort(), [200, 409]);
  await Promise.all([confirmed(page), confirmed(B.page)]);
  assert.equal((await state()).assignments.filter(a => a.participationId === second.participationId).length, 1);
  console.log('PASS two simultaneous browser retries, exactly one accepted');

  await page.unroute('**/transfer/retry');
  await page.click('.participation-details .back-button');
  const group = (await call(roster)).items.filter(p => p.enrollmentStatus === 'enrolled' && !p.revision)
    .slice(0, 4).map(p => p.participationId);
  await mode('Failure');
  for (const key of group) await page.check(row(key) + ' input');
  await page.click('[data-action=assign]');
  await page.locator('.bulk-assessors input').first().check();
  await page.click(confirm);
  await page.getByText('4 Verwerking mislukt', { exact: true }).waitFor({ timeout: 20000 });
  await page.click('.result-disclosure summary');
  const histories = await Promise.all(group.map(history));
  const failures = await Promise.all(group.map(transfer));
  await mode('Normal');
  const attempts = [];
  await page.route('**/transfer/retry', async route => {
    const key = new URL(route.request().url()).pathname.split('/')[3];
    attempts.push(key);
    if (key === group[1]) {
      // The server commits, then the response is lost on the way to the browser.
      assert.equal((await route.fetch()).status(), 200);
      await route.abort();
    } else if (key === group[2]) {
      await route.fulfill({ status: 503, json: { error: { message: 'Simulated outage' } } });
    } else await route.continue();
  });
  await page.getByText('Alle herstelbare selecteren').click();
  await page.uncheck(row(group[3]) + ' input');
  await page.click(retry);
  await page.click(confirm);
  await page.getByText('2 Bevestigd', { exact: true }).waitFor({ timeout: 20000 });
  assert.deepEqual(attempts.sort(), group.slice(0, 3).sort());
  assert.deepEqual(await Promise.all(group.map(history)), histories);
  const after = await Promise.all(group.map(transfer));
  assert.deepEqual(after.map(t => t.eventId), failures.map(t => t.eventId));
  assert.deepEqual(after.slice(2), failures.slice(2));
  assert.deepEqual(after.map(t => t.status), ['confirmed', 'confirmed', 'failed', 'failed']);
  assert.ok(!(await page.innerText('.processing-results')).includes('Simulated outage'));
  await page.screenshot({ path: join(output, 'poc27-partial.png'), fullPage: true });
  console.log('PASS selected group, lost response after commit, isolated 503, unselected row unchanged');
}
