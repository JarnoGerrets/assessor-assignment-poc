// Standalone Chromium probe. Run against the same example preview on both revisions.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { runPreview, waitForStable } from './browser_preview.mjs';

const demo = 'fb000000-0000-4000-8000-000000000002';
const viewport = { width: 1440, height: 900 };
const rows = '.participants tbody tr';
const baseline = process.argv.includes('--baseline');
const playwright = createRequire(import.meta.url)('playwright-core/package.json').version;
const revision = process.env.PREVIEW_SHA || process.env.GITHUB_SHA || execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
console.log({ revision, playwright, viewport, baseline });

async function extendDemo(page) {
  // Keep the 31 original attempts and assignments. Supply 269 more distinct students only in this tab.
  await page.route('**/js/example-bulk.js', route => route.fulfill({
    contentType: 'text/javascript',
    body: `
      import { bulkExample as original } from './example-bulk.js?original';
      export function bulkExample(facts) {
        const demo = original(facts);
        const id = n => 'fc000000-0000-4000-8000-' + String(n).padStart(12, '0');
        for (let n = 32; n <= 300; n++) {
          const studentId = id(n);
          demo.students.push({ studentId, studentNumber: 'DEMO-' + String(n).padStart(3, '0'),
            firstName: 'Demo', lastName: String(n) });
          demo.participations.push({ ...demo.participations[0], studentId, participationId: id(1000 + n) });
        }
        return demo;
      }`,
  }));
}

async function measure(size, { page, cdp, origin, mark }) {
  await page.setViewportSize(viewport);
  if (size === 300) await extendDemo(page);
  await page.goto(`${origin}/?adapter=examples#toetsmomenten/${demo}`);
  await page.waitForFunction(() => !!document.querySelector('.participants tbody tr button'));
  assert.equal(await page.evaluate(selector => document.querySelectorAll(selector).length, rows), size);
  assert.match(await page.evaluate(() => document.querySelector('.participant-meta').textContent), /DEMO-BULK/);
  await page.evaluate(() => { window.lists = []; });
  const samples = [];
  async function sample(round) {
    await waitForStable(page, round === 'dashboard' ? '.dashboard-metrics' : '.participants');
    await cdp('HeapProfiler.collectGarbage');
    await cdp('HeapProfiler.collectGarbage');
    const { nodes, jsEventListeners } = await cdp('Memory.getDOMCounters');
    const retained = await page.evaluate(() => window.lists.filter(ref => ref.deref()).length);
    samples.push({ size, round, retained, nodes, jsEventListeners });
    console.log(samples.at(-1));
  }
  await sample(0);
  for (let round = 1; round <= 20; round++) {
    mark(`${size} rows, round ${round}`);
    // Never return DOM handles to the test process or retain a node across evaluations.
    await page.evaluate(() => {
      const roster = document.querySelector('.participants');
      window.lists.push(new WeakRef(roster));
      roster.querySelector('tbody tr button').click();
    });
    await page.waitForFunction(() => !!document.querySelector('.participation-details .back-button'));
    await page.evaluate(() => document.querySelector('.participation-details .back-button').click());
    await page.waitForFunction(() => !!document.querySelector('.participants tbody tr button'));
    assert.equal(await page.evaluate(selector => document.querySelectorAll(selector).length, rows), size);
    assert.ok(await page.evaluate(() => document.querySelector('.participants tbody tr button') === document.activeElement));
    if (round % 10 === 0) await sample(round);
  }
  await page.evaluate(() => { window.lists.push(new WeakRef(document.querySelector('.participants'))); });
  await page.evaluate(() => document.querySelector('[data-page="dashboard"]').click());
  await page.waitForFunction(() => !!document.querySelector('.dashboard-metrics'));
  await sample('dashboard');
  assert.equal(await page.evaluate(() => window.lists.length), 21);
  assert.equal(samples.at(-1).retained, 0);
  if (!baseline) {
    for (const sample of samples.slice(1, 3)) {
      assert.equal(sample.retained, 0);
      // Allow a handful of transient browser nodes, never a new subtree or listener per turn.
      assert.ok(sample.nodes <= samples[0].nodes + 10, 'DOM nodes increased');
      assert.ok(sample.jsEventListeners <= samples[0].jsEventListeners + 1, 'Event listeners increased');
    }
  }
}

// Exercise keyboard interaction and held responses in a separate process, without GC probes.
async function behavior({ page, origin, mark }) {
  await page.setViewportSize(viewport);
  await extendDemo(page);
  await page.route('**/js/app.js', route => route.fulfill({
    contentType: 'text/javascript', body: 'export function startApp() {}',
  }), { times: 1 });
  await page.goto(`${origin}/?adapter=examples#toetsmomenten/${demo}`);
  await page.evaluate(async () => {
    const { startApp } = await import('/js/app.js?navigation');
    const { createExampleAdapter } = await import('/js/client.js');
    const examples = createExampleAdapter({ feedback: 'Failure', async fetchImpl(path, options) {
      const response = await fetch(path, options);
      if (!path.endsWith('users-response.json')) return response;
      const users = await response.json();
      const colleague = { ...users.items[0], displayName: 'Colleague', userId: 'fc000000-0000-4000-8000-000000000001' };
      users.totalCount = users.items.push(colleague);
      return Response.json(users);
    } });
    window.calls = [];
    window.app = startApp({ adapter: { ...examples, async request(path, options) {
      window.calls.push(path);
      const data = await examples.request(path, options);
      if (path.endsWith('/participations') && window.renamed) {
        const fresh = structuredClone(data);
        fresh.items[0].student.displayName = window.renamed;
        return fresh;
      }
      if (path === window.hold) {
        window.hold = null;
        // Simulate a transport delivering a late success despite cancellation.
        await new Promise(resolve => {
          window.release = () => {
            delete window.release;
            resolve();
            return options.signal.aborted;
          };
        });
      }
      return data;
    } } });
  });
  const list = page.locator(rows);
  const back = page.getByRole('button', { name: 'Terug naar deelnemers' });
  const issues = page.locator('#participant-issues');
  const search = page.locator('#participant-search');
  const assessor = page.locator('#participant-assessor');
  const status = page.locator('#participant-status');
  const count = page.locator('.participant-selection > p').first();
  mark('300 rows, visible and hidden selection');
  await list.first().waitFor();
  assert.equal(await list.count(), 300);
  await list.last().locator('input').press('Space');
  await list.first().locator('input').press('Space');
  await search.fill('DEMO-00');
  await status.selectOption('assigned');
  const [selectedAssessor] = await assessor.selectOption({ index: 1 });
  await issues.press('Space');
  const id = await list.first().getAttribute('data-participation-id');
  const detail = `/api/participations/${id}`;
  const roster = `/api/sessions/${demo}/participations`;
  await page.evaluate(() => { window.calls.length = 0; });
  for (let round = 1; round <= 20; round++) {
    mark(`Keyboard round ${round}`);
    await list.first().locator('button').press('Enter');
    await page.locator('.details-history').waitFor();
    await back.press('Enter');
    await list.first().waitFor();
    assert.ok(await list.first().locator('button').evaluate(node => node === document.activeElement));
    assert.equal(await list.first().getAttribute('data-participation-id'), id);
    assert.equal(await search.inputValue(), 'DEMO-00');
    assert.equal(await status.inputValue(), 'assigned');
    assert.equal(await assessor.inputValue(), selectedAssessor);
    assert.ok(await issues.isChecked());
    assert.ok(await list.first().locator('input').isChecked());
    assert.match(await count.textContent(), /2 geselecteerd .* 1 buiten/);
    assert.deepEqual(await page.evaluate(() => window.calls.splice(0)), [detail, detail + '/history', roster]);
  }
  await page.locator('.session-filters button[type="reset"]').click();
  assert.equal(await list.count(), 300);
  assert.ok(await list.last().locator('input').isChecked());
  await list.first().locator('input').press('Space');
  assert.equal(await count.textContent(), '1 geselecteerd');
  console.log('PASS 20 keyboard returns, all filters, visible and hidden selection, focus and one read per action');

  mark('One confirmation for the previously hidden selection');
  const last = await list.last().getAttribute('data-participation-id');
  await page.locator('[data-action="assign"]').press('Enter');
  await page.locator('#assignment-assessor').selectOption({ index: 1 });
  await page.locator('.assignment-dialog-actions .primary').press('Enter');
  await page.locator('.processing-results.result-success').waitFor();
  await back.press('Enter');
  await list.first().waitFor();
  assert.deepEqual(await page.evaluate(() => window.calls.splice(0)),
    [`/api/participations/${last}/candidates`, '/api/assignments', roster]);
  assert.equal(await list.locator('input:checked').count(), 0);
  assert.match(await list.last().textContent(), /Toegewezen/);
  console.log('PASS one assignment command and cleared selection after result return');

  const delay = path => page.evaluate(path => { window.hold = path; }, path);
  const release = async () => {
    assert.ok(await page.evaluate(() => window.release()), 'Old request was not aborted before delivery');
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => resolve())));
  };
  mark('Cancel a roster refresh on entering details');
  await delay(roster);
  await page.evaluate(() => {
    window.refresh = document.querySelector('.participants').refreshLive().catch(error => error.name);
  });
  await page.waitForFunction(() => !!window.release);
  await list.first().locator('button').click();
  await back.waitFor();
  await release();
  assert.equal(await page.evaluate(() => window.refresh), 'AbortError');
  mark('A change while returning to the list must supersede a stale snapshot');
  await delay(roster);
  await back.click();
  await page.waitForFunction(() => !!window.release);
  await page.evaluate(async () => {
    window.renamed = 'Nieuwe naam tijdens terugkeer';
    const refreshed = document.querySelector('.participation-details').refreshLive();
    window.release();
    await refreshed;
  });
  assert.match(await list.first().textContent(), /Nieuwe naam tijdens terugkeer/);
  await page.evaluate(() => { delete window.renamed; });
  mark('Late history after leaving details within the same route');
  await delay(detail + '/history');
  await list.first().locator('button').click();
  await page.waitForFunction(() => !!window.release);
  await back.click();
  await list.nth(1).locator('button').click();
  await page.locator('.details-history').waitFor();
  const identity = await page.locator('.details-student-meta').textContent();
  await release();
  assert.equal(await page.locator('.details-student-meta').textContent(), identity);
  await back.click();
  for (const transition of ['route', 'colleague', 'domain']) {
    mark(`Late detail after switching ${transition}`);
    await delay(detail);
    await list.first().locator('button').click();
    await page.waitForFunction(() => !!window.release);
    if (transition === 'route') await page.locator('[data-page="dashboard"]').click();
    else await page.locator('#user').selectOption({ index: transition === 'colleague' ? 5 : 1 });
    const destination = page.locator(transition === 'route' ? '.dashboard-metrics' : '.session-overview');
    await destination.waitFor();
    const before = await destination.textContent();
    await release();
    assert.equal(await destination.textContent(), before);
    assert.equal(await page.locator('.participation-details, .participants').count(), 0);
    assert.equal(await page.evaluate(() => window.app.context.selections.size), 0);
    if (transition !== 'domain') await page.evaluate(id => { location.hash = 'toetsmomenten/' + id; }, demo);
  }
  console.log('PASS late roster, details and history after changing screen, route, user and domain');
}

if (process.argv.includes('--behavior')) {
  const { validateLiveNavigation } = await import('./validate_navigation_browser.mjs');
  await runPreview('navigation', behavior);
  await runPreview('live-navigation', suite => validateLiveNavigation(suite, extendDemo));
} else for (const size of [31, 300]) await runPreview(`memory-${size}`, suite => measure(size, suite));
