import test from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { parseRoute } from '../../src/AssessorAssignment.Api/wwwroot/js/app.js';
import { connectLive, refreshQueue, concernsSession } from '../../src/AssessorAssignment.Api/wwwroot/js/live.js';
import { createParticipantSelection } from '../../src/AssessorAssignment.Api/wwwroot/js/participant-selection.js';

globalThis.document = new EventTarget();
globalThis.window = new EventTarget();

test('150 selected, one withdrawal leaves the other 149 intact, including filtered rows', () => {
  const rows = Array.from({ length: 150 }, (_, participationId) => ({ participationId, enrollmentStatus: 'enrolled' }));
  const selected = new Set(rows.map(row => row.participationId));
  const selection = createParticipantSelection(rows, selected);
  const next = structuredClone(rows);
  next[11].enrollmentStatus = 'withdrawn';
  assert.equal(selection.refresh(next).length, 1);
  assert.deepEqual([...selected], rows.map(r => r.participationId).filter(id => id !== 11));
  const later = structuredClone(next);
  later[12].activeAssignment = {};
  selection.refresh(later);
  assert.equal(selected.size, 148);
  assert.ok(!selected.has(12));
});

test('session scope ignores other moments but accepts overview and identifier-free signals', () => {
  assert.ok(!concernsSession({ kind: 'roster', sessionIds: ['current'] }, null));
  assert.ok(!concernsSession({ kind: 'roster', sessionIds: [] }, null));
  assert.ok(concernsSession({ kind: 'roster', sessionIds: ['current'] }, 'current'));
  assert.ok(!concernsSession({ sessionIds: ['other'] }, 'current'));
  assert.ok(concernsSession({ sessionIds: ['other', 'current'] }, 'current'));
  assert.ok(concernsSession({ sessionIds: ['other'] }, null));
  assert.ok(concernsSession({ sessionIds: [] }, 'current'));
});

test('session routes normalize only the UUID and keep exact transfer filters and route fallbacks', () => {
  const sessionId = '8d727e93-6e53-5f3a-b3c8-d17fab40a6b6';
  const route = id => '#toetsmomenten/' + id;
  for (const id of [sessionId, sessionId.toUpperCase(), sessionId.replace('d', 'D')]) {
    const plain = parseRoute(route(id));
    assert.deepEqual(plain, { page: 'toetsmomenten', sessionId, transferIssues: false });
    const filtered = parseRoute(route(id) + '/overdrachtsproblemen');
    assert.deepEqual(filtered, { ...plain, transferIssues: true });
    assert.ok(concernsSession({ kind: 'roster', sessionIds: [sessionId] }, filtered.sessionId));
    assert.deepEqual(parseRoute(route(id) + '/OVERDRACHTSPROBLEMEN'), plain);
    assert.deepEqual(parseRoute(route(id) + '/overdrachtsproblemen/more'), plain);
  }
  for (const id of ['', 'invalid', sessionId + 'a', 'g' + sessionId.slice(1)]) {
    assert.deepEqual(parseRoute(route(id) + '/overdrachtsproblemen'),
      { page: 'toetsmomenten', sessionId: null, transferIssues: false });
  }
  assert.deepEqual(parseRoute('#unknown/' + sessionId), { page: 'dashboard', sessionId: null, transferIssues: false });
});

test('a queued profile refresh survives transfer hints, and reconnect catches up once', async () => {
  const handlers = new Map();
  class HubConnectionBuilder {
    withUrl() { return this; }
    withAutomaticReconnect() { return this; }
    configureLogging() { return this; }
    build() { return this; }
    on(name, handler) { handlers.set(name, handler); }
    off(name) { handlers.delete(name); }
    onreconnecting() {}
    onclose() {}
    stop() {}
  }
  let next, historyOnly;
  const { dispose } = connectLive({
    userId: 'demo', sessionId: () => 'current', details: () => true, delay: 0, report() {},
    signalR: { HubConnectionBuilder, LogLevel: {} },
    read: (_, options) => { historyOnly = options.historyOnly; next(options.refreshHistory); },
  });
  const hint = change => handlers.get('Changed')({ sessionIds: ['current'], ...change });
  const transfer = () => hint({ kind: 'source' });
  function read(...events) {
    return new Promise(resolve => {
      next = resolve;
      for (const send of events) send();
    });
  }
  try {
    assert.equal(await read(transfer), false);
    assert.equal(await read(() => hint({ kind: 'roster', assessors: true }), transfer), true);
    assert.equal(await read(() => hint({ kind: 'assignment', assessors: true })), true);
    assert.equal(await read(() => hint({ kind: 'assessors', sessionIds: [] }), transfer), true);
    assert.equal(historyOnly, false);
    assert.equal(await read(() => hint({ kind: 'roster', sessionIds: ['other'], assessors: true })), true);
    assert.equal(historyOnly, true);
    assert.equal(await read(transfer), false);
    assert.equal(await read(() => handlers.get('Ready')(true)), true);
  } finally { dispose(); }
});

test('successful navigation consumes a queued retry without suppressing a real change', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const flush = () => new Promise(resolve => setImmediate(resolve));
  for (const hint of [false, true]) {
    const reads = [];
    const live = connectLive({
      userId: 'demo', sessionId: () => 'session', signalR: null, report() {},
      async read(_, options) {
        reads.push([options.historyOnly, options.refreshHistory]);
        if (reads.length === 1) throw Object.assign(new Error('Unavailable'), { status: 503 });
      },
    });
    try {
      live.request();
      t.mock.timers.tick(160);
      await flush();
      // The retry has fired, but the queue is still collecting live changes.
      t.mock.timers.tick(1000);
      t.mock.timers.tick(110);
      assert.equal(reads.length, 1);
      live.rosterApplied();
      if (hint) live.request(0, false);
      t.mock.timers.tick(50);
      await flush();
      assert.deepEqual(reads, hint ? [[false, true], [false, false]] : [[false, true]]);
    } finally { live.dispose(); }
  }
});

test('a burst during delayed HTTP runs exactly one trailing read and never overlaps', async () => {
  let calls = 0, release;
  const slow = new Promise(resolve => release = resolve);
  const queue = refreshQueue(async () => { calls++; await slow; }, assert.fail, 1);
  for (let i = 0; i < 300; i++) queue.request();
  await delay(20);
  for (let i = 0; i < 1000; i++) queue.request();
  await delay(20);
  assert.equal(calls, 1);
  release();
  await delay(20);
  assert.equal(calls, 2);
  queue.request();
  queue.dispose();
  await delay(20);
  assert.equal(calls, 2);
});

test('dashboard changes coalesce across batches while reconnect bypasses the interval', async () => {
  let calls = 0;
  const queue = refreshQueue(async () => { calls++; }, assert.fail, 1);
  queue.request(500);
  await delay(30);
  assert.equal(calls, 1);
  queue.request(500);
  await delay(30);
  queue.request(500);
  await delay(30);
  assert.equal(calls, 1);
  queue.request();
  await delay(30);
  assert.equal(calls, 2);
  queue.dispose();
});

test('Ready after group registration repairs the initial gap and only successful HTTP clears warnings', async () => {
  const handlers = new Map(), messages = [];
  let reads = 0, stopped = false;
  class HubConnectionBuilder {
    state = 'Disconnected';
    withUrl(url) { assert.equal(url, '/live/assignments?userId=demo'); return this; }
    withAutomaticReconnect() { return this; }
    configureLogging() { return this; }
    build() { return this; }
    on(key, fn) { handlers.set(key, fn); }
    off(key, fn) { assert.equal(handlers.get(key), fn); handlers.delete(key); }
    onreconnecting(fn) { handlers.set('lost', fn); }
    onclose(fn) { handlers.set('close', fn); }
    start() { this.state = 'Connected'; }
    stop() { stopped = true; handlers.get('close')(); }
  }
  const { dispose } = connectLive({ userId: 'demo', sessionId: () => 'x',
    signalR: { HubConnectionBuilder, LogLevel: {} }, report: message => messages.push(message),
    read: async () => { if (++reads === 2) throw { status: 503 }; } });
  const ready = handlers.get('Ready'), changed = handlers.get('Changed');
  ready(false);
  await delay(200);
  assert.match(messages.at(-1), /Service Bus/);
  handlers.get('lost')();
  ready(true);
  await delay(200);
  assert.match(messages.at(-1), /Liveverbinding.*Brongegevens/);
  changed({ sessionIds: ['y'] });
  await delay(200);
  assert.equal(reads, 2);
  changed({ sessionIds: ['x'] });
  await delay(200);
  assert.equal(messages.at(-1), '');
  dispose();
  assert.ok(stopped && !handlers.has('Changed') && !handlers.has('Ready'));
  ready(true);
  changed({ sessionIds: [] });
  window.dispatchEvent(new Event('focus'));
  await delay(200);
  assert.equal(reads, 3);
});

test('a queued hint cannot refresh a different session and returning to a hidden tab reads once', async () => {
  let session = 'one', reads = 0;
  let disconnected = false;
  const { dispose } = connectLive({ userId: 'demo', sessionId: () => session, signalR: null,
    disconnected: () => { disconnected = true; },
    delay: () => 10, read: async () => { reads++; }, report() {} });
  assert.ok(disconnected, 'HTTP can start immediately when live registration is unavailable');
  window.dispatchEvent(new Event('focus'));
  session = 'two';
  await delay(40);
  assert.equal(reads, 0);
  document.hidden = true;
  window.dispatchEvent(new Event('pageshow'));
  await delay(40);
  assert.equal(reads, 0);
  document.hidden = false;
  document.dispatchEvent(new Event('visibilitychange'));
  window.dispatchEvent(new Event('focus'));
  await delay(40);
  assert.equal(reads, 1);
  dispose();
});
