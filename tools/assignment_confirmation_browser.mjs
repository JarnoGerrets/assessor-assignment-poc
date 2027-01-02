import assert from 'node:assert/strict';
import { runPreview } from './browser_preview.mjs';

const demo = 'fb000000-0000-4000-8000-000000000002';

async function openDemo(page, origin, mode) {
  // Skip the default bootstrap and start the real app with a controlled client.
  await page.route('**/js/app.js', route => route.fulfill({
    contentType: 'text/javascript', body: 'export function startApp() {}',
  }), { times: 1 });
  const feedback = mode === 'transfer' ? '&feedback=Failure' : '';
  await page.goto(`${origin}/?adapter=examples&assignment-test=${mode}${feedback}#toetsmomenten/${demo}`);
  await page.evaluate(async mode => {
    const { startApp } = await import('/js/app.js?assignment-test');
    const { loadParticipants } = await import('/js/participants.js');
    window.assignmentCalls = [];
    window.regressionApp = startApp({ loadPage: async scope => {
      const { client } = scope;
      if (['search', 'replace', 'correct', 'terminate'].includes(mode)) {
        const hold = action => async items => {
          window.assignmentCalls.push(structuredClone(items));
          const result = await client[action](items);
          await new Promise(resolve => { window.completeAssignment = resolve; });
          return result;
        };
        return loadParticipants({ ...scope, client: { ...client,
          assign: hold('assign'), replace: hold('replace'), terminate: hold('terminate'),
        } });
      }

      // Give a second Demo participation the same student identity, as a resit.
      const initial = await client.getParticipations(scope.context.sessionId);
      const [first, resit] = initial.items.filter(row => row.availableActions.includes('assign'));
      window.attemptIds = [first.participationId, resit.participationId];
      return loadParticipants({ ...scope, client: { ...client,
        async getParticipations(...args) {
          const data = await client.getParticipations(...args);
          const attempt = data.items.find(row => row.participationId === resit.participationId);
          if (attempt) Object.assign(attempt, { isResit: true, student: first.student });
          if (window.reverseRoster) data.items.reverse();
          return data;
        },
        async assign(items) {
          window.assignmentCalls.push(structuredClone(items));
          // Simulate the resit failing during the original command, then allow its retry.
          const firstCall = mode !== 'transfer' && window.assignmentCalls.length === 1;
          const invalidAssessor = '00000000-0000-4000-8000-000000000001';
          const submitted = items.map(item => firstCall && item.participationId === resit.participationId ?
            { ...item, assessorId: invalidAssessor } : item);
          const outcome = await client.assign(submitted);
          const attempt = outcome.results.find(row => row.participationId === resit.participationId);
          if (attempt) attempt.student = mode === 'redacted' ? null : first.student;
          outcome.results.reverse();
          return outcome;
        },
      } });
    } });
  }, mode);
  const remaining = page.getByRole('button', { name: 'Resterende deelnemers toewijzen' });
  await remaining.waitFor();
}

function chooseAll(dialog) {
  return dialog.locator('.bulk-assessors input');
}

function snapshot(dialog) {
  return dialog.evaluate(root => ({
    selected: [...root.querySelectorAll('.bulk-assessors input:checked')].map(input => input.value),
    counts: [...root.querySelectorAll('.bulk-quantity-value')].map(span => span.textContent),
    choices: [...root.querySelectorAll('.bulk-participants select')].map(select => select.value),
    count: root.querySelector('.bulk-roster .disclosure-label').textContent,
    reset: root.querySelector('.bulk-reset').hidden,
  }));
}

const relationships = (page, selector) => page.evaluate(async ({ demo, selector }) => {
  const { items } = await window.regressionApp.client.getParticipations(demo);
  return items.filter(row => row.activeAssignment && (selector === null || selector.includes(row.participationId)))
    .map(row => [row.participationId, row.activeAssignment.assignmentId, row.revision]);
}, { demo, selector });

async function enterWithoutCommand(page, control, label) {
  assert.ok(await control.evaluate(input => input === document.activeElement), label);
  await page.keyboard.press('Enter');
  const calls = await page.evaluate(() => assignmentCalls);
  if (calls.length) {
    await page.waitForFunction(() => window.completeAssignment);
    const active = await relationships(page, null);
    assert.fail(`${label}: Enter sent ${calls.length} command(s) for ${calls[0].length} rows, ${active.length} active assignments (initially 5)`);
  }
  assert.ok(await control.evaluate(input => input === document.activeElement), label);
}

async function confirmOnce(page, confirm, activation) {
  if (activation === 'click') await confirm.click();
  else await confirm.press(activation);
  await page.waitForFunction(() => window.completeAssignment);
  assert.ok(await confirm.isDisabled());
  await page.keyboard.press('Enter');
  const { x, y, width, height } = await confirm.boundingBox();
  await page.mouse.click(x + width / 2, y + height / 2);
  const sent = await page.evaluate(() => assignmentCalls);
  assert.equal(sent.length, 1, 'one explicit command while submission is pending');
  await page.evaluate(() => completeAssignment());
  await page.getByRole('dialog').waitFor({ state: 'hidden' });
  return sent[0];
}

async function searchAndConfirm({ page, origin, mark }) {
  mark('R01 DEMO-BULK, Enter in search, explicit confirmation');
  await openDemo(page, origin, 'search');
  const before = await relationships(page, null);
  const expected = await page.evaluate(async demo => (await regressionApp.client.getParticipations(demo)).items
    .filter(row => row.availableActions.includes('assign')).map(row => row.participationId).sort(), demo);
  assert.equal(before.length, 5);
  assert.equal(expected.length, 25);
  await page.getByRole('button', { name: 'Resterende deelnemers toewijzen' }).click();
  const dialog = page.getByRole('dialog');
  const assessors = chooseAll(dialog);
  await assessors.first().check();
  await dialog.getByText('Verdeling bekijken en aanpassen', { exact: true }).click();
  const search = dialog.getByRole('searchbox', { name: 'Zoek in individuele verdeling' });
  await search.fill('DEMO-008');
  const rows = dialog.locator('.bulk-participants tbody tr');
  assert.equal(await rows.count(), 1);
  await search.press('Enter');
  const calls = await page.evaluate(() => assignmentCalls.length);
  assert.equal(calls, 0, 'client.assign calls after Enter with only DEMO-008 visible');
  assert.equal(await dialog.isVisible(), true);
  assert.equal(await search.evaluate(input => input === document.activeElement), true);
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Shift+Tab');
  await enterWithoutCommand(page, assessors.nth(3), 'S04 fourth assessor, only DEMO-008 visible');
  assert.equal(await rows.count(), 1);
  assert.equal(await assessors.nth(3).isChecked(), false);
  assert.deepEqual(await relationships(page, null), before);

  await search.clear();
  await assessors.nth(1).check();
  await dialog.locator('.bulk-increase:enabled').first().click();
  const edited = rows.filter({ hasText: 'DEMO-008' }).getByRole('combobox');
  const current = await edited.inputValue();
  const other = await edited.locator('option:not(:disabled)').evaluateAll(options =>
    options.find(option => !option.selected).value);
  await edited.selectOption(other);
  assert.notEqual(await edited.inputValue(), current);
  const manual = await snapshot(dialog);
  assert.equal(manual.reset, false);
  for (const student of ['DEMO-008', 'DEMO-018']) {
    await search.fill(student);
    assert.equal(await rows.count(), 1);
    await enterWithoutCommand(page, search, 'S04 search after manual changes');
    await assessors.first().focus();
    await enterWithoutCommand(page, assessors.first(), 'S04 selected assessor after manual changes');
    const filtered = await snapshot(dialog);
    assert.deepEqual({ ...filtered, choices: manual.choices }, manual);
    if (student === 'DEMO-008') assert.deepEqual(filtered.choices, [other]);
    await search.clear();
    assert.deepEqual(await snapshot(dialog), manual);
  }
  // Force a new distribution. Losing a quantity lock can be invisible until this point.
  await assessors.nth(2).check();
  assert.equal((await snapshot(dialog)).counts[0], manual.counts[0]);
  assert.equal(await edited.inputValue(), other);
  await search.fill('DEMO-008');
  const confirm = dialog.getByRole('button', { name: '25 deelnemers toewijzen', exact: true });
  const sent = await confirmOnce(page, confirm, 'Enter');
  assert.deepEqual(sent.map(item => item.participationId).sort(), expected);
  await page.getByRole('heading', { name: '25 van de 25 toewijzingen verwerkt' }).waitFor();
  assert.deepEqual(await relationships(page, before.map(([id]) => id)), before);
  console.log('PASS R01: 0 commands after search and checkbox Enter, 1 explicit 25-row command after repeated activation, 5 existing ID/revision pairs preserved');
}

async function changeAndConfirm({ page, origin, mark }, kind) {
  mark(`Explicit group confirmation for ${kind}`);
  await openDemo(page, origin, kind);
  const before = await relationships(page, null);
  const selected = before.slice(0, 2);
  for (const [id] of selected) await page.locator(`tr[data-participation-id="${id}"] input`).check();
  const terminate = kind === 'terminate';
  const trigger = page.getByRole('button', { name: terminate ? 'Beëindigen' : 'Beoordelaar wijzigen', exact: true });
  await trigger.click();
  const dialog = page.getByRole('dialog');
  if (terminate) await page.keyboard.press('Escape');
  else await dialog.getByRole('button', { name: 'Annuleren' }).press('Enter');
  await dialog.waitFor({ state: 'hidden' });
  assert.ok(await trigger.evaluate(button => button === document.activeElement));
  await page.keyboard.press('Enter');
  const confirm = dialog.locator('.primary');
  const reason = dialog.getByRole('textbox', { name: 'Toelichting' });
  const last = dialog.locator('.change-participations input').last();
  const radio = dialog.locator(`input[value="${kind}"]`);
  if (!terminate) {
    await radio.check();
    await dialog.getByRole('combobox').selectOption({ index: 1 });
  }
  await reason.fill('  ');
  assert.ok(await confirm.isDisabled());
  await reason.fill('Geldige reden');
  await reason.press('End');
  await reason.press('Enter');
  await page.keyboard.type('Tweede regel');
  assert.equal(await reason.inputValue(), 'Geldige reden\nTweede regel');
  assert.ok(await confirm.isEnabled());
  await page.keyboard.press('Shift+Tab');
  if (!terminate) {
    await page.keyboard.press('Shift+Tab');
    await enterWithoutCommand(page, radio, `S05 ${kind} radio`);
    await page.keyboard.press('Shift+Tab');
  }
  assert.ok(await last.isChecked());
  await enterWithoutCommand(page, last, `${terminate ? 'S07' : 'S05'} ${kind} checked participation`);
  assert.deepEqual(await relationships(page, null), before);
  await page.keyboard.press('Space');
  assert.equal(await last.isChecked(), false);
  await page.keyboard.press('Space');
  assert.equal(await last.isChecked(), true);
  if (terminate) {
    // A changed revision requires a deliberate review, even if the original snapshot then returns.
    await dialog.evaluate(async (dialog, demo) => {
      const roster = await regressionApp.client.getParticipations(demo);
      const changed = structuredClone(roster);
      changed.items.find(row => row.activeAssignment).revision++;
      await dialog.refreshLive(changed);
      await dialog.refreshLive(roster);
    }, demo);
    const review = dialog.locator('.review-change');
    assert.ok(await confirm.isDisabled());
    await review.press('Space');
    assert.ok(await confirm.isEnabled());
    await enterWithoutCommand(page, review, 'S07 reviewed revision');
    await confirm.evaluate(button => button.form.requestSubmit());
    assert.equal(await page.evaluate(() => assignmentCalls.length), 0, 'submission without a confirming button');
    await reason.evaluate(field => field.setCustomValidity('Ongeldige toelichting'));
    await confirm.click();
    assert.equal(await page.evaluate(() => assignmentCalls.length), 0, 'native input constraints must still block confirmation');
    await reason.evaluate(field => field.setCustomValidity(''));
  } else {
    await dialog.getByRole('combobox').selectOption({ index: 1 });
  }
  assert.ok(await confirm.isEnabled());
  const activation = { terminate: 'Space', replace: 'click', correct: 'Enter' }[kind];
  const sent = await confirmOnce(page, confirm, activation);
  assert.deepEqual(sent.map(item => [item.participationId, item.expectedActiveAssignmentId, item.expectedRevision]), selected);
  for (const item of sent) {
    assert.equal(item.reason, 'Geldige reden\nTweede regel');
    assert.equal(item.kind, terminate ? undefined : kind);
  }
  const after = await relationships(page, null);
  assert.deepEqual(after.filter(([id]) => !selected.some(([target]) => target === id)), before.slice(2));
  for (const [id, assignment, revision] of selected) {
    const current = after.find(([key]) => key === id);
    if (terminate) assert.equal(current, undefined);
    else {
      assert.notEqual(current[1], assignment);
      assert.equal(current[2], revision + 1);
    }
  }
  console.log(`PASS ${kind}: no implicit commands, cancellation and keyboard editing preserved, one explicit ${activation} for both selected rows`);
}

async function attempts({ page, origin, mark }, mode) {
  mark(`R04 two distinct attempts, ${mode} result`);
  await openDemo(page, origin, mode);
  const [first, resit] = await page.evaluate(() => attemptIds);
  for (const id of [first, resit]) await page.locator(`tr[data-participation-id="${id}"] input`).check();
  await page.getByRole('button', { name: 'Toewijzen', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByText('2 geselecteerde deelnemers', { exact: true }).click();
  const summary = dialog.locator('.bulk-roster li');
  assert.deepEqual(await summary.allTextContents().then(rows => rows.map(row => row.match(/Eerste poging|Herkansing/)?.[0])),
    ['Eerste poging', 'Herkansing'], 'both attempts identified in the group summary');
  const assessors = chooseAll(dialog);
  await assessors.nth(0).check();
  await assessors.nth(1).check();
  await dialog.getByText('Verdeling bekijken en aanpassen', { exact: true }).click();
  const firstChoice = dialog.getByRole('combobox', { name: /DEMO-006.*Eerste poging/ });
  const resitChoice = dialog.getByRole('combobox', { name: /DEMO-006.*Herkansing/ });
  const initial = await resitChoice.inputValue();
  const other = await resitChoice.locator('option:not(:disabled)').evaluateAll(options =>
    options.find(option => !option.selected).value);
  await resitChoice.selectOption(other);
  assert.notEqual(await resitChoice.inputValue(), initial);
  await page.evaluate(async () => {
    window.reverseRoster = true;
    await document.querySelector('.participants').refreshLive();
  });
  assert.equal(await resitChoice.inputValue(), other);
  const expectedFirst = await firstChoice.inputValue();
  await dialog.getByRole('button', { name: '2 deelnemers toewijzen', exact: true }).click();
  if (mode === 'transfer') {
    await page.getByText('Resultaten per deelnemer', { exact: true }).click();
    const choices = page.locator('.result-transfer input:visible');
    assert.equal(await choices.count(), 2);
    for (const [id, label] of [[first, 'Eerste poging'], [resit, 'Herkansing']]) {
      const box = page.locator(`tr[data-participation-id="${id}"] .result-transfer input`);
      assert.match(await box.getAttribute('aria-label'), new RegExp('DEMO-006.*' + label));
    }
    await page.getByRole('checkbox', { name: /Herkansing/ }).check();
    await page.getByRole('button', { name: 'Opnieuw aanbieden' }).click();
    assert.equal(await dialog.locator('.transfer-review li').count(), 1);
    assert.match(await dialog.locator('.transfer-review').innerText(), /DEMO-006.*Herkansing/);
    console.log('PASS R04: transfer retry distinguishes both attempts and confirms the selected resit only');
    return;
  }
  await page.getByRole('heading', { name: 'Een deel kon niet worden verwerkt' }).waitFor();
  const [sent] = await page.evaluate(() => assignmentCalls);
  assert.deepEqual(sent.map(row => Object.keys(row).sort()),
    Array.from({ length: 2 }, () => ['assessorId', 'expectedRevision', 'participationId']));
  assert.deepEqual(Object.fromEntries(sent.map(row => [row.participationId, row.assessorId])),
    { [first]: expectedFirst, [resit]: other });
  const failed = page.locator(`.processing-results tr[data-participation-id="${resit}"]`);
  await page.getByText('Overige resultaten', { exact: true }).click();
  const succeeded = page.locator(`.processing-results tr[data-participation-id="${first}"]`);
  assert.match(await succeeded.innerText(), /DEMO-006.*Eerste poging/s);
  assert.equal(await succeeded.getByRole('checkbox').count(), 0);
  if (mode === 'redacted') {
    assert.match(await failed.innerText(), /Afgeschermd/);
    assert.doesNotMatch(await failed.ariaSnapshot(), /Sam Bakker|DEMO-006|Eerste poging|Herkansing/);
    assert.equal(await failed.getByRole('checkbox').count(), 0);
    assert.equal(await page.getByRole('button', { name: /opnieuw beoordelen/ }).count(), 0);
    console.log('PASS R04: redacted result discloses no student or attempt and offers no recovery');
    return;
  }
  assert.match(await failed.innerText(), /DEMO-006.*Herkansing/s);
  const before = await relationships(page, [first]);
  assert.equal(before.length, 1);
  await failed.getByRole('checkbox', { name: /Herkansing/ }).check();
  await page.getByRole('button', { name: 'Geselecteerde deelname opnieuw beoordelen' }).click();
  assert.match(await dialog.locator('.assignment-person').innerText(), /DEMO-006.*Herkansing/s);
  const choice = dialog.getByRole('combobox', { name: /DEMO-006.*Herkansing/ });
  await choice.locator('option:nth-child(2)').waitFor({ state: 'attached' });
  await choice.selectOption({ index: 1 });
  await choice.press('Enter');
  assert.equal(await page.evaluate(() => assignmentCalls.length), 1, 'Enter on recovery select must not send a retry');
  await dialog.getByRole('button', { name: 'Beoordelaar toewijzen' }).press('Space');
  await page.getByRole('heading', { name: 'Beoordelaar succesvol toegewezen' }).waitFor();
  assert.match(await page.locator('.result-facts').innerText(), /Sam Bakker.*Herkansing/);
  assert.deepEqual(await page.evaluate(() => assignmentCalls[1].map(item => item.participationId)), [resit]);
  assert.equal(await page.evaluate(() => assignmentCalls.length), 2);
  assert.deepEqual(await relationships(page, [first]), before);
  console.log('PASS R04: attempt labels and IDs preserved, reversed response, recovery only for failed resit, successful ID/revision preserved');
}

async function concurrentConfirmation({ page, origin, mark }) {
  await page.route('**/js/app.js', route => route.fulfill({
    contentType: 'text/javascript', body: 'export function startApp() {}',
  }), { times: 1 });
  await page.goto(`${origin}/?adapter=examples&assignment-test=races`);
  for (const [kind, size] of [['assign', 1], ['replace', 1], ['correct', 1], ['replace', 2]]) {
    mark(`R01 ${kind} (${size}), second user updates the relationship, old candidates arrive last`);
    const { initial, b, c } = await page.evaluate(async ({ kind, size }) => {
      const { createClient, createExampleAdapter } = await import('/js/client.js');
      const { createContext } = await import('/js/context.js');
      const { openAssignment } = await import('/js/assign.js');
      const { openAssignmentChange } = await import('/js/change.js');
      // Both contexts operate on one example adapter, with a second employee in the same domain.
      const adapter = createExampleAdapter({ fetchImpl: async (path, options) => {
        const response = await fetch(path, options);
        if (!path.endsWith('users-response.json')) return response;
        const users = await response.json();
        users.items[1].domain = users.items[0].domain;
        return Response.json(users);
      } });
      const context = createContext();
      const other = createContext();
      const client = createClient({ context, adapter });
      const second = createClient({ context: other, adapter });
      const { items: users } = await client.getUsers();
      context.switchUser(users[0]);
      other.switchUser(users[1]);
      const sessionId = '8d727e93-6e53-5f3a-b3c8-d17fab40a6b6';
      const roster = () => client.getParticipations(sessionId);
      const rows = (await roster()).items.slice(0, size);
      const { participationId } = rows[0];
      const { items: [a, b, c] } = await client.getCandidates(participationId);
      const create = () => second.assign(rows.map(({ participationId }) =>
        ({ participationId, expectedRevision: 0, assessorId: a.assessorId })));
      const assigning = kind === 'assign';
      if (!assigning) await create();
      const before = await roster();
      const original = before.items.slice(0, size);
      const calls = [], pending = [];
      const read = method => async (id, purpose) => {
        // Obtain the real answer before delaying it. This transport ignores abort.
        const result = await client[method](id, purpose);
        if (window.holdCandidates) await new Promise(resolve => pending.push(resolve));
        return result;
      };
      const send = method => items => {
        calls.push(items);
        return client[method](items);
      };
      const trigger = document.createElement('button');
      trigger.textContent = 'Terug naar de selectie';
      document.body.replaceChildren(trigger);
      window.holdCandidates = false;
      const options = { context, trigger, session: before.session, client: { ...client,
        getCandidates: read('getCandidates'), getSessionCandidates: read('getSessionCandidates'),
        assign: send('assign'), replace: send('replace'),
      }, onResult(result) {
        window.race.processed = result?.summary.processedCount;
        return trigger;
      } };
      if (assigning) openAssignment({ ...options, participation: original[0] });
      else openAssignmentChange({ ...options, participations: original, kind: 'change' });
      const dialog = document.querySelector('dialog[open]');
      window.race = { calls, pending, trigger, dialog, before,
        async advance() {
          if (assigning) await create();
          const row = (await roster()).items[0];
          const item = { participationId, expectedRevision: row.revision, reason: 'Andere medewerker',
            expectedActiveAssignmentId: row.activeAssignment.assignmentId };
          if (assigning) await second.terminate([item]);
          else await second.replace([{ ...item, kind, replacementAssessorId: b.assessorId }]);
          const current = await roster();
          this.latest = dialog.refreshLive(current);
          return current.items[0].revision;
        },
      };
      return { initial: original[0].revision, b: b.assessorId, c: c.assessorId };
    }, { kind, size });
    const dialog = page.getByRole('dialog');
    const select = dialog.getByRole('combobox');
    const confirm = dialog.locator('.primary');
    if (kind !== 'assign') {
      await dialog.locator(`input[value="${kind}"]`).check();
      await dialog.locator('#change-reason').fill('Mijn toelichting');
    }
    await select.selectOption(b);
    assert.ok(await confirm.isEnabled());
    await page.evaluate(() => {
      window.holdCandidates = true;
      race.old = race.dialog.refreshLive(race.before);
    });
    await page.waitForFunction(() => race.pending.length === 1);
    const revision = await page.evaluate(() => race.advance());
    assert.equal(revision, 2);
    await page.waitForFunction(() => race.pending.length === 2);
    assert.ok(await confirm.isDisabled());
    assert.equal(await select.locator(`option[value="${b}"]`).count(), 0);
    const box = await confirm.boundingBox();
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await dialog.locator('.review-change').press('Enter');
    await confirm.evaluate(button => button.form.requestSubmit(button));
    assert.equal(await page.evaluate(() => race.calls.length), 0);
    await page.evaluate(async () => {
      race.pending[1]();
      await race.latest;
      race.pending[0]();
      await race.old;
    });
    assert.ok(await confirm.isDisabled());
    if (kind !== 'assign') assert.equal(await select.locator(`option[value="${b}"]`).count(), 0);
    await select.selectOption(c);
    assert.ok(await confirm.isDisabled());
    await dialog.locator('.review-change').check();
    await confirm.press('Enter');
    await dialog.waitFor({ state: 'hidden' });
    const state = await page.evaluate(() => ({
      calls: race.calls.length, revision: race.calls[0][0].expectedRevision, processed: race.processed,
      phase: race.dialog.dataset.phase, focused: document.activeElement === race.trigger,
    }));
    assert.deepEqual(state, { calls: 1, revision, processed: size, phase: 'closed', focused: true });
    console.log(`PASS R01 ${kind} (${size}) revisions ${initial} -> ${revision}, 0 stale POSTs, 1 reviewed POST, closed with focus`);
  }
}

export async function assignmentConfirmationRegressions(filter) {
  if (!filter || filter === 'r01') await runPreview('assignment-races', concurrentConfirmation);
  if (!filter || filter === 'r01') await runPreview('assignment-r01', searchAndConfirm);
  if (!filter || filter === 'changes') {
    await runPreview('assignment-changes', async harness => {
      for (const kind of ['terminate', 'replace', 'correct']) await changeAndConfirm(harness, kind);
    });
  }
  if (!filter || filter === 'r04') {
    await runPreview('assignment-r04', async harness => {
      await attempts(harness, 'mixed');
      await attempts(harness, 'redacted');
      await attempts(harness, 'transfer');
    });
  }
}
