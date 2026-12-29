// node tools/validate_live_browser.mjs --identity
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const key = 'assessorAssignment.demoUserId';
const list = '.session-row-link';
const roster = '.participants';
const unavailable = 'Laden mislukt. Dit toetsmoment is niet beschikbaar voor de geselecteerde gebruiker.';
const missing = '00000000-0000-4000-8000-000000000001';
const stored = page => page.evaluate(() => ({ ...sessionStorage }));
const hash = page => new URL(page.url()).hash;
const choose = async (page, user) => {
  await page.selectOption('#user', user.userId);
  await page.locator(list).first().waitFor();
  assert.deepEqual(await stored(page), { [key]: user.userId });
};
const present = (page, text) => page.waitForFunction(text => {
  const label = document.querySelector('.participants .session-presence');
  return label && label.textContent === text && label.hidden === !text;
}, text);

function trace(page) {
  const events = { users: [], reads: [], connections: [], ready: [], joins: [], presence: [], changes: [] };
  page.on('request', request => {
    const { pathname } = new URL(request.url());
    const id = request.headers()['x-demo-user-id'];
    if (pathname === '/api/users') events.users.push(id);
    else if (pathname.startsWith('/api/')) events.reads.push([pathname, id]);
  });
  page.on('websocket', socket => {
    events.connections.push(new URL(socket.url()).searchParams.get('userId'));
    for (const type of ['framesent', 'framereceived']) socket.on(type, ({ payload }) => {
      for (const chunk of String(payload).split('\x1e').filter(Boolean)) {
        const { target, arguments: args } = JSON.parse(chunk);
        if (target === 'Ready') events.ready.push(true);
        if (target === 'SetSession' && args[0]) events.joins.push(args[0]);
        if (target === 'PresenceChanged') events.presence.push(args[0]);
        if (target === 'Changed') events.changes.push(args[0]);
      }
    });
  });
  return { events, reset() { for (const entries of Object.values(events)) entries.length = 0; } };
}

async function capture(page, output, label, width, height) {
  await page.setViewportSize({ width, height });
  await page.evaluate(() => window.scrollTo(0, 0));
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.screenshot({ path: join(output, 'identity-' + label + '.png') });
}

export async function validateIdentity({ browser, current, student, assessor, restart, wait, output }) {
  const context = await browser.newContext({ viewport: { width: 1366, height: 768 } });
  context.setDefaultTimeout(12000);
  const errors = [];
  context.on('weberror', event => errors.push(event.error().message));
  const origin = current().url;
  const { items: users } = await (await fetch(origin + '/api/users')).json();
  assert.equal(users.length, 7);
  const [tech, business, , , , bas, jarno] = users;
  const counters = () => [
    student.child.log.split("Executing endpoint 'HTTP:").length,
    assessor.child.log.split("Executing endpoint 'HTTP:").length,
    // Count roster reads by participation IDs, excluding the independent outbox workers.
    current().child.log.split('Executed DbCommand').slice(1)
      .filter(query => /FROM `(Assignments|AssignmentRevisions|OutboxMessages)`/.test(query) && query.includes(' IN (')).length,
  ];
  const delta = before => counters().map((n, i) => n - before[i]);
  async function tab() {
    const page = await context.newPage();
    const recording = trace(page);
    await page.addInitScript(() => {
      const Native = WebSocket;
      window.WebSocket = class extends Native {
        constructor(...args) { super(...args); window.socket = this; }
      };
      window.rendered = new Set();
      new MutationObserver(() => {
        const selector = document.querySelector('#user');
        if (selector?.value && !selector.disabled) window.rendered.add(selector.value);
      }).observe(document, { childList: true, subtree: true });
    });
    return { page, ...recording };
  }
  async function load(test, user, route, screen, path, { first = false, joinId } = {}) {
    const { page, events, reset } = test;
    if (!first) await page.evaluate(route => history.replaceState(null, '', route), route);
    reset();
    const before = counters(), started = performance.now();
    if (first) await page.goto(origin + '/' + route);
    else await page.reload();
    await page.locator(screen).first().waitFor();
    const ms = Math.round(performance.now() - started);
    await wait(() => events.ready.length && (!joinId || events.presence.length));
    await sleep(400); // include the Ready catch-up window
    assert.deepEqual(events.users, [undefined]);
    assert.deepEqual(events.reads, [[path, user.userId]]);
    assert.deepEqual(events.connections, [user.userId]);
    assert.equal(events.ready.length, 1);
    assert.deepEqual(events.joins, joinId ? [joinId] : []);
    assert.deepEqual(await page.evaluate(() => [...window.rendered]), [user.userId]);
    assert.equal(await page.inputValue('#user'), user.userId);
    assert.deepEqual(await stored(page), { [key]: user.userId });
    assert.equal(hash(page), route === '#toewijzingen' ? '#toetsmomenten' : route);
    if (screen !== '[role=alert]') assert.equal(await page.locator('[role=alert]').count(), 0);
    const calls = delta(before);
    console.log(JSON.stringify({ user: user.displayName, route, ms, users: events.users.length,
      reads: events.reads, sockets: events.connections.length, joins: events.joins.length, studentAssessorRosterSql: calls }));
    return calls;
  }
  const session = (test, user, id, suffix = '', first = false) => load(test, user,
    '#toetsmomenten/' + id + suffix, roster, '/api/sessions/' + id + '/participations', { first, joinId: id });

  const B = await tab(), b = B.page;
  await load(B, tech, '#toetsmomenten', list, '/api/sessions', { first: true });
  const techId = (await b.locator(list).first().getAttribute('href')).split('/')[1];
  await choose(b, business);
  const before = counters();
  await b.locator(list).first().click();
  await b.waitForSelector(roster);
  await wait(() => B.events.presence.length > 0);
  const manual = delta(before);
  const original = b.url(), businessId = hash(b).split('/')[1];
  const restored = await session(B, business, businessId);
  assert.equal(b.url(), original);
  assert.deepEqual(manual, [3, 1, 3], 'regular S03 source reads and roster queries');
  assert.deepEqual(restored, manual, 'source and database work matches an ordinary roster visit');
  assert.match(await b.innerText('.participant-meta'), /Business/);
  await capture(b, output, 'business', 1366, 768);
  console.log('PASS A Business F5, same URL, one correct first request, no extra source reads', { original, manual });
  for (const user of users.slice(2, 5)) {
    await choose(b, user);
    const id = (await b.locator(list).first().getAttribute('href')).split('/')[1];
    await session(B, user, id);
  }
  await choose(b, business);
  await load(B, business, '#dashboard', '.dashboard-metrics', '/api/dashboard');
  await load(B, business, '#beoordelaars', '.assessors', '/api/assessors');
  await load(B, business, '#toetsmomenten', list, '/api/sessions');
  for (const empty of [true, false]) {
    await b.route('**/api/users', route => route.fulfill(empty
      ? { json: { items: [], totalCount: 0 } }
      : { status: 503, json: { message: 'Tijdelijk niet beschikbaar' } }), { times: 1 });
    B.reset();
    await b.reload();
    await b.getByText(empty ? 'Geen gebruikers beschikbaar' : 'Opnieuw proberen', { exact: true })
      .filter({ visible: true }).waitFor();
    assert.ok(await b.isDisabled('#user'));
    assert.deepEqual(await stored(b), { [key]: business.userId });
    assert.deepEqual(B.events.reads, []);
    assert.deepEqual(B.events.connections, []);
  }
  await b.getByRole('button', { name: 'Opnieuw proberen' }).click();
  await b.locator(list).first().waitFor();
  assert.deepEqual(B.events.reads, [['/api/sessions', business.userId]]);
  assert.deepEqual(B.events.connections, [business.userId]);
  await b.route('**/api/users', route => route.fulfill({
    json: { items: [...users].reverse(), totalCount: users.length },
  }), { times: 1 });
  await load(B, business, '#toetsmomenten', list, '/api/sessions');
  assert.equal(await b.locator('#user').evaluate(el => el.selectedIndex), 5);
  console.log('PASS empty directory, unavailable directory, retry and changed order');
  if (process.argv.includes('--navigation')) {
    await load(B, business, '#toewijzingen', list, '/api/sessions');
    await session(B, business, businessId, '/overdrachtsproblemen');
    assert.ok(await b.isChecked('#participant-issues'));
    assert.equal(await b.locator('[data-page]').count(), 3);
    assert.equal(await b.locator('[aria-current=page]').getAttribute('data-page'), 'toetsmomenten');
  }

  for (const id of [techId, missing]) {
    await load(B, business, '#toetsmomenten/' + id, '[role=alert]', '/api/sessions/' + id + '/participations');
    assert.equal(await b.innerText('[role=alert]'), unavailable);
    assert.equal(await b.locator('.participant-meta, tbody, .session-presence').count(), 0);
    if (id === techId) await capture(b, output, 'unavailable', 1536, 864);
    await b.getByRole('link', { name: 'Terug naar toetsmomenten' }).click();
    await b.locator(list).first().waitFor();
    assert.equal(hash(b), '#toetsmomenten');
    assert.equal(await b.inputValue('#user'), business.userId);
  }
  console.log('PASS F identical foreign and missing routes, no probing, return to Business');

  // Hold a real Technology response until a rapid switch has already completed.
  let release, held;
  const gate = new Promise(resolve => { release = resolve; });
  await b.route('**/api/sessions/' + techId + '/participations', async route => {
    held = await route.fetch();
    await gate;
    await route.fulfill({ response: held });
  }, { times: 1 });
  await choose(b, tech);
  B.reset();
  await b.locator(list + '[href="#toetsmomenten/' + techId + '"]').click();
  await wait(() => held);
  await b.evaluate(ids => {
    for (const id of ids) {
      const selector = document.querySelector('#user');
      selector.value = id;
      selector.dispatchEvent(new Event('change'));
    }
  }, [bas.userId, jarno.userId, business.userId]);
  await b.locator(list).first().waitFor();
  release();
  await sleep(500);
  assert.deepEqual(B.events.joins, []);
  assert.equal(await b.locator(roster).count(), 0);
  assert.equal(await b.inputValue('#user'), business.userId);
  assert.deepEqual(await stored(b), { [key]: business.userId });
  await load(B, business, '#toetsmomenten', list, '/api/sessions');
  console.log('PASS E delayed Technology response, rapid switches and Business reload');

  await storageFailures(context, origin, tech, business);
  await b.evaluate(({ key, missing }) => sessionStorage.setItem(key, missing), { key, missing });
  await load(B, tech, '#toetsmomenten', list, '/api/sessions');
  await choose(b, business);
  await session(B, business, businessId);
  const A = await tab(), C = await tab(), D = await tab();
  await session(A, tech, techId, '', true);
  for (const [test, user] of [[C, bas], [D, jarno]]) {
    await load(test, tech, '#toetsmomenten', list, '/api/sessions', { first: true });
    await choose(test.page, user);
    await test.page.locator(list + '[href="#toetsmomenten/' + techId + '"]').click();
    await test.page.waitForSelector(roster);
  }
  const trio = async () => {
    await present(A.page, 'Bas en Jarno hebben dit toetsmoment ook geopend.');
    await present(C.page, 'Demo Technology en Jarno hebben dit toetsmoment ook geopend.');
    await present(D.page, 'Bas en Demo Technology hebben dit toetsmoment ook geopend.');
    await present(b, '');
  };
  await trio();
  for (const [test, user] of [[A, tech], [B, business], [C, bas], [D, jarno]]) {
    await session(test, user, user === business ? businessId : techId);
    await trio();
  }
  await capture(C.page, output, 'bas', 1920, 1080);
  await capture(A.page, output, 'colleagues', 1536, 864);
  // A new opener-created tab gets a copy, then owns its own choice.
  const popup = C.page.waitForEvent('popup');
  await C.page.evaluate(() => { window.open(location.href, '_blank'); });
  const copy = await popup;
  await copy.waitForSelector(roster);
  assert.equal(await copy.inputValue('#user'), bas.userId);
  await trio();
  await choose(copy, business);
  assert.deepEqual(await stored(C.page), { [key]: bas.userId });
  await copy.close();
  await choose(C.page, business);
  await present(A.page, 'Jarno heeft dit toetsmoment ook geopend.');
  await choose(C.page, bas);
  await session(C, bas, techId);
  await trio();
  C.reset();
  await C.page.evaluate(() => window.socket.close());
  await wait(() => C.events.presence.length);
  assert.deepEqual(C.events.connections, [bas.userId]);
  await trio();
  C.reset();
  await restart(true);
  await wait(() => C.events.presence.length, 30000);
  assert.ok(C.events.connections.length && C.events.connections.every(id => id === bas.userId));
  await trio();
  assert.equal(B.events.changes.length, 0);
  assert.ok(B.events.presence.every(frame => frame.names.length === 0));
  console.log('PASS B four tabs, opener copy, independent choices, deduplication, socket and API reconnect');
  await restart(false);
  await session(C, tech, techId);
  assert.equal(await C.page.locator('#user option').count(), 5);
  assert.equal(await C.page.locator('#user option[value="' + bas.userId + '"]').count(), 0);
  assert.deepEqual(await stored(D.page), { [key]: jarno.userId });
  await session(D, tech, techId);
  console.log('PASS C disabled colleagues and unknown storage fall back to current directory');
  await context.close();
  assert.deepEqual(errors, []);
}

async function storageFailures(context, origin, tech, business) {
  for (const failure of ['access', 'getItem', 'setItem', 'removeItem']) {
    const page = await context.newPage();
    await page.addInitScript(({ failure, key }) => {
      sessionStorage.setItem(key, 'invalid');
      window.failures = [];
      const deny = name => () => {
        window.failures.push(name);
        throw new DOMException('Denied', 'SecurityError');
      };
      if (failure === 'access') Object.defineProperty(window, 'sessionStorage', { get: deny(failure) });
      else {
        if (failure === 'removeItem') Storage.prototype.setItem = deny('setItem');
        Storage.prototype[failure] = deny(failure);
      }
    }, { failure, key });
    await page.goto(origin + '/#toetsmomenten');
    await page.locator(list).first().waitFor();
    assert.equal(await page.inputValue('#user'), tech.userId);
    await page.selectOption('#user', business.userId);
    await page.locator(list).first().waitFor();
    assert.equal(await page.inputValue('#user'), business.userId);
    assert.ok((await page.evaluate(() => window.failures)).includes(failure));
    await page.close();
  }
  console.log('PASS D browser storage access, read, write and cleanup failures');
}
