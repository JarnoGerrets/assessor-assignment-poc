import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runPreview } from './browser_preview.mjs';

const example = async name => JSON.parse(await readFile(new URL(`../docs/examples/${name}-response.json`, import.meta.url)));
const users = await example('users');
const dashboard = await example('dashboard');
const roster = await example('participations');
const business = await example('business-participations');
const transfer = await example('transfer-failed');
Object.assign(roster.items[0], { revision: transfer.revision, transfer });
const sessionId = roster.session.sessionId;

// Keep the real bootstrap, router, HTTP adapter and queues. Control only the wire responses
// and SignalR messages, including the moment a stale snapshot is returned.
function fixtures({ users, dashboard, roster, business }) {
  const discovery = Promise.withResolvers();
  const pending = Promise.withResolvers();
  const test = window.test = {
    start: discovery.resolve, release: pending.resolve, dashboard, roster, reads: [], lists: [],
    hidden(value) {
      Object.defineProperty(document, 'hidden', { value, configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
    },
  };
  window.signalR = {
    LogLevel: {},
    HubConnectionBuilder: class {
      state = 'Disconnected';
      withUrl() { return this; }
      withAutomaticReconnect() { return this; }
      configureLogging() { return this; }
      build() { return this; }
      on(name, handler) { this[name] = handler; }
      off(name) { delete this[name]; }
      onreconnecting() {}
      onclose() {}
      invoke() { return true; }
      start() {
        this.state = 'Connected';
        test.previous = test.change;
        test.change = this.Changed;
        this.Ready(true);
      }
      stop() {}
    },
  };
  const fetch = window.fetch;
  window.fetch = async (path, options) => {
    if (path === '/api/users') {
      await discovery.promise; // Start after pageshow to exclude an unrelated catch-up.
      return Response.json(users);
    }
    if (path === '/api/dashboard') {
      const snapshot = Response.json(dashboard);
      test.reads.push(dashboard.activeAssignmentCount);
      if (test.reads.length === 2) {
        await pending.promise;
        test.aborted = options.signal.aborted;
        if (test.fail) return Response.json({}, { status: 503 });
      }
      return snapshot;
    }
    const data = options.headers.get('X-Demo-User-Id') === users.items[1].userId ? business : roster;
    if (path === '/api/sessions') {
      return Response.json({ items: [data.session], totalCount: 1, asOf: data.asOf });
    }
    if (path.endsWith('/participations')) {
      test.lists.push(path);
      return Response.json(data);
    }
    return fetch(path, options);
  };
}

await runPreview('refresh', async ({ page, origin, mark }) => {
  await page.route('**/vendor/**/signalr.min.js', route => route.fulfill({ contentType: 'text/javascript', body: '' }));
  await page.addInitScript(fixtures, { users, dashboard, roster, business });
  await page.clock.install({ time: new Date('2026-01-01T10:00:00Z') });
  await page.clock.pauseAt(new Date('2026-01-01T10:01:00Z'));
  const tick = ms => page.clock.runFor(ms);
  const retry = () => page.getByRole('button', { name: 'Opnieuw proberen' }).press('Enter');
  const count = () => page.locator('#metric-activeAssignmentCount .metric-value').textContent();
  const reads = () => page.evaluate(() => test.reads);
  for (const mode of ['retry', 'burst', 'timer', 'hidden', 'failure', 'abort']) {
    mark('R06 ' + mode);
    await page.goto(`${origin}/?case=${mode}#dashboard`);
    await page.evaluate(mode => {
      const data = test.dashboard;
      const first = data.upcomingSessions[0];
      first.startsAt = new Date(Date.parse(data.asOf) + 1000).toISOString();
      Object.assign(data, { sourceInformation: 'incomplete', activeAssignmentCount: 1,
        upcomingSessions: mode === 'timer' ? [first] : [] });
      test.start();
    }, mode);
    assert.equal(await count(), '1');
    await page.evaluate(() => { test.dashboard.upcomingSessions = []; });
    if (mode !== 'timer') await retry();
    await tick(mode === 'timer' ? 1200 : 200);
    assert.deepEqual(await reads(), [1, 1]);
    await page.evaluate(mode => {
      test.dashboard.activeAssignmentCount = 2;
      test.fail = mode === 'failure';
      if (!test.fail) test.change({ kind: 'assignment', sessionIds: [] });
    }, mode);
    await tick(200);
    if (mode === 'burst' || mode === 'timer') {
      await page.evaluate(() => {
        for (let i = 0; i < 100; i++) test.change({ kind: 'source', sessionIds: [] });
      });
      await tick(3200);
    }
    assert.deepEqual(await reads(), [1, 1], 'no parallel dashboard reads');
    if (mode === 'hidden') await page.evaluate(() => test.hidden(true));
    if (mode === 'abort') {
      await page.locator('[data-page=toetsmomenten]').press('Enter');
      await page.locator('#headtitle').filter({ hasText: 'Toetsmomenten' }).waitFor();
    }
    await page.evaluate(() => test.release());
    if (mode === 'failure') {
      await page.locator('.dashboard [role=alert]').waitFor();
      await retry();
    }
    if (mode === 'hidden') {
      await tick(5000);
      assert.deepEqual(await reads(), [1, 1]);
      await page.evaluate(() => test.hidden(false));
    }
    await tick(7000);
    if (mode === 'abort') {
      assert.equal(await page.evaluate(() => test.aborted), true);
      assert.deepEqual(await reads(), [1, 1]);
      assert.equal(await page.locator('.dashboard').count(), 0);
    } else {
      assert.deepEqual(await reads(), [1, 1, 2]);
      assert.equal(await count(), '2');
    }
    console.log('PASS simulated R06', mode, await reads());
  }

  const filter = page.getByRole('checkbox', { name: 'Alleen overdrachtsproblemen' });
  const rows = page.locator('.participant-table tbody tr');
  const checkList = async filtered => {
    await page.evaluate(() => test.start());
    await page.locator('#page[aria-busy=false] .participants, #page [role=alert]').waitFor();
    assert.deepEqual(await page.evaluate(() => test.lists), [`/api/sessions/${sessionId}/participations`]);
    assert.equal(await filter.isChecked(), filtered);
    assert.equal(await rows.count(), filtered ? 1 : roster.items.length);
  };
  for (const id of [sessionId, sessionId.toUpperCase(), sessionId.replace('d', 'D')]) {
    mark('R07 ' + id);
    const url = `${origin}/?case=${id}#toetsmomenten/${id}`;
    await page.goto(url);
    await checkList(false);
    await page.goto(url.replace('?case=', '?filtered=') + '/overdrachtsproblemen');
    await checkList(true);
    await page.reload();
    await checkList(true);
    await filter.press('Space');
    assert.equal(await rows.count(), roster.items.length);
    assert.equal(new URL(page.url()).hash, '#toetsmomenten/' + sessionId);
  }
  mark('R07 targeted live hints');
  await page.evaluate(() => test.change({ kind: 'roster', sessionIds: [test.dashboard.upcomingSessions[1].sessionId] }));
  await tick(500);
  assert.equal(await page.evaluate(() => test.lists.length), 1);
  await page.evaluate(() => {
    test.roster.items[0].student.displayName = 'Gewijzigde naam';
    test.change({ kind: 'roster', sessionIds: [test.roster.session.sessionId] });
  });
  await tick(500);
  await rows.first().getByText('Gewijzigde naam').waitFor();
  assert.equal(await page.evaluate(() => test.lists.length), 2);
  assert.ok(await filter.evaluate(el => el === document.activeElement));
  await page.selectOption('#user', { index: 1 });
  await page.locator('.session-row-link').press('Enter');
  await page.locator(`.participant-meta[data-session-id="${business.session.sessionId}"]`).waitFor();
  await page.evaluate(() => test.previous({ kind: 'source', sessionIds: [] }));
  await tick(500);
  assert.equal(await page.evaluate(() => test.lists.length), 3, 'ignore late hints from the previous domain');
  await page.evaluate(() => { location.hash = '#toetsmomenten/invalid/overdrachtsproblemen'; });
  await page.locator('.session-overview').waitFor();
  assert.equal(await page.evaluate(() => test.lists.length), 3);
  console.log('PASS simulated R07 lowercase, uppercase, mixed, direct entry, filtered reload, targeted live read and scope');
});
