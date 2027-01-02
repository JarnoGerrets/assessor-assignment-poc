import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { installLiveFixture } from './browser_live_fixture.mjs';
import { runPreview } from './browser_preview.mjs';

const example = async name => JSON.parse(await readFile(new URL(`../docs/examples/${name}.json`, import.meta.url)));
const users = await example('users-response');
const roster = await example('participations-response');
const history = await example('history-response');
const success = await example('termination-result');
const failure = await example('redacted-result');
// Use the snapshot immediately before termination. The first assessor is now historical.
history.audit.pop();
history.revision = 2;
const activeAssignment = history.assignments[1];
Object.assign(activeAssignment, { endedAt: null, endedBy: null, endReason: null });
const [first, second] = roster.items;
Object.assign(first, { revision: 2, activeAssignment, assignmentValidity: 'valid',
  availableActions: ['replace', 'correct', 'terminate'], transfer: await example('transfer-replaced-pending-response') });
const { participation } = await example('assignment-preserved-details-response');
Object.assign(second, { revision: 1, availableActions: ['terminate'], assignmentValidity: 'valid',
  activeAssignment: { ...participation.activeAssignment, participationId: second.participationId },
  transfer: { ...participation.transfer, participationId: second.participationId } });

function fixtures({ users, roster, history, success, failure }) {
  const discovery = Promise.withResolvers();
  const [first, second] = roster.items;
  // Capture the serialized response at request time, independent of browser stream scheduling.
  const json = data => {
    const body = JSON.stringify(data);
    return { status: 200, ok: true, text: async () => body };
  };
  const test = window.test = {
    start: discovery.resolve, first, second, roster, history, reads: 0, posts: [], listReads: 0, unavailable: 0,
    rename(name) { history.assignments[0].assessor.displayName = name; },
    transferFailed() {
      Object.assign(first.transfer, { status: 'failed', retryAllowed: true });
      first.availableActions.push('retryTransfer');
    },
    transferConfirmed() {
      Object.assign(first.transfer, { status: 'confirmed', retryAllowed: false });
      first.availableActions = first.availableActions.filter(action => action !== 'retryTransfer');
    },
    delay() {
      const { promise, resolve } = Promise.withResolvers();
      test.pending = promise;
      test.release = resolve;
    },
  };
  window.fetch = async (path, options) => {
    if (path === '/api/users') {
      await discovery.promise;
      return json(users);
    }
    if (path === `/api/sessions/${roster.session.sessionId}/participations`) {
      test.listReads++;
      if (test.unavailable > 0) {
        test.unavailable--;
        return { ...json({ message: 'Tijdelijk niet beschikbaar' }), status: 503, ok: false };
      }
      const snapshot = json(roster);
      if (test.holdRoster) {
        const pending = test.holdRoster;
        delete test.holdRoster;
        await pending;
        test.rosterAborted = options.signal.aborted;
      }
      return snapshot;
    }
    if (path.endsWith('/transfer')) return json(first.transfer);
    if (path.endsWith('/transfer/retry') && options.method === 'POST') {
      test.retries = (test.retries ?? 0) + 1;
      const retry = Promise.withResolvers();
      test.finishRetry = retry.resolve;
      await retry.promise;
      test.transferConfirmed();
      return json({ ...first.transfer, status: 'pendingPublication' });
    }
    if (path.endsWith('/history')) {
      test.reads++;
      const data = path.includes(first.participationId) ? history : {
        participationId: second.participationId, revision: second.revision, assignments: [second.activeAssignment], audit: [],
      };
      const snapshot = json(data);
      if (test.pending) {
        const pending = test.pending;
        delete test.pending;
        await pending; // Deliberately return the old snapshot even after cancellation.
        test.aborted = options.signal.aborted;
      }
      return snapshot;
    }
    if (path === '/api/assignments/terminate' && options.method === 'POST') {
      test.posts.push(JSON.parse(options.body).items);
      success.requestId = failure.requestId = options.headers.get('Idempotency-Key');
      if (first.student) return json(success);
      Object.assign(failure.results[0], { participationId: first.participationId, errorCode: 'missingSourceData',
        assignmentId: first.activeAssignment.assignmentId, currentRevision: first.revision, transfer: first.transfer });
      return json(failure);
    }
    throw new Error('Unexpected request ' + path);
  };
}

await runPreview('details', async ({ page, origin, mark }) => {
  await installLiveFixture(page);
  await page.addInitScript(fixtures, { users, roster, history, success, failure });
  const rows = page.locator('.participant-table tbody tr');
  const back = page.locator('.participation-details .back-button');
  const terminate = page.getByRole('button', { name: 'Beëindigen', exact: true });
  const submit = page.locator('.change-dialog [type=submit]');
  const reason = page.locator('#change-reason');
  const assignments = page.locator('.details-history tbody');
  const audit = page.locator('.details-audit tbody');
  const reads = () => page.evaluate(() => test.reads);
  const posts = () => page.evaluate(() => test.posts);
  const focused = async locator => assert.ok(await locator.evaluateAll(([el]) => el === document.activeElement), String(locator));
  async function open(name) {
    mark(name);
    await page.goto(`${origin}/?case=${name}#toetsmomenten/${roster.session.sessionId}`);
    await page.evaluate(() => test.start());
    await rows.first().waitFor();
  }
  async function details(index = 0) {
    await rows.nth(index).locator('button').press('Enter');
    await page.locator('.details-history').waitFor();
  }
  async function refresh(kind = 'roster') {
    await page.evaluate(kind => kind === 'reconnect' ? test.reconnect() :
      test.change({ kind, sessionIds: kind === 'assessors' ? [] : [test.roster.session.sessionId] }), kind);
    await page.clock.runFor(250);
  }
  const position = () => page.evaluate(() => [scrollY, ...Array.from(document.querySelectorAll('details[open] .session-scroll'), el => el.scrollLeft)]);
  await page.setViewportSize({ width: 520, height: 400 });
  const warning = page.locator('#live-warning');
  const title = page.locator('#participation-title');
  const requests = () => page.evaluate(() => test.listReads);
  await open('F3');
  await details();
  await page.locator('.details-history summary').press('Enter');
  const baseline = { audit: await audit.innerText(), current: await page.locator('.details-assessor').innerText() };
  // The last qualification was revoked. A later name-only event has no candidate sessions.
  await refresh('roster');
  const beforeRename = await requests();
  const beforeHistory = await reads();
  await page.evaluate(() => test.rename('Ex-beoordelaar na intrekking'));
  await refresh('assessors');
  assert.equal(await reads(), beforeHistory + 1);
  assert.equal(await requests(), beforeRename);
  assert.match(await assignments.innerText(), /Ex-beoordelaar na intrekking/);
  assert.equal(await audit.innerText(), baseline.audit);
  assert.equal(await page.locator('.details-assessor').innerText(), baseline.current);
  console.log('PASS F3 separate profile hint refreshes history only after revocation');

  const retryAction = page.locator('.participation-details [data-action=retryTransfer]');
  const offer = page.locator('dialog [type=submit]');
  async function reviewRetry(name) {
    await open('F6-' + name);
    await details();
    await page.evaluate(() => test.transferFailed());
    await refresh('source');
    await retryAction.press('Enter');
    await page.keyboard.press('Tab');
    await focused(offer);
  }
  // A native close event is queued. Reopening in the same task must retire
  // the old controls and leave the new review subscribed to changes.
  await reviewRetry('reopen');
  const controls = await retryAction.evaluate(async button => {
    const previous = document.querySelector('dialog[open]');
    const closed = new Promise(resolve => previous.addEventListener('close', resolve, { once: true }));
    previous.close();
    button.click();
    const count = document.querySelectorAll('dialog [type=submit]').length;
    await closed;
    return count;
  });
  await page.evaluate(() => test.transferConfirmed());
  await refresh();
  assert.deepEqual({ controls, disabled: await offer.isDisabled() }, { controls: 1, disabled: true });
  assert.equal(await page.evaluate(() => test.retries ?? 0), 0);
  await page.keyboard.press('Escape');
  await offer.waitFor({ state: 'detached' });
  console.log('PASS F6 synchronous reopen keeps the new review active after the old close event');

  await reviewRetry('profile');
  await page.evaluate(() => { test.first.student.displayName = 'Gewijzigde student'; });
  await refresh();
  const summary = page.locator('dialog .transfer-review');
  console.log('F6 profile', await summary.innerText(), await offer.isEnabled(),
    await page.evaluate(() => document.activeElement.tagName));
  assert.match(await summary.innerText(), /Gewijzigde student/);
  assert.equal(await title.innerText(), 'Gewijzigde student');
  assert.ok(await offer.isEnabled());
  await focused(offer);
  await page.keyboard.press('Escape');
  await focused(retryAction);
  await retryAction.press('Enter');
  await offer.press('Enter');
  await focused(page.locator('.transfer-notice'));
  await page.keyboard.press('Enter');
  await focused(page.locator('.transfer-notice'));
  assert.equal(await page.evaluate(() => test.retries), 1);
  async function visibleBack() {
    await focused(back);
    assert.ok(await back.evaluate(el => {
      const box = el.getBoundingClientRect();
      return box.top >= 0 && box.bottom <= innerHeight;
    }), 'back button must be visible when focus returns');
  }
  await page.evaluate(() => test.finishRetry());
  await visibleBack();
  assert.equal(await page.evaluate(() => test.retries), 1);
  for (const change of ['revision', 'event', 'confirmed', 'retryAllowed']) {
    await reviewRetry(change);
    await page.evaluate(change => {
      if (change === 'revision') test.first.revision++;
      if (change === 'event') test.first.transfer.eventId = crypto.randomUUID();
      if (change === 'confirmed') test.transferConfirmed();
      if (change === 'retryAllowed') test.first.transfer.retryAllowed = false;
    }, change);
    await refresh();
    assert.ok(await offer.isDisabled());
    assert.match(await page.locator('dialog .assignment-dialog-status').innerText(), /Geen herstelbare/);
    await focused(page.getByRole('button', { name: 'Annuleren' }));
    await page.keyboard.press('Escape');
    await offer.waitFor({ state: 'detached' });
    await visibleBack();
    assert.equal(await page.evaluate(() => test.retries ?? 0), 0);
  }
  console.log('PASS F6 profile and focus, revision, event, confirmed and ineligible transfers');

  for (const order of ['roster-first', 'history-first', 'in-flight']) {
    await open('F2-' + order);
    await details();
    const before = await requests();
    if (order === 'history-first') await refresh('assessors');
    await page.evaluate(() => {
      test.first.student.displayName = 'Nieuwe studentnaam';
      test.unavailable = 1;
    });
    await refresh();
    assert.match(await warning.innerText(), /Brongegevens/);
    if (order !== 'history-first') {
      await page.clock.runFor(250);
      if (order === 'in-flight') await page.evaluate(() => test.delay());
      await refresh('assessors');
    }
    const pendingWarning = await warning.innerText();
    await page.clock.runFor(5000);
    if (order === 'in-flight') await page.evaluate(() => test.release());
    const actual = { reads: await requests() - before, pendingWarning, name: await title.innerText() };
    console.log('F2 simulated', order, actual);
    assert.equal(actual.reads, 2);
    assert.match(pendingWarning, /Brongegevens/);
    assert.equal(actual.name, 'Nieuwe studentnaam');
    assert.ok(await warning.isHidden());
  }

  await open('F2-backoff');
  await details();
  const start = await requests();
  await page.evaluate(() => { test.unavailable = 4; });
  await refresh();
  for (const [index, wait] of [1000, 2000, 5000].entries()) {
    await refresh('assessors');
    // Both the original read and the retry have a 160 ms coalescing delay.
    await page.clock.runFor(wait - 400);
    assert.equal(await requests() - start, index + 1);
    await page.clock.runFor(310);
    assert.equal(await requests() - start, index + 2);
  }
  await refresh('assessors');
  await page.clock.runFor(60000);
  assert.equal(await requests() - start, 4);
  assert.match(await warning.innerText(), /Brongegevens/);
  await refresh('reconnect');
  assert.equal(await requests() - start, 5);
  assert.ok(await warning.isHidden());
  console.log('PASS F2 three bounded retries, no polling, reconnect');

  for (const kind of ['source', 'reconnect', 'route']) {
    await open('F2-' + kind);
    await details();
    const before = await requests();
    await page.evaluate(() => { test.unavailable = 1; });
    await refresh();
    if (kind === 'route') {
      await page.evaluate(() => { location.hash = '#toetsmomenten/invalid'; });
      await page.waitForFunction(() => !document.querySelector('.participation-details'));
    } else await refresh(kind);
    await page.clock.runFor(6000);
    assert.equal(await requests() - before, kind === 'route' ? 1 : 2);
    assert.ok(await warning.isHidden());
  }
  console.log('PASS F2 successful full read and navigation cancel pending retries');

  await open('R08');
  await details();
  await page.keyboard.press('Shift+Tab');
  await focused(back);
  await page.evaluate(() => { test.first.student.displayName = 'Gewijzigde naam'; });
  await refresh();
  assert.equal(await page.locator('#participation-title').innerText(), 'Gewijzigde naam');
  await focused(back);
  await page.locator('.details-history summary').press('Enter');
  await page.locator('.details-audit summary').press('Enter');
  await page.keyboard.press('Tab');
  const table = page.locator('.details-audit .session-scroll');
  await focused(table);
  await page.evaluate(() => {
    document.querySelectorAll('details .session-scroll').forEach((el, i) => { el.scrollLeft = 21 + i; });
    scrollTo(0, 360);
    test.first.student.displayName = 'Naam na verversing';
  });
  const before = await position();
  assert.deepEqual(before, [360, 21, 22]);
  await refresh();
  await focused(table);
  assert.deepEqual(await position(), before);
  console.log('PASS simulated R08 back, table focus, expanded history and audit, scroll offsets', before);

  mark('R09');
  const current = await page.locator('.details-assessor').innerText();
  const auditText = await audit.innerText();
  const initial = await reads();
  await page.evaluate(() => test.rename('Nieuw profiel'));
  await refresh();
  assert.equal(await reads(), initial + 1);
  assert.match(await assignments.innerText(), /Nieuw profiel/);
  assert.equal(await audit.innerText(), auditText);
  assert.equal(await page.locator('.details-assessor').innerText(), current);
  await focused(table);
  assert.deepEqual(await position(), before);
  await page.evaluate(() => { test.delay(); test.rename('Vertraagd profiel'); });
  await refresh();
  await page.evaluate(() => test.rename('Ingehaald na uitval'));
  await refresh('reconnect');
  await page.evaluate(() => test.release());
  assert.equal(await page.evaluate(() => test.aborted), true);
  assert.match(await assignments.innerText(), /Ingehaald na uitval/);
  assert.equal(await reads(), initial + 3);

  await page.evaluate(() => {
    test.screen = document.querySelector('.participation-details');
    test.first.transfer.status = 'awaitingFeedback';
  });
  await refresh('source');
  await page.evaluate(() => { test.first.transfer.status = 'confirmed'; });
  await refresh('source');
  assert.match(await page.locator('.result-transfer').innerText(), /Bevestigd/);
  assert.equal(await page.evaluate(() => test.screen.isConnected), true);
  assert.equal(await reads(), initial + 3);
  await focused(table);
  console.log('PASS simulated R09 former assessor, reconnect, late response, unchanged audit, two transfer hints without extra history');

  mark('R08/R09 transfer retry');
  const retry = page.getByRole('button', { name: 'Opnieuw aanbieden', exact: true });
  await page.evaluate(() => test.transferFailed());
  await refresh('source');
  await retry.focus();
  await page.evaluate(() => test.transferConfirmed());
  await refresh('source');
  await focused(back);
  assert.equal(await reads(), initial + 3);
  await page.evaluate(() => test.transferFailed());
  await refresh('source');
  await retry.press('Enter');
  await page.locator('dialog [type=submit]').press('Enter');
  assert.equal(await page.evaluate(() => typeof test.finishRetry), 'function');
  await page.evaluate(() => test.rename('Profiel tijdens herstel'));
  await refresh();
  await page.evaluate(() => test.finishRetry());
  assert.match(await assignments.innerText(), /Profiel tijdens herstel/);
  assert.equal(await reads(), initial + 4);

  await page.evaluate(() => {
    const pending = Promise.withResolvers();
    test.holdRoster = pending.promise;
    test.finishRoster = pending.resolve;
    test.rename('Profiel tijdens lijstaanvraag');
  });
  await refresh('reconnect');
  await page.evaluate(async () => {
    test.transferFailed();
    await document.querySelector('.participation-details').refreshLive();
    test.finishRoster();
  });
  assert.equal(await page.evaluate(() => test.rosterAborted), true);
  assert.match(await assignments.innerText(), /Profiel tijdens lijstaanvraag/);
  await retry.focus();
  await page.evaluate(() => {
    test.transferConfirmed();
    test.first.enrollmentStatus = 'withdrawn';
    test.first.availableActions = ['terminate'];
  });
  await refresh('source');
  await focused(back);
  console.log('PASS simulated R08/R09 retry action removed with and without screen replacement, profile hints during POST and aborted read');

  await table.focus();
  await page.evaluate(() => scrollTo(0, 360));
  await page.evaluate(() => {
    test.delay();
    test.first.revision = test.history.revision = test.first.transfer.revision = 3;
    test.first.activeAssignment = null;
    test.first.availableActions = [];
    test.history.assignments[1].endedAt = '2026-12-18T12:00:00Z';
  });
  await refresh('assignment');
  assert.equal(await assignments.count(), 0, 'old history hidden while a new revision loads');
  await page.evaluate(() => test.release());
  await focused(table);
  assert.deepEqual(await position(), before);
  await page.evaluate(() => test.rename('Andere naam'));
  await refresh('assessors');
  assert.match(await assignments.innerText(), /Andere naam/);
  await page.evaluate(async () => {
    test.rename('Handmatig geladen');
    await document.querySelector('.participation-details').refreshLive();
  });
  assert.match(await assignments.innerText(), /Handmatig geladen/);
  await page.evaluate(() => { test.history.revision--; test.rename('Onjuiste revisie'); test.delay(); });
  await refresh();
  await page.evaluate(() => test.release());
  await page.getByRole('alert').filter({ hasText: 'intussen gewijzigd' }).waitFor();
  assert.match(await assignments.innerText(), /Handmatig geladen/);
  await page.evaluate(() => { test.history.revision++; test.rename('Hersteld'); });
  await page.getByRole('button', { name: 'Opnieuw proberen' }).press('Enter');
  assert.match(await assignments.textContent(), /Hersteld/);
  await page.evaluate(() => { test.delay(); test.rename('Te laat'); test.aborted = false; });
  await refresh();
  await back.press('Enter');
  await details(1);
  await page.evaluate(() => test.release());
  assert.equal(await page.evaluate(() => test.aborted), true);
  assert.equal(await assignments.locator('tr').count(), 1);
  assert.doesNotMatch(await assignments.textContent(), /Te laat/);
  console.log('PASS simulated R09 wrong revision, retry and late history after switching participants');

  await open('return');
  await details();
  await page.evaluate(() => {
    test.holdRoster = new Promise(resolve => { test.release = resolve; });
  });
  await back.press('Enter');
  for (const name of ['Naam tijdens terugkeer', 'Naam tijdens vervolg']) {
    await page.evaluate(name => {
      if (test.holdRoster) throw new Error('Expected the previous roster read to have started');
      test.first.student.displayName = name;
      test.holdRoster = new Promise(resolve => { test.next = resolve; });
    }, name);
    await refresh();
    await page.evaluate(() => { test.release(); test.release = test.next; });
  }
  // The second reply completes navigation even while more hints arrive.
  assert.match(await rows.first().innerText(), /Naam tijdens terugkeer/);
  await page.clock.runFor(250);
  await page.evaluate(() => test.release());
  assert.match(await rows.first().innerText(), /Naam tijdens vervolg/);
  console.log('PASS simulated R05 bounded return, trailing change reaches the new list');

  await page.setViewportSize({ width: 1366, height: 768 });
  await open('R10');
  await rows.first().locator('input').press('Space');
  await rows.nth(1).locator('input').press('Space');
  await page.evaluate(() => { test.student = test.first.student; test.first.student = null; });
  await refresh();
  assert.equal(await rows.locator('input:checked').count(), 2);
  assert.match(await rows.first().innerText(), /Beëindigen niet mogelijk zonder studentprofiel/);
  assert.doesNotMatch(await rows.nth(1).innerText(), /studentprofiel/);
  assert.match(await page.locator('.participant-action-hint').innerText(), /studentprofiel.*opnieuw/);
  assert.ok(await terminate.isDisabled());
  await details();
  assert.equal(await terminate.count(), 0);
  assert.match(await page.locator('.details-current').innerText(), /studentprofiel.*opnieuw/);
  assert.deepEqual(await posts(), []);
  await page.evaluate(() => { test.first.student = test.student; });
  await refresh();
  await terminate.press('Enter');
  await reason.fill('Reden blijft staan');
  await page.evaluate(() => { test.first.student.displayName = 'Hersteld profiel'; });
  await refresh();
  await focused(reason);
  assert.equal(await reason.inputValue(), 'Reden blijft staan');
  assert.match(await page.locator('.change-participations').innerText(), /Hersteld profiel/);
  await page.keyboard.press('Escape');
  await focused(terminate);
  await page.evaluate(() => { test.first.student = null; });
  await refresh();
  await focused(back);
  await back.press('Enter');
  await page.evaluate(() => { test.first.student = test.student; });
  await refresh();
  assert.equal(await rows.locator('input:checked').count(), 2);
  await terminate.press('Enter');
  assert.equal(await page.locator('.change-participations input:checked').count(), 2);
  await reason.fill('Beide geselecteerd');
  await page.evaluate(() => { test.first.student = null; });
  await refresh();
  assert.ok(await submit.isDisabled());
  assert.match(await page.locator('.assignment-review').innerText(), /studentprofiel.*opnieuw/);
  assert.doesNotMatch(await page.locator('dialog').innerText(), /Hersteld profiel|HTTP-001/);
  await focused(reason);
  await page.evaluate(() => { test.first.student = test.student; });
  await refresh();
  assert.match(await page.locator('.assignment-review').innerText(), /studentprofiel is weer beschikbaar/);
  assert.ok(await submit.isDisabled());
  await page.locator('.change-participations input').first().press('Space');
  await page.locator('.review-change').press('Space');
  assert.equal(await page.locator('.change-participations input:checked').count(), 2);
  assert.ok(await submit.isEnabled());
  await page.keyboard.press('Escape');
  assert.deepEqual(await posts(), []);
  console.log('PASS simulated R08/R10 mixed selection, profile recovery, missing action fallback and open dialog');

  for (const status of ['completed', 'cancelled', 'missingSourceData']) {
    await open(status);
    await page.evaluate(status => {
      test.roster.session.status = status === 'missingSourceData' ? 'scheduled' : status;
      Object.assign(test.first, { enrollmentStatus: 'withdrawn', availableActions: ['terminate'], assignmentValidity: 'invalid' });
    }, status);
    await details();
    await terminate.press('Enter');
    await reason.fill('  ');
    assert.ok(await submit.isDisabled());
    await reason.fill('  Opdracht vervallen.  ');
    if (status === 'missingSourceData') await page.evaluate(() => { test.first.student = null; });
    await submit.press('Enter');
    const result = await page.locator('.processing-results').innerText();
    assert.deepEqual(await posts(), [[{ participationId: first.participationId,
      expectedActiveAssignmentId: activeAssignment.assignmentId, expectedRevision: first.revision, reason: 'Opdracht vervallen.' }]]);
    if (status === 'missingSourceData') {
      assert.match(result, /brongegevens ontbreken.*opnieuw/i);
      assert.doesNotMatch(result, /Ada Example|HTTP-001|Blair Example|Eerste poging/);
    } else assert.match(result, /succesvol beëindigd/);
    console.log('PASS simulated R10 withdrawn, mandatory reason and exact command', status);
  }
});
