// LIVE_ASSESSORS=1 node tools/validate_live_browser.mjs (fresh broker, see docs/demo/README.md).
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { validOverview } from '../src/AssessorAssignment.Api/wwwroot/js/assessors.js';

const route = '**/api/assessors*';
const row = id => '.assessors tr[data-assessor-id="' + id + '"]';
const request = response => new URL(response.url()).pathname === '/api/assessors';
const overview = page => page.locator('.assessors tbody tr');
const open = async page => {
  const response = page.waitForResponse(request);
  await page.click('[data-page=beoordelaars]');
  await overview(page).first().waitFor();
  return (await response).json();
};
const counts = page => overview(page).evaluateAll(rows =>
  Object.fromEntries(rows.map(r => [r.dataset.assessorId, Number(r.lastChild.textContent)])));
const shot = async (page, output, width, height) => {
  await page.setViewportSize({ width, height });
  assert.ok(await page.evaluate(() => [...document.querySelectorAll('html,.session-scroll')].every(e => e.scrollWidth <= e.clientWidth)));
  await page.screenshot({ path: join(output, 'assessors-' + width + '.png') });
};

export async function validateAssessors({ A, B, C, api, session, rows, reads, assessor, mutate, wait, reset, schema, output }) {
  const page = A.page;
  const filter = '#assessor-assessment';
  const search = '#assessor-search';
  const sort = '.assessors th:last-child button';
  const clear = '.assessors [type=reset]';
  const metrics = () => {
    const offset = [assessor, api].map(host => host.child.log.length);
    const start = reads.length;
    return () => ({
      student: reads.length - start,
      assessor: (assessor.child.log.slice(offset[0]).match(/Executing endpoint 'HTTP:/g) ?? []).length,
      sql: (api.child.log.slice(offset[1]).match(/Executed DbCommand/g) ?? []).length,
      overviewSelects: (api.child.log.slice(offset[1]).replaceAll('`', '')
        .match(/SELECT \w+\.AssessorId, \w+\.ParticipationId\s+FROM Assignments/g) ?? []).length,
      browserGets: [A, B, C].map(test => test.stats.reads.length),
      notifications: [A, B, C].map(test => test.stats.changes.length),
    });
  };
  reset();
  const initial = metrics();
  const started = Date.now();
  const data = await open(page);
  const initialMs = Date.now() - started;
  assert.ok(validOverview(data));
  assert.deepEqual(A.stats.reads, ['/api/assessors']);
  console.log('Initial overview', { initialMs, ...initial() });
  const business = await open(C.page);
  assert.ok(business.items.every(p => !data.items.some(a => a.assessorId === p.assessorId)));
  await page.locator('.assessors summary').first().focus();
  await page.keyboard.press('Enter');
  assert.equal(await page.locator('.assessors details[open] li').count(), 3);
  assert.equal(await page.evaluate(() => getComputedStyle(document.activeElement).outlineStyle), 'solid');
  await shot(page, output, 1366, 768);
  await page.keyboard.press('Enter');

  const [person, , third] = data.items;
  await page.setViewportSize({ width: 1366, height: 360 });
  const first = page.locator(row(person.assessorId) + ' summary');
  await first.focus();
  const scrollY = await page.evaluate(() => { window.scrollTo(0, 100); return window.scrollY; });
  assert.ok(scrollY > 0);
  const id = third.assessorId;
  const staff = 'assessors/' + id;
  const profile = page.locator(row(id));
  const qualify = (a, enabled) => mutate(assessor, staff + '/qualifications/' + a.assessmentId, enabled);
  assert.equal(third.qualifiedAssessments.length, 2);
  reset();
  await mutate(assessor, staff + '/name', { firstName: 'Gewijzigd' });
  await profile.filter({ hasText: 'Gewijzigd' }).waitFor();
  assert.equal(await page.evaluate(() => window.scrollY), scrollY);
  assert.ok(await first.evaluate(el => el === document.activeElement));
  await page.setViewportSize({ width: 1366, height: 768 });
  await mutate(assessor, staff + '/name', { firstName: 'Assessor' });
  await profile.filter({ hasText: third.displayName }).waitFor();
  const [one, two] = third.qualifiedAssessments;
  await qualify(one, false);
  await profile.locator('details').waitFor({ state: 'detached' });
  assert.ok((await profile.innerText()).includes(two.name));
  await qualify(two, false);
  await profile.waitFor({ state: 'detached' });
  await qualify(one, true);
  await profile.waitFor();
  await qualify(two, true);
  await profile.locator('details').waitFor();
  await mutate(assessor, staff + '/certification', false);
  await profile.waitFor({ state: 'detached' });
  await mutate(assessor, staff + '/certification', true);
  await profile.waitFor();
  assert.equal(C.stats.reads.length, 0);
  console.log('PASS profile, individual and last qualification, certification, restoration and scope');

  const group = B.page;
  await group.click('.session-row-link[href="#toetsmomenten/' + session.sessionId + '"]');
  await group.waitForSelector('#assign-remaining');
  await group.click('#assign-remaining');
  const choices = group.locator('.bulk-assessors input');
  await choices.nth(0).check();
  await choices.nth(1).check();
  const selected = await choices.evaluateAll(inputs => inputs.filter(i => i.checked).map(i => i.value));
  assert.equal(selected.length, 2);
  await page.fill(search, 'EMP-00');
  const searched = page.waitForResponse(request);
  await page.press(search, 'Enter');
  assert.equal(new URL((await searched).url()).searchParams.get('q'), 'EMP-00');
  await overview(page).first().waitFor();
  const assessmentCode = session.assessment.code.toLowerCase();
  await page.selectOption(filter, assessmentCode);
  await page.click(sort);
  await page.focus(search);
  await page.evaluate(() => {
    window.renders = 0;
    new MutationObserver(() => window.renders++).observe(document.querySelector('.assessors tbody'), { childList: true });
  });
  const posts = [];
  group.on('request', req => { if (req.method() === 'POST' && req.url().endsWith('/api/assignments')) posts.push(req); });
  reset();
  const batch = metrics();
  const response = group.waitForResponse('**/api/assignments', { timeout: 60000 });
  const submitted = Date.now();
  await group.click('dialog [type=submit]');
  assert.equal((await (await response).json()).summary.processedCount, rows.length);
  const localMs = Date.now() - submitted;
  await wait(async () => {
    const observed = await counts(page);
    return selected.every(key => observed[key] === 150);
  }, 30000);
  const visibleMs = Date.now() - submitted;
  await sleep(1800);
  const renders = await page.evaluate(() => window.renders);
  console.log('300 assignments', { localMs, visibleMs, ...batch(), posts: posts.length, renders });
  assert.equal(posts.length, 1);
  assert.ok(renders > 0 && renders < 10);
  assert.ok(A.stats.reads.length < 10 && A.stats.reads.every(path => path === '/api/assessors'));
  assert.equal(C.stats.reads.length + C.stats.changes.length, 0);
  assert.equal(await page.inputValue(search), 'EMP-00');
  assert.equal(await page.inputValue(filter), assessmentCode);
  assert.equal(await page.getAttribute('.assessors th[aria-sort]', 'aria-sort'), 'ascending');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'assessor-search');
  const db = JSON.parse(execFileSync(process.env.PYTHON || 'python',
    ['tools/test_database.py', 'assessor-counts', schema], { encoding: 'utf8', windowsHide: true }));
  assert.deepEqual(db, Object.fromEntries(selected.map(key => [key, 150])));
  const displayed = await counts(page);
  for (const [key, number] of Object.entries(displayed)) assert.equal(number, db[key] ?? 0);
  await shot(page, output, 1536, 864);
  await page.click(sort);
  assert.equal(await page.getAttribute('.assessors th[aria-sort]', 'aria-sort'), 'descending');
  await page.click(clear);
  await overview(page).first().waitFor();
  assert.equal(await page.inputValue(filter), '');
  assert.equal(await page.inputValue(search), '');
  await sleep(600);
  reset();
  const loaded = metrics();
  const read = page.waitForResponse(request);
  await page.evaluate(() => window.dispatchEvent(new Event('pageshow')));
  const full = await (await read).json();
  assert.deepEqual(full.items.map(p => p.activeAssignmentCount).sort((a, b) => a - b), [0, 150, 150]);
  console.log('One overview with 300 relations', loaded());
  await page.locator(row(person.assessorId) + ' summary').click();
  await shot(page, output, 1920, 1080);
  await checkRecovery(A, data, wait, output);
}

async function checkRecovery({ page, stats }, data, wait, output) {
  const refresh = () => page.evaluate(() => window.dispatchEvent(new Event('pageshow')));
  const ready = stats.ready;
  await page.evaluate(() => window.testSocket.close());
  await wait(() => stats.ready > ready);
  await page.waitForSelector('#live-warning', { state: 'hidden' });
  assert.equal(await page.locator('.assessors details[open]').count(), 1);
  stats.reads.length = 0;
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { value: true, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await refresh();
  await sleep(400);
  assert.equal(stats.reads.length, 0);
  await page.evaluate(() => {
    delete document.hidden;
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await wait(() => stats.reads.length === 1);
  await sleep(500);
  for (const [status, text] of [[503, 'brongegevens'], [0, 'centrale API'], [200, 'onvolledig']]) {
    await page.route(route, r => status ? r.fulfill({ status, json: { items: [], message: 'Technical failure' } }) :
      r.abort(), { times: 1 });
    await refresh();
    await page.locator('.assessors .error').filter({ hasText: text }).waitFor();
    assert.ok(!(await page.innerText('#page')).includes('Technical failure'));
    if (status === 200) await page.getByText('Opnieuw proberen').click();
    await overview(page).first().waitFor();
  }
  await page.fill('#assessor-search', 'Niemand');
  await page.press('#assessor-search', 'Enter');
  await page.getByText('Geen beoordelaars gevonden').waitFor();
  assert.ok(await page.isHidden('#live-warning'));
  await page.screenshot({ path: join(output, 'assessors-empty.png') });
  await page.click('.assessors [type=reset]');
  await overview(page).first().waitFor();
  const assessmentCode = data.items[0].qualifiedAssessments[0].code.toLowerCase();
  await page.selectOption('#assessor-assessment', assessmentCode);
  await page.fill('#assessor-search', data.items[2].employeeNumber);
  await page.press('#assessor-search', 'Enter');
  await page.getByText(/Geen overeenkomst met de gekozen toets/).waitFor();
  await page.click('.assessors [type=reset]');
  await overview(page).first().waitFor();
  await page.selectOption('#assessor-assessment', assessmentCode);
  await page.fill('#assessor-search', 'EMP-00');
  await page.click('.assessors th:last-child button');

  let release;
  const delayed = new Promise(resolve => { release = resolve; });
  await page.route(route, async r => { await delayed; await r.fulfill({ json: data }); }, { times: 1 });
  const slow = page.waitForRequest(route);
  await refresh();
  await slow;
  for (let i = 1; i < 5; i++) {
    const response = page.waitForResponse(request);
    await page.selectOption('#user', { index: i });
    if (i === 1) {
      assert.equal(await page.locator(row(data.items[0].assessorId)).count(), 0);
      release();
    }
    const scoped = await (await response).json();
    await overview(page).first().waitFor();
    assert.ok(validOverview(scoped));
    assert.deepEqual(scoped.items.map(a => a.employeeNumber), [1, 2, 3].map(n => 'EMP-' + String(i * 5 + n).padStart(4, '0')));
    assert.deepEqual(Object.keys(await counts(page)), scoped.items.map(a => a.assessorId));
    assert.equal(await page.inputValue('#assessor-assessment'), '');
    assert.equal(await page.inputValue('#assessor-search'), '');
    assert.equal(await page.innerText('[aria-sort] button'), 'Naam beoordelaar');
  }
  for (let i = 0; i < 2; i++) {
    await page.click('[data-page=toetsmomenten]');
    await page.waitForSelector('.session-overview');
    await open(page);
  }
  stats.reads.length = 0;
  await refresh();
  await sleep(750);
  assert.deepEqual(stats.reads, ['/api/assessors']);
  console.log('PASS reconnect, tab resume, unavailable source/API, invalid response, empty filters, late HTTP, five domains and navigation');
}
