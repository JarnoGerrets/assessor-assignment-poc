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
      await page.screenshot({ path: join(output, `poc27-${name}-${width}.png`) });
    };
    await open('Pending');
    await page.locator('.participant-table tbody button').first().click();
    await state('Wacht op verzending');
    await page.waitForSelector('.details-history');
    await shot('s06-pending');
    await open('Mixed');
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
  assert.deepEqual(errors, []);
} finally { await browser.close(); }
