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
      if (mode === 'search') {
        return loadParticipants({ ...scope, client: { ...client, async assign(items) {
          window.assignmentCalls.push(structuredClone(items));
          await new Promise(resolve => { window.completeAssignment = resolve; });
          return client.assign(items);
        } } });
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
  await confirm.focus();
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => window.completeAssignment);
  await page.keyboard.press('Enter');
  const { x, y, width, height } = await confirm.boundingBox();
  await page.mouse.click(x + width / 2, y + height / 2);
  const sent = await page.evaluate(() => assignmentCalls);
  assert.equal(sent.length, 1, 'one explicit command while submission is pending');
  assert.deepEqual(sent[0].map(item => item.participationId).sort(), expected);
  await page.evaluate(() => completeAssignment());
  await page.getByRole('heading', { name: '25 van de 25 toewijzingen verwerkt' }).waitFor();
  assert.deepEqual(await relationships(page, before.map(([id]) => id)), before);
  console.log('PASS R01: 0 commands after search Enter, 1 explicit 25-row command after repeated activation, 5 existing ID/revision pairs preserved');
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
  await dialog.getByRole('button', { name: 'Beoordelaar toewijzen' }).click();
  await page.getByRole('heading', { name: 'Beoordelaar succesvol toegewezen' }).waitFor();
  assert.match(await page.locator('.result-facts').innerText(), /Sam Bakker.*Herkansing/);
  assert.deepEqual(await page.evaluate(() => assignmentCalls[1].map(item => item.participationId)), [resit]);
  assert.deepEqual(await relationships(page, [first]), before);
  console.log('PASS R04: attempt labels and IDs preserved, reversed response, recovery only for failed resit, successful ID/revision preserved');
}

export async function assignmentConfirmationRegressions(filter) {
  if (!filter || filter === 'r01') await runPreview('assignment-r01', searchAndConfirm);
  if (!filter || filter === 'r04') {
    await runPreview('assignment-r04', async harness => {
      await attempts(harness, 'mixed');
      await attempts(harness, 'redacted');
      await attempts(harness, 'transfer');
    });
  }
}
