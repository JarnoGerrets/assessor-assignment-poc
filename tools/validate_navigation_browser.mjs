import assert from 'node:assert/strict';
import { installLiveFixture } from './browser_live_fixture.mjs';

const demo = 'fb000000-0000-4000-8000-000000000002';
const rows = '.participant-table tbody tr';

// Keep the HTTP client, application bootstrap and live queue. Serve the mutable
// DEMO-BULK example in this tab, capturing each roster at request time.
function fixtures(sessionId) {
  const fetchImpl = window.fetch.bind(window);
  const ready = Promise.withResolvers();
  const roster = `/api/sessions/${sessionId}/participations`;
  const test = window.test = {
    reads: 0, posts: 0,
    start: async () => {
      const { createExampleAdapter } = await import('/js/client.js');
      ready.resolve(createExampleAdapter({ fetchImpl }));
    },
    hint(kind = 'roster') { test.change({ kind, sessionIds: [sessionId] }); },
    hold() { test.holdNext = true; },
  };
  window.fetch = async (path, options) => {
    const examples = await ready.promise;
    if (path === roster) {
      test.reads++;
      if (test.unavailable) {
        test.unavailable = false;
        return Response.json({ message: 'Tijdelijke fout' }, { status: 503 });
      }
      test.list ??= await examples.request(path, options);
      const body = JSON.stringify(test.list);
      if (test.holdNext) {
        test.holdNext = false;
        const failed = await new Promise(resolve => { test.release = resolve; });
        test.aborted = options.signal.aborted;
        if (failed) return Response.json({ message: 'Tijdelijke fout' }, { status: 503 });
      }
      return { status: 200, ok: true, text: async () => body };
    }
    if (test.delayCandidates && path.startsWith('/api/sessions/' + sessionId + '/candidates?')) {
      await new Promise(resolve => { test.releaseCandidates = resolve; });
      return Response.json({ message: 'Tijdelijke fout' }, { status: 503 });
    }
    if (path === '/api/assignments') {
      test.posts++;
      const command = JSON.parse(options.body);
      // Simulate conflicts for the two rows to be handed back to the roster.
      if (test.conflicts) for (const row of command.items.slice(0, 2)) row.expectedRevision++;
      const result = await examples.request(path, { ...options, body: JSON.stringify(command) });
      test.list = await examples.request(roster, { ...options, method: 'GET' });
      return Response.json(result);
    }
    return Response.json(await examples.request(path, options));
  };
}

export async function validateLiveNavigation({ page, origin, mark }, extendDemo) {
  await installLiveFixture(page);
  await page.addInitScript(fixtures, demo);
  const open = async name => {
    mark(name);
    await page.goto(`${origin}/?case=${name}#toetsmomenten/${demo}`);
    await page.evaluate(() => test.start());
    await page.locator(rows).first().waitFor();
  };
  await selectionNotices(page, open);
  await selectionOnReturn(page, open);
  await selectionDialogs(page, open);
  await selectionFocus(page, open);
  await open('F7-delayed-candidates');
  await page.locator('#assign-remaining').press('Enter');
  const choices = page.locator('.bulk-assessors input');
  await choices.first().press('Space');
  const distribution = page.locator('.bulk-details summary');
  await distribution.press('Enter');
  const dialog = page.locator('dialog[open]');
  assert.match(await dialog.textContent(), /DEMO-006/);
  await page.evaluate(() => {
    test.list.items.splice(5, 1);
    test.list.totalCount--;
    test.list.session.enrolledParticipantCount--;
    test.list.session.missingAssignmentCount--;
    test.delayCandidates = true;
    test.hint();
  });
  await page.clock.runFor(250);
  assert.ok(await page.evaluate(() => !!test.releaseCandidates));
  if (await choices.nth(1).isEnabled()) await choices.nth(1).press('Space');
  if (await distribution.isVisible()) {
    await distribution.press('Enter');
    await page.locator('.bulk-participants select').first().waitFor();
  }
  assert.doesNotMatch(await dialog.textContent(), /Sam Bakker|DEMO-006/);
  assert.doesNotMatch(await dialog.ariaSnapshot(), /Sam Bakker|DEMO-006/);
  assert.ok(await choices.nth(1).isDisabled());
  await page.evaluate(() => test.releaseCandidates());
  await page.clock.runFor(250);
  assert.doesNotMatch(await dialog.textContent(), /Sam Bakker|DEMO-006/);
  assert.ok(await dialog.locator('[type=submit]').isDisabled());
  await page.keyboard.press('Escape');
  console.log('PASS F7 removed participant stays redacted during a slow and failed candidate read');

  await resultReturns(page, open, extendDemo);
}

async function selectionOnReturn(page, open) {
  const list = page.locator(rows);
  for (const change of ['assignment', 'withdrawal']) {
    let expected;
    for (const details of [false, true]) {
      await open(`selection-${change}-${details}`);
      await list.nth(5).locator('input').press('Space');
      await page.locator('#participant-search').fill('DEMO-001');
      if (details) {
        await list.first().locator('button').press('Enter');
        await page.locator('.participation-details .back-button').waitFor();
      }
      await page.evaluate(({ details, change }) => {
        const row = test.list.items[5];
        if (change === 'assignment') {
          row.activeAssignment = { ...test.list.items[0].activeAssignment,
            participationId: row.participationId, assignmentId: crypto.randomUUID() };
          row.availableActions = ['terminate'];
          row.revision++;
        } else {
          row.enrollmentStatus = 'withdrawn';
          row.student = null;
        }
        if (!details) test.hint();
      }, { details, change });
      if (details) await page.locator('.participation-details .back-button').press('Enter');
      await page.clock.runFor(250);
      await list.first().waitFor();
      const notice = await page.locator('.participants > .notice').textContent();
      assert.equal(await page.locator('#participant-search').inputValue(), 'DEMO-001');
      assert.ok(await page.locator('[data-action=terminate]').isDisabled(), `${change} details=${details}`);
      assert.ok(await page.locator('.clear-selection').isHidden());
      assert.match(notice, /uit de selectie gehaald/);
      if (change === 'withdrawal') assert.match(notice, /^Een deelnemer is/);
      if (details) assert.equal(notice, expected);
      expected = notice;
    }
  }
  console.log('PASS hidden selection reconciles identically on live refresh and Details return');
}

async function resultReturns(page, open, extendDemo) {
  const list = page.locator(rows);
  const search = page.locator('#participant-search');
  const back = page.getByRole('button', { name: 'Terug naar deelnemers' });
  const handoff = page.getByRole('button', { name: 'Selectie meenemen naar deelnemers' });
  const reads = () => page.evaluate(() => test.reads);
  async function begin(name, { group = false, carry = false, immediate = false, retry = false } = {}) {
    await open(name);
    await search.fill('DEMO-00');
    if (group) {
      await page.evaluate(carry => { test.conflicts = carry; }, carry);
      await page.locator('#assign-remaining').press('Enter');
      await page.locator('.bulk-assessors input').first().press('Space');
    } else {
      await list.nth(5).locator('input').press('Space');
      await page.locator('[data-action=assign]').press('Enter');
      await page.locator('#assignment-assessor').selectOption({ index: 1 });
    }
    await page.locator('.assignment-dialog-actions .primary').press('Enter');
    await page.locator('.processing-results').waitFor();
    assert.equal(await page.evaluate(() => test.posts), 1);
    if (carry) {
      const failed = page.locator('.processing-results [data-failed] input');
      assert.equal(await failed.count(), 2);
      for (const box of await failed.all()) await box.press('Space');
    }
    // Let the result screen perform its own initial transfer check first.
    if (!immediate) await page.clock.runFor(3000);
    if (retry) {
      await page.evaluate(() => { test.unavailable = true; test.hint(); });
      await page.clock.runFor(250);
      assert.match(await page.locator('#live-warning').innerText(), /Brongegevens/);
    }
    const prior = await reads();
    await page.evaluate(() => test.hold());
    await (carry ? handoff : back).press('Enter');
    assert.equal(await reads(), prior + 1);
    return prior;
  }
  for (const group of [false, true]) {
    await open('F6-results-' + group);
    if (group) {
      await page.locator('#assign-remaining').press('Enter');
      await page.locator('.bulk-assessors input').first().press('Space');
    } else {
      await list.nth(5).locator('input').press('Space');
      await page.locator('[data-action=assign]').press('Enter');
      await page.locator('#assignment-assessor').selectOption({ index: 1 });
    }
    await page.locator('dialog [type=submit]').press('Enter');
    await page.locator('.processing-results').waitFor();
    const feedback = async failed => {
      await page.evaluate(failed => {
        for (const row of test.list.items.slice(5, 7)) {
          if (row.activeAssignment) Object.assign(row.transfer, { status: failed ? 'failed' : 'confirmed', retryAllowed: failed });
        }
        test.hint();
      }, failed);
      await page.clock.runFor(250);
    };
    await feedback(true);
    if (group) await page.locator('.transfer-tools button').first().press('Enter');
    await page.locator('[data-action=retryTransfer]').press('Enter');
    await page.keyboard.press('Tab');
    await feedback(false);
    assert.ok(await page.locator('dialog [type=submit]').isDisabled());
    await page.keyboard.press('Escape');
    await page.locator('dialog').waitFor({ state: 'detached' });
    assert.ok(await back.evaluate(button => button === document.activeElement));
    assert.equal(await page.evaluate(() => test.posts), 1);
    console.log('PASS F6 focus returns to S08 after confirmed transfer', { group });
  }
  await open('F4-details-failed-catchup');
  await list.nth(5).locator('button').press('Enter');
  await page.locator('.details-history').waitFor();
  const start = await reads();
  await page.evaluate(() => test.hold());
  await back.press('Enter');
  await page.evaluate(() => {
    test.list.items[5].student.displayName = 'Nieuwe naam na fout';
    test.unavailable = true;
    test.hint();
  });
  await page.clock.runFor(250);
  await page.evaluate(() => test.release());
  await page.clock.runFor(16000);
  assert.equal(await page.locator('#participation-title').innerText(), 'Nieuwe naam na fout');
  assert.equal(await reads(), start + 3);
  console.log('PASS F4 failed second read refreshes the surviving details once');

  const prior = await begin('F4-profile');
  await page.evaluate(() => {
    test.list.items[0].student.displayName = 'Nieuwe naam';
    test.hint();
  });
  await page.clock.runFor(250);
  await page.evaluate(() => test.hint('assignment'));
  await page.clock.runFor(250);
  await page.evaluate(() => test.release());
  await page.clock.runFor(5000);
  assert.match(await list.first().innerText(), /Nieuwe naam/);
  assert.equal(await reads(), prior + 2);
  assert.equal(await search.inputValue(), 'DEMO-00');
  assert.ok(await page.locator('.participants').evaluate(node => node === document.activeElement));
  assert.equal(await list.locator('input:checked').count(), 0);
  console.log('PASS F4 profile update during result return, two hints, one catch-up, filters and focus');

  const immediate = await begin('F4-before-transfer-check', { immediate: true });
  await page.evaluate(() => { test.list.items[0].student.displayName = 'Direct'; test.hint(); });
  await page.clock.runFor(1000);
  await page.evaluate(() => test.release());
  await page.clock.runFor(5000);
  assert.match(await list.first().innerText(), /Direct/);
  assert.equal(await reads() - immediate, 2, 'The transfer timer must not duplicate the return and catch-up');
  console.log('PASS F4 immediate return, one catch-up despite the pending transfer timer');

  const failed = await begin('F4-failed-return', { immediate: true });
  await page.clock.runFor(1000);
  await page.evaluate(() => test.release(true));
  await page.locator('.processing-results [role=alert]').filter({ hasText: 'Tijdelijke fout' }).waitFor();
  await page.clock.runFor(5000);
  assert.equal(await reads(), failed + 2, 'Resume the skipped transfer check once after failure');
  await back.press('Enter');
  await list.first().waitFor();
  assert.equal(await reads(), failed + 3);
  console.log('PASS F4 failed return resumes transfer check, next return succeeds');

  const fast = await begin('F4-prior-503-fast', { retry: true });
  await page.evaluate(() => test.release());
  await list.first().waitFor();
  const cleared = await page.locator('#live-warning').isHidden();
  await page.clock.runFor(5000);
  assert.deepEqual({ cleared, reads: await reads() - fast }, { cleared: true, reads: 1 });
  console.log('PASS F2 fast return satisfies a 503 without discarding later hints');

  const retry = await begin('F4-prior-503', { retry: true });
  await page.clock.runFor(1250);
  assert.match(await page.locator('#live-warning').innerText(), /Brongegevens/);
  await page.evaluate(() => test.release());
  await page.clock.runFor(5000);
  assert.ok(await page.locator('#live-warning').isHidden());
  assert.equal(await reads(), retry + 2, 'The successful catch-up covers the pending retry');
  console.log('PASS F4 retry during return cannot clear a prior 503 until the fresh roster succeeds');

  const before = await begin('F4-selection', { group: true, carry: true });
  await page.evaluate(() => {
    const [assigned, , , , , changed] = test.list.items;
    changed.activeAssignment = { ...assigned.activeAssignment, participationId: changed.participationId,
      assignmentId: crypto.randomUUID() };
    changed.revision++;
    changed.assignmentValidity = 'valid';
    changed.availableActions = ['replace', 'correct', 'terminate'];
    test.list.session.validAssignmentCount++;
    test.list.session.missingAssignmentCount--;
    test.hint('assignment');
  });
  await page.clock.runFor(250);
  await page.evaluate(() => { test.hold(); test.release(); });
  assert.equal(await reads(), before + 2);
  await page.evaluate(() => { test.list.items[6].student.displayName = 'Nog een wijziging'; test.hint(); });
  await page.clock.runFor(250);
  await page.evaluate(() => test.release());
  await list.first().waitFor();
  await list.nth(6).locator('input').focus();
  await page.clock.runFor(5000);
  assert.equal(await reads(), before + 3);
  assert.match(await list.nth(5).innerText(), /Amina van den Berg/);
  assert.match(await list.nth(6).innerText(), /Nog een wijziging/);
  assert.equal(await list.locator('input:checked').count(), 1);
  assert.ok(await list.nth(6).locator('input').isChecked());
  assert.ok(await list.nth(6).locator('input').evaluate(node => node === document.activeElement));
  assert.equal(await search.inputValue(), 'DEMO-00');
  console.log('PASS F4 handoff drops newly assigned, retains valid selection and focus on trailing profile read');

  await begin('F4-navigation');
  await page.locator('[data-page=dashboard]').click();
  await page.locator('.dashboard-metrics').waitFor();
  await page.evaluate(() => test.release());
  assert.equal(await page.evaluate(() => test.aborted), true);
  await page.clock.runFor(5000);
  assert.equal(await list.count(), 0);
  assert.ok(await page.locator('.dashboard-metrics').isVisible());
  console.log('PASS F4 late result return after leaving the session');

  await extendDemo(page);
  const large = await begin('F4-large', { group: true });
  assert.equal(await page.locator('.processing-results tbody tr').count(), 294);
  // The result screen normally coalesces for 2600ms. Return before the timer fires.
  await page.evaluate(() => {
    test.list.items[0].student.displayName = 'Onderweg';
    test.hint();
    test.release();
  });
  await page.clock.runFor(5000);
  assert.match(await list.first().innerText(), /Onderweg/);
  assert.equal(await reads(), large + 2);
  console.log('PASS F4 queued hint crossing 300-row result return, exactly one follow-up');
}

async function selectionNotices(page, open) {
  const list = page.locator(rows);
  const notice = page.locator('.participants > .notice[role=status]');
  const select = i => list.nth(i).locator('input').press('Space');
  const refresh = async () => {
    await page.evaluate(() => test.hint());
    await page.clock.runFor(250);
  };
  const privateData = /Sam Bakker|DEMO-006|Nieuwe profielnaam/;
  const checkRedacted = async () => {
    assert.doesNotMatch(await page.locator('body').textContent(), privateData);
    assert.doesNotMatch(await page.locator('body').ariaSnapshot(), privateData);
  };
  await open('F7-withdraw-and-redact');
  await select(5);
  await page.evaluate(() => {
    Object.assign(test.list.items[5], { enrollmentStatus: 'withdrawn', student: null, availableActions: [] });
  });
  await refresh();
  assert.equal(await list.locator('input:checked').count(), 0);
  assert.match(await notice.innerText(), /^Een deelnemer is uit de selectie gehaald/);
  await checkRedacted();
  console.log('PASS F7 withdrawal and missing profile in one refresh, neutral notice and accessible names');

  await open('F7-current-then-redacted');
  await select(5);
  await page.evaluate(() => {
    test.list.items[5].student.displayName = 'Nieuwe profielnaam';
    test.list.items[5].enrollmentStatus = 'withdrawn';
  });
  await refresh();
  assert.match(await notice.innerText(), /Nieuwe profielnaam is uit de selectie/);
  await page.evaluate(() => { test.list.items[5].student = null; });
  await refresh();
  assert.match(await notice.innerText(), /^Een deelnemer is uit de selectie gehaald/);
  await checkRedacted();
  await select(6);
  await select(7);
  await select(8);
  await page.evaluate(() => {
    for (const row of test.list.items.slice(6, 8)) row.enrollmentStatus = 'withdrawn';
  });
  await refresh();
  assert.match(await notice.innerText(), /2 deelnemers zijn uit de selectie/);
  assert.equal(await list.locator('input:checked').count(), 1);
  assert.ok(await list.nth(8).locator('input').isChecked());
  console.log('PASS F7 current name, subsequent redaction and multiple removals');
}

async function selectionFocus(page, open) {
  for (const action of ['assign', 'replace', 'terminate', 'remaining']) {
    await open('F7-focus-' + action);
    const indices = action === 'assign' ? [5] : action === 'remaining' ? [] : [0, 1];
    for (const i of indices) await page.locator(rows).nth(i).locator('input').press('Space');
    await page.locator(action === 'remaining' ? '#assign-remaining' : '[data-action=' + action + ']').press('Enter');
    await page.locator('dialog[open]').waitFor();
    await page.evaluate(indices => {
      if (!indices.length) test.list.items[5].student = null;
      for (const i of indices) Object.assign(test.list.items[i], {
        student: null, enrollmentStatus: 'withdrawn', activeAssignment: null, availableActions: []
      });
      test.hint();
    }, indices);
    await page.clock.runFor(250);
    await page.keyboard.press('Escape');
    await page.locator('dialog').waitFor({ state: 'detached' });
    assert.ok(await page.locator('#participant-search').evaluate(el => el === document.activeElement), action);
    assert.equal(await page.evaluate(() => test.posts), 0);
  }
  console.log('PASS F7 focus survives removal of assignment and change actions');
}

async function selectionDialogs(page, open) {
  for (const group of [false, true]) {
    await open(group ? 'F7-open-group' : 'F7-open-individual');
    if (group) {
      await page.locator('#assign-remaining').press('Enter');
      await page.locator('.bulk-assessors input').first().press('Space');
      await page.locator('.bulk-roster summary').press('Enter');
      await page.locator('.bulk-details summary').press('Enter');
      await page.locator('.bulk-participants select').first().waitFor();
    } else {
      await page.locator(rows).nth(5).locator('input').press('Space');
      await page.locator('[data-action=assign]').press('Enter');
      await page.locator('#assignment-assessor').selectOption({ index: 1 });
    }
    const dialog = page.locator('dialog[open]');
    const confirm = dialog.locator('.assignment-dialog-actions .primary');
    assert.match(await dialog.innerText(), /Sam Bakker/);
    assert.ok(await confirm.isEnabled());
    await page.evaluate(group => {
      test.original = structuredClone(test.list);
      if (group) test.list.items[5].student = null;
      else {
        test.list.items.splice(5, 1);
        test.list.totalCount--;
      }
      test.hint();
    }, group);
    await page.clock.runFor(250);
    assert.ok(await confirm.isDisabled());
    assert.doesNotMatch(await dialog.textContent(), /Sam Bakker|DEMO-006/);
    assert.doesNotMatch(await dialog.ariaSnapshot(), /Sam Bakker|DEMO-006/);
    await page.evaluate(() => { test.list = test.original; test.hint(); });
    await page.clock.runFor(250);
    await dialog.locator('.assignment-dialog-actions .primary:enabled').waitFor();
    assert.match(await dialog.innerText(), /Sam Bakker/);
    await page.keyboard.press('Escape');
    assert.equal(await page.evaluate(() => test.posts), 0);
    console.log('PASS F7 open assignment dialog redacted, disabled and restored', { group });
  }
}
