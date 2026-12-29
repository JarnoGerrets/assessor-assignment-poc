// node tools/validate_live_browser.mjs --transfer-issues (dedicated broker and disposable schema)
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const submit = 'dialog [type=submit]';
const retry = '.transfer-tools button:last-child';
const filter = '#participant-issues';
const footer = '.participant-table .session-footer';
const link = id => '.session-row-link[href="#toetsmomenten/' + id + '"]';
const failure = id => 'tr[data-session-id="' + id + '"] [data-reason=failed]';
const attention = '#metric-attentionSessionCount';
const visible = page => page.locator('.participant-table tbody tr');
const roster = id => 'sessions/' + id + '/participations';
const confirmed = page => page.locator('.result-transfer .tone-positive').waitFor({ timeout: 30000 });

async function capture(page, output, label) {
  for (const [width, height] of [[1366, 768], [1536, 864], [1920, 1080]]) {
    await page.setViewportSize({ width, height });
    await page.evaluate(() => window.scrollTo(0, 0));
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth &&
      [...document.querySelectorAll('.session-scroll')].every(el => el.scrollWidth <= el.clientWidth)));
    await page.screenshot({ path: join(output, 'poc40-' + label + '-' + width + '.png') });
  }
}

export async function validateTransferIssues({ A, B, C, host, stop, consumer, call, command, create, row, wait, reset, largeBatch,
  central, current, student, assessor, schema, database, mutate, output }) {
  const { page } = A;
  const mode = async name => assert.equal((await fetch(consumer.url + '/api/mode/' + name, { method: 'POST' })).status, 200);
  const state = async () => (await fetch(consumer.url + '/api/state')).json();
  const history = id => call('participations/' + id + '/history');
  const transfer = id => call('participations/' + id + '/transfer');
  const status = (id, value) => wait(async () => (await transfer(id)).status === value, 30000);
  const tests = [A, B, C];
  const restart = async seconds => {
    const ready = tests.map(t => t.stats.ready);
    await central(true, seconds);
    await wait(() => tests.every((t, i) => t.stats.ready > ready[i]), 30000);
    await sleep(1000);
  };
  const sessions = (await call('sessions')).items;
  const session = sessions.find(s => s.enrolledParticipantCount === 29 && s.status === 'scheduled');
  const other = sessions.find(s => s.enrolledParticipantCount === 9 && s.status === 'scheduled');
  const sid = session.sessionId;
  const posts = [];
  for (const test of tests) test.page.on('request', request => {
    if (request.method() === 'POST' && request.url().endsWith('/transfer/retry')) posts.push(request.postDataJSON());
  });
  const ready = B.stats.ready;
  await B.page.selectOption('#user', { index: 5 });
  await wait(() => B.stats.ready > ready);
  await B.page.click(link(other.sessionId));
  await C.page.locator('.session-row-link').first().click();
  await largeBatch(session, null, async (rows, reads) => {
    await restart();
    const id = rows[149].participationId;
    database('hold-transfer', schema, id);
    await page.click(link(sid));
    await page.waitForSelector('#assign-remaining');
    assert.equal(await visible(page).count(), 300);
    reset();
    await page.click('#assign-remaining');
    await page.locator('.bulk-assessors input').first().check();
    const result = page.waitForResponse('**/api/assignments', { timeout: 90000 });
    await page.click(submit);
    assert.equal((await (await result).json()).summary.processedCount, 300);
    await wait(async () => (await state()).activeAssignments === 299, 120000);
    await mode('Failure');
    database('release-transfer', schema, id);
    await page.locator('.transfer-summary').filter({ hasText: '299 Bevestigd' }).filter({ hasText: '1 Verwerking mislukt' })
      .waitFor({ timeout: 90000 });
    await mode('Normal');
    const before = (await call(roster(sid))).items;
    assert.equal(before.filter(p => p.activeAssignment && p.assignmentValidity === 'valid').length, 300);
    assert.equal(before.filter(p => p.transfer.status === 'confirmed').length, 299);
    const rejected = before.find(p => p.participationId === id);
    assert.equal(rejected.transfer.errorCode, 'externalProcessingFailed');
    assert.equal((await state()).failed, 1);
    console.log('S04/S08 300 valid, 299 confirmed, one rejection. Changed frames', tests.map(t => t.stats.changes.length));
    await page.click('[data-page=dashboard]');
    await page.waitForSelector(attention);
    const attentionCount = () => page.locator(attention + ' .metric-value').innerText().then(Number);
    const prior = await attentionCount();
    await page.click(attention);
    await page.waitForSelector(failure(sid));
    await capture(page, output, 'attention');
    await sleep(1000);
    reset();
    reads.length = 0;
    const sql = current().child.log.length;
    const staff = assessor.child.log.length;
    const started = Date.now();
    await page.click(failure(sid));
    await page.waitForSelector(row(id));
    const loadMs = Date.now() - started;
    assert.equal(await page.innerText(footer), '1 van 300 deelnemers');
    assert.match(await page.innerText(row(id)), /Verwerking mislukt[\s\S]*Toegewezen[\s\S]*Geldig/);
    const opening = { loadMs, browser: A.stats.reads.length, student: reads.length,
      assessor: assessor.child.log.slice(staff).split('\n').filter(l => l.includes("Executing endpoint 'HTTP:")).length,
      queries: current().child.log.slice(sql).split('Executed DbCommand').slice(1)
        .filter(q => /FROM `(Assignments|AssignmentRevisions|OutboxMessages)`/.test(q) && q.includes(' IN (')).length };
    console.log('S03 targeted', JSON.stringify(opening), reads);
    assert.deepEqual(A.stats.reads, ['/api/' + roster(sid)]);
    assert.equal(opening.queries, 3);
    assert.equal(opening.assessor, 1);
    await capture(page, output, 'one');
    await page.uncheck(filter);
    assert.equal(await visible(page).count(), 300);
    await page.fill('#participant-search', 'LIVE-');
    await page.selectOption('#participant-status', 'assigned');
    await page.selectOption('#participant-assessor', rejected.activeAssignment.assessor.assessorId);
    const filterMs = await page.evaluate(async () => {
      const start = performance.now();
      document.querySelector('#participant-issues').click();
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      return Math.round(performance.now() - start);
    });
    assert.equal(await visible(page).count(), 1);
    await page.click('.participants [type=reset]');
    await page.check(filter);
    assert.equal(A.stats.reads.length, 1);
    const audit = await history(id);
    reset();
    await page.click(row(id) + ' button');
    await page.waitForSelector('.details-history');
    await page.waitForSelector(retry);
    const details = A.stats.reads.length;
    await capture(page, output, 'details');
    await page.click(retry);
    const start = Date.now();
    await page.click(submit);
    await confirmed(page);
    const confirmMs = Date.now() - start;
    await page.click('.participation-details .back-button');
    await page.getByText('Geen overdrachtsproblemen', { exact: true }).waitFor();
    assert.equal(await page.innerText(footer), '0 van 300 deelnemers');
    assert.ok(await page.isChecked(filter));
    assert.equal(posts.length, 1);
    assert.equal(posts[0].originalEventId, rejected.transfer.eventId);
    await capture(page, output, 'resolved');
    console.log('A recovery', JSON.stringify({ filterMs, filterReads: 0, details, confirmMs, retryPosts: posts.length,
      frames: tests.map(t => t.stats.changes.length), reads: tests.map(t => t.stats.reads.length) }));
    assert.equal(B.stats.reads.length + C.stats.reads.length + C.stats.changes.length, 0);
    assert.deepEqual(await history(id), audit);
    const after = (await call(roster(sid))).items;
    assert.ok(after.every(p => p.transfer.status === 'confirmed'));
    assert.deepEqual(after.map(p => p.activeAssignment), before.map(p => p.activeAssignment));
    assert.equal((await state()).activeAssignments, 300);
    execFileSync(process.env.PYTHON || 'python', ['tools/test_database.py', 'verify-bulk', schema],
      { input: JSON.stringify(rows.map(r => r.participationId)), windowsHide: true });
    await page.click('.participant-table button');
    assert.equal(await visible(page).count(), 300);
    await page.click('[data-page=dashboard]');
    await page.waitForSelector(attention);
    assert.equal(await attentionCount(), prior - 1);
    await page.click(attention);
    await page.waitForSelector('.session-footer');
    assert.equal(await page.locator(link(sid)).count(), 0);
    if (process.env.POC40_BASELINE) {
      // Same API, same data, same browser. Only the static assets differ.
      for (const [label, assets] of [['main', process.env.POC40_BASELINE], ['branch', null]]) {
        const tab = await A.context.newPage();
        if (assets) await tab.route(/\/(js|css)\/[\w.-]+$/, route =>
          route.fulfill({ path: join(assets, new URL(route.request().url()).pathname) }));
        await tab.goto(current().url + '/#toetsmomenten');
        await tab.waitForSelector(link(sid));
        await sleep(1000);
        const requests = [];
        tab.on('request', request => { if (request.url().includes('/api/')) requests.push(request.url()); });
        const start = Date.now();
        await tab.click(link(sid));
        await tab.waitForSelector(row(id));
        assert.equal(await visible(tab).count(), 300);
        console.log(label, 'full 300 confirmed', Date.now() - start, 'ms, requests', requests.length);
        assert.equal(requests.length, 1);
        await tab.close();
      }
    }
    console.log('PASS A: event, audit, revision, 300 relationships and dashboard drill-down');
  });
  // Switch back to the real StudentPublisher for mutations and reverse links.
  await restart(12);
  await page.selectOption('#session-selection', '');
  await page.click('.session-filters [type=submit]');
  await page.click(link(other.sessionId));
  await page.check(filter);
  const items = (await call(roster(other.sessionId))).items.filter(p => p.enrollmentStatus === 'enrolled');
  const [ok, late, reject, publication, waiting, delayed] = items.map(p => p.participationId);
  const candidate = (await call('participations/' + ok + '/candidates')).items[0].assessorId;
  const assign = id => command('', [create(id, candidate)]);
  const details = async (p, id) => {
    await p.click(row(id) + ' button');
    await p.waitForSelector(retry);
  };
  await assign(ok);
  await status(ok, 'confirmed');
  await mode('Silent');
  await assign(late);
  await status(late, 'awaitingFeedback');
  await page.waitForSelector(row(late), { timeout: 30000 });
  await mode('Failure');
  await assign(reject);
  await page.waitForSelector(row(reject));
  await mode('Normal');
  database('publication-failure', schema, publication);
  await assign(publication);
  await page.waitForSelector(row(publication));
  await mode('Silent');
  await assign(waiting);
  await status(waiting, 'awaitingFeedback');
  await mode('Normal');
  await page.locator('.participant-meta').filter({ hasText: '5 van 9 toegewezen' }).waitFor();
  assert.equal((await transfer(publication)).retryAllowed, false);
  assert.deepEqual((await visible(page).evaluateAll(rows => rows.map(r => r.dataset.participationId))).sort(),
    [late, reject, publication].sort());
  await capture(page, output, 'mixed');
  await page.focus(row(publication) + ' button');
  database('release-transfer', schema, publication);
  await page.waitForSelector(row(publication), { state: 'detached', timeout: 30000 });
  assert.equal((await transfer(publication)).status, 'confirmed');
  assert.ok(await page.locator('.participant-table tbody button:focus').count());
  await page.waitForSelector(row(waiting), { timeout: 30000 });
  console.log('PASS B: three current issues, real deadline, automatic publication and focus on remaining row');

  await B.page.check(filter);
  await details(B.page, reject);
  await page.fill('#participant-search', items[2].student.studentNumber);
  await page.selectOption('#participant-status', 'assigned');
  await page.selectOption('#participant-assessor', candidate);
  await page.check(row(reject) + ' input');
  await page.focus(row(reject) + ' button');
  await B.page.click(retry);
  reset();
  const start = Date.now();
  await B.page.click(submit);
  await page.waitForSelector(row(reject), { state: 'detached', timeout: 30000 });
  const latency = Date.now() - start;
  await confirmed(B.page);
  await page.getByText('Geen deelnemers gevonden', { exact: true }).waitFor();
  assert.equal(await page.inputValue('#participant-search'), items[2].student.studentNumber);
  assert.equal(await page.inputValue('#participant-status'), 'assigned');
  assert.equal(await page.inputValue('#participant-assessor'), candidate);
  assert.ok(await page.isChecked(filter));
  assert.ok(await page.locator(filter + ':focus').count());
  assert.match(await page.innerText('.participant-selection'), /1 buiten het huidige filter/);
  assert.equal(posts.length, 2);
  assert.equal(C.stats.reads.length + C.stats.changes.length, 0);
  console.log('PASS D: remote recovery', JSON.stringify({ latency, frames: tests.map(t => t.stats.changes.length),
    reads: tests.map(t => t.stats.reads.length), retryPosts: posts.length - 1 }));

  // Supersede an unconfirmed assignment with an automatic termination during review.
  await page.click('.participants [type=reset]');
  await page.check(filter);
  await B.page.click('.participation-details .back-button');
  await details(B.page, late);
  await B.page.click(retry);
  await mode('Failure');
  await mutate(student, 'participations/' + late + '/enrollment', false);
  await page.locator(row(late)).filter({ hasText: 'Uitgetekend' }).filter({ hasText: 'Verwerking mislukt' }).waitFor({ timeout: 30000 });
  await wait(async () => !await B.page.isVisible(submit) || await B.page.isDisabled(submit));
  assert.equal(posts.length, 2);
  await B.page.keyboard.press('Escape');
  await mode('Normal');
  await page.click('[data-page=dashboard]');
  await page.click(attention);
  await page.click(failure(other.sessionId));
  await page.waitForSelector(row(late));
  assert.ok(await page.isDisabled(row(late) + ' input'));
  assert.match(await page.innerText(row(late)), /Zonder toewijzing/);
  await capture(page, output, 'ended');
  const ended = await history(late);
  const original = await transfer(late);
  assert.equal(original.revision, 2);
  assert.equal(original.retryAllowed, true);
  await details(page, late);
  await page.click(retry);
  await page.click(submit);
  await confirmed(page);
  await page.click('.participation-details .back-button');
  await page.waitForSelector(row(waiting));
  assert.equal(await page.locator(row(late)).count(), 0);
  const result = (await call('participations/' + late)).participation;
  assert.equal(result.activeAssignment, null);
  assert.equal(result.revision, original.revision);
  assert.equal(result.transfer.eventId, original.eventId);
  assert.equal(result.transfer.status, 'confirmed');
  assert.equal(posts.length, 3);
  assert.deepEqual(await history(late), ended);
  assert.equal((await state()).assignments.find(p => p.participationId === late).activeAssignmentId, null);
  console.log('PASS C: withdrawal, disabled stale review, same audit/revision/event, no reactivation');

  // Leave the next message on the broker until its deadline expires.
  await stop(consumer.child);
  await assign(delayed);
  await page.waitForSelector(row(delayed), { timeout: 30000 });
  const timeout = await transfer(delayed);
  assert.equal(timeout.status, 'unconfirmed');
  await page.fill('#participant-search', items[5].student.studentNumber);
  const previous = A.stats.ready;
  await page.evaluate(() => window.testSocket.close());
  await wait(() => A.stats.ready > previous, 30000);
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await host('mocks/AssessmentConsumer', []);
  await page.waitForSelector(row(delayed), { state: 'detached', timeout: 30000 });
  assert.equal(await page.inputValue('#participant-search'), items[5].student.studentNumber);
  assert.ok(await page.isChecked(filter));
  const feedback = await transfer(delayed);
  assert.equal(feedback.status, 'confirmed');
  assert.equal(feedback.eventId, timeout.eventId);
  assert.equal(posts.length, 3);
  console.log('PASS late consumer feedback after reconnect and visibility event, no retry');
}
