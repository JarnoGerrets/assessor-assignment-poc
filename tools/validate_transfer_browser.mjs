import assert from 'node:assert/strict';
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from '../.artifacts/live-tools/node_modules/playwright-core/index.mjs';

const executablePath = process.env.CHROME_PATH || ['C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/google-chrome', '/usr/bin/chromium'].find(existsSync);
const browser = await chromium.launch({ executablePath });
const output = '.artifacts/frontend';
mkdirSync(output, { recursive: true });
const origin = process.env.FRONTEND_URL || 'http://127.0.0.1:8765';
const errors = [];
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  page.on('pageerror', e => errors.push(e.message));
  const open = async feedback => {
    // Start each independent fixture with an empty preference, including after about:blank.
    if (page.url() === 'about:blank') await page.goto(origin + '/css/app.css');
    await page.evaluate(() => sessionStorage.removeItem('assessorAssignment.demoUserId'));
    await page.goto(`${origin}/?adapter=examples&feedback=${feedback}#toetsmomenten/fb000000-0000-4000-8000-000000000002`);
    await page.waitForSelector('.participant-table tbody');
  };
  const submit = 'dialog [type=submit]';
  const retry = '.transfer-tools button:last-child';
  const state = text => page.locator('.result-transfer .status-label').filter({ hasText: text }).first().waitFor();
  for (const [width, height] of [[1366, 768], [1536, 864], [1920, 1080]]) {
    await page.setViewportSize({ width, height });
    const shot = async name => {
      await page.evaluate(() => window.scrollTo(0, 0));
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth &&
        [...document.querySelectorAll('.session-scroll')].every(el => el.scrollWidth <= el.clientWidth)));
      await page.evaluate(() => Promise.all(document.getAnimations().map(animation => animation.finished)));
      const prefix = name.startsWith('s03') || name.startsWith('s02') ? 'poc40' : 'poc27';
      await page.screenshot({ path: join(output, `${prefix}-${name}-${width}.png`) });
    };
    await open('Pending');
    await page.locator('.participant-table tbody button').first().click();
    await state('Wacht op verzending');
    await page.waitForSelector('.details-history');
    await shot('s06-pending');
    await open('Mixed');
    const table = page.locator('.participant-table');
    const filter = page.getByRole('checkbox', { name: 'Alleen overdrachtsproblemen' });
    const rows = table.locator('tbody tr');
    const size = await rows.count();
    assert.equal(await table.locator('.participant-transfer').count(), 3);
    await shot('s03-original');
    await rows.first().locator('input').check();
    await filter.focus();
    await page.keyboard.press('Space');
    assert.equal(await rows.count(), 3);
    assert.match(await page.innerText('.participant-selection'), /1 buiten het huidige filter/);
    await page.check('#participant-select-all');
    assert.match(await page.innerText('.participant-selection'), /4 geselecteerd/);
    await page.click('.clear-selection');
    await shot('s03-mixed');
    const number = await rows.first().locator('td').nth(1).innerText();
    await page.fill('#participant-search', number);
    await page.selectOption('#participant-status', 'assigned');
    const staff = await rows.first().locator('td').nth(4).innerText();
    await page.selectOption('#participant-assessor', { label: staff });
    assert.equal(await rows.count(), 1);
    await shot('s03-combined');
    await page.fill('#participant-search', 'geen overeenkomst');
    await page.getByText('Geen deelnemers gevonden', { exact: true }).waitFor();
    assert.equal(await table.locator('.session-footer').innerText(), `0 van ${size} deelnemers`);
    await page.click('.participants [type=reset]');
    assert.equal(await rows.count(), size);
    assert.ok(!await filter.isChecked());
    await page.click('[data-page=dashboard]');
    await page.click('#metric-attentionSessionCount');
    const source = page.locator('tr[data-session-id="fb000000-0000-4000-8000-000000000002"]');
    await source.locator('.transfer-link').first().waitFor();
    await page.fill('#session-search', await source.locator('th').innerText());
    await page.click('.session-filters [type=submit]');
    await source.waitFor();
    await shot('s02-issues');
    await source.locator('[data-reason=failed]').click();
    await filter.waitFor();
    assert.ok(await filter.isChecked());
    assert.equal(await rows.count(), 3);
    await page.goBack();
    await source.waitFor();
    assert.ok(await source.locator('[data-reason=failed]:focus').count());
    assert.equal(await page.inputValue('#session-selection'), 'attention');
    assert.ok(await page.inputValue('#session-search'));
    await page.goForward();
    await filter.waitFor();
    assert.ok(await filter.isChecked());
    await page.goBack();
    await source.waitFor();
    const code = await source.locator('th').boundingBox();
    await page.mouse.click(code.x + code.width / 2, code.y + code.height / 2);
    await filter.waitFor();
    assert.ok(!await filter.isChecked());
    assert.equal(await rows.count(), size);
    await page.click('.participants .back-button');
    await source.locator('[data-reason=unconfirmed]').focus();
    await page.keyboard.press('Enter');
    await filter.waitFor();
    assert.ok(await filter.isChecked());
    await page.reload();
    await filter.waitFor();
    assert.ok(await filter.isChecked());
    assert.equal(await rows.count(), 3);
    await filter.uncheck();
    assert.equal(await rows.count(), size);
    console.log('PASS S02 drill-down, history, S03 selection, filter combinations, reload', width, height);
    for (const [index, label, name] of [[3, 'Verzending mislukt', 'publication'], [2, 'Bevestiging uitgebleven', 'silent'],
      [4, 'Wacht op bevestiging', 'waiting'], [1, 'Verwerking mislukt', 'failure']]) {
      await page.locator('.participant-table tbody button').nth(index).click();
      await state(label);
      assert.equal(await page.isVisible(retry), index === 1 || index === 2);
      await page.waitForSelector('.details-history');
      await shot('s06-' + name);
      if (index === 1) {
        await page.click('.details-history summary');
        await page.focus(retry);
        await page.keyboard.press('Enter');
        await page.waitForSelector('#transfer-title');
        await shot('s06-confirm');
        await page.keyboard.press('Escape');
        await page.click(retry);
        await page.click(submit);
        await state('Bevestigd');
        assert.ok(await page.isVisible('.details-history[open]'));
        await shot('s06-retried');
      }
      await page.click('.participation-details .back-button');
    }
    for (let i = 5; i < 10; i++) await page.locator('.participant-table tbody input').nth(i).check();
    await page.click('[data-action=assign]');
    await page.locator('.bulk-assessors input').first().check();
    await page.click(submit);
    await page.waitForSelector('.transfer-summary');
    await page.click('.result-disclosure summary');
    const boxes = page.locator('.result-transfer input:visible');
    assert.equal(await boxes.count(), 2);
    await boxes.first().check();
    await page.getByText('1 van 2 geselecteerd').waitFor();
    await page.getByText('Selectie wissen').click();
    assert.ok(await page.isDisabled(retry));
    await page.getByText('Alle herstelbare selecteren').click();
    await shot('s08-mixed');
    await page.click(retry);
    await shot('s08-review');
    await page.evaluate(() => {
      const submit = document.querySelector('dialog [type=submit]');
      submit.click();
      submit.click();
    });
    await page.getByText('3 Bevestigd', { exact: true }).waitFor();
    assert.equal(await boxes.count(), 0);
    assert.equal(await page.locator('.transfer-outcome').filter({ hasText: 'Opnieuw aangeboden.' }).count(), 2);
    await shot('s08-retried');
    await open('Silent');
    await page.locator('.participant-table tbody input').nth(6).check();
    await page.click('[data-action=assign]');
    await page.selectOption('#assignment-assessor', { index: 1 });
    await page.click(submit);
    await state('Bevestiging uitgebleven');
    await shot('s08-single');
    await page.click(retry);
    await page.click(submit);
    await state('Bevestigd');
    console.log('PASS adapter S06 and S08', width, height);
  }
  await open('Mixed');
  await page.check('#participant-issues');
  await page.selectOption('#user', { index: 1 });
  assert.equal(new URL(page.url()).hash, '#toetsmomenten');
  assert.equal(await page.locator('#participant-issues').count(), 0);

  // The example data has no rejected withdrawal on a closed session.
  // Supply that DTO at the client boundary, keeping the real roster and detail screens.
  for (const status of ['completed', 'cancelled']) {
    await page.goto('about:blank');
    await open('Mixed');
    await page.evaluate(async status => {
      const { createContext } = await import('/js/context.js');
      const { createClient, createExampleAdapter } = await import('/js/client.js');
      const { loadParticipants } = await import('/js/participants.js');
      const context = createContext('toetsmomenten');
      const adapter = createExampleAdapter({ feedback: 'Mixed' });
      const client = createClient({ context, adapter });
      context.switchUser((await client.getUsers()).items[0]);
      const sid = document.querySelector('.participant-meta').dataset.sessionId;
      context.navigate('toetsmomenten', sid);
      const snapshot = await client.getParticipations(sid);
      const session = { ...snapshot.session, status, enrolledParticipantCount: 0, validAssignmentCount: 0,
        missingAssignmentCount: 0, readiness: 'noParticipants' };
      const participation = { ...snapshot.items[1], enrollmentStatus: 'withdrawn', activeAssignment: null,
        assignmentValidity: 'notAssigned', availableActions: ['retryTransfer'] };
      const fixture = { ...client, getParticipations: async () => ({ session, items: [participation], totalCount: 1 }),
        getParticipation: async () => ({ session, participation }) };
      document.querySelector('.participants').replaceWith(await loadParticipants({ client: fixture, context,
        initialFilters: { transferIssues: true } }));
    }, status);
    assert.ok(await page.isDisabled('.participant-table tbody input'));
    assert.equal(await page.locator('#assign-remaining').count(), 0);
    await page.click('.participant-table tbody button');
    await state('Verwerking mislukt');
    assert.ok(await page.isVisible(retry));
    console.log('PASS simulated withdrawal and S06 access', status);
  }
  assert.deepEqual(errors, []);
} finally { await browser.close(); }
