import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { createClient, createExampleAdapter, createHttpAdapter } from '../../src/AssessorAssignment.Api/wwwroot/js/client.js';
import { createContext } from '../../src/AssessorAssignment.Api/wwwroot/js/context.js';
import { observe, observeRoster, retrySelected, trackTransfer } from '../../src/AssessorAssignment.Api/wwwroot/js/transfer.js';
import { transferLabels } from '../../src/AssessorAssignment.Api/wwwroot/js/assignment-status.js';

const fixture = async name => JSON.parse(await readFile(new URL('../../docs/examples/' + name + '.json', import.meta.url)));
const users = (await fixture('users-response')).items;
const failure = await fixture('transfer-failed-response');
const accepted = await fixture('transfer-retry-response');
const confirmed = await fixture('transfer-retry-confirmed-response');
const signal = new AbortController().signal;
const entry = (transfer = failure) => trackTransfer({ participationId: transfer.participationId,
  currentRevision: transfer.revision, transfer });

test('all observations preserve the registration and use the exact same event, participation and revision', async () => {
  const snapshot = await fixture('assignment-result');
  const item = trackTransfer(snapshot.results[0]);
  for (const [file, text] of [['pending', 'Wacht op verzending'], ['awaiting', 'Wacht op bevestiging'],
    ['failed', 'Verwerking mislukt'], ['unconfirmed', 'Bevestiging uitgebleven'], ['confirmed', 'Bevestigd']]) {
    const next = await fixture('transfer-' + file + '-response');
    observe(item, next);
    assert.equal(transferLabels[item.kind], text);
    assert.equal(item.allowed, next.retryAllowed);
  }
  assert.deepEqual(snapshot, await fixture('assignment-result'));
  assert.equal(entry({ ...failure, errorCode: 'publicationFailed', retryAllowed: false }).kind, 'publicationFailed');
  assert.equal(entry({ ...failure, retryAllowed: false }).allowed, false);
  assert.equal(entry({ ...failure, eventId: null, revision: 0, status: 'notApplicable', retryAllowed: false }).kind, 'notApplicable');
  for (const wrong of [{ participationId: crypto.randomUUID() }, { eventId: crypto.randomUUID() }, { revision: 2 }]) {
    observe(item, { ...failure, ...wrong });
    assert.equal(item.allowed, false);
    assert.equal(item.kind, wrong.revision ? 'superseded' : 'unavailable');
  }
});

test('roster reconciliation drops resolved or obsolete selections without adding new ones', () => {
  const items = Array.from({ length: 4 }, () => entry({ ...failure, participationId: crypto.randomUUID() }));
  items[0].selected = items[1].selected = items[2].selected = true;
  observeRoster(items, { items: items.map(({ participationId }, index) => {
    const revision = index === 1 ? 2 : 1;
    return { participationId, revision, transfer: { ...(index < 2 ? confirmed : failure), participationId, revision } };
  }) });
  assert.deepEqual(items.map(i => i.kind), ['confirmed', 'superseded', 'failed', 'failed']);
  assert.deepEqual(items.map(i => i.selected), [false, false, true, false]);
});

test('HTTP retry carries only the authorized user, fresh key and exact Int64 revision and original event', async () => {
  const context = createContext();
  context.switchUser(users[0]);
  const calls = [];
  const client = createClient({ context, adapter: createHttpAdapter({ fetchImpl: async (path, options) => {
    calls.push({ path, ...options });
    return new Response(JSON.stringify(failure).replace('"revision":1', '"revision":9007199254740993'));
  } }) });
  const current = await client.getTransfer(failure.participationId);
  await client.retryTransfer(current);
  await client.retryTransfer(current);
  assert.equal(calls[0].path, '/api/participations/' + failure.participationId + '/transfer');
  for (const call of calls.slice(1)) {
    assert.equal(call.method, 'POST');
    assert.equal(call.path, calls[0].path + '/retry');
    assert.equal(call.headers.get('X-Demo-User-Id'), users[0].userId);
    assert.match(call.headers.get('Idempotency-Key'), /^[a-f0-9-]{36}$/);
    assert.equal(call.body, `{"expectedRevision":9007199254740993,"originalEventId":"${failure.eventId}"}`);
  }
  assert.notEqual(calls[1].headers.get('Idempotency-Key'), calls[2].headers.get('Idempotency-Key'));
});

for (const feedback of ['Failure', 'Silent']) test(feedback + ' adapter retries only the event, including after termination', async () => {
  const context = createContext();
  context.switchUser(users[0]);
  const adapter = createExampleAdapter({ feedback, examplesUrl: '', fetchImpl: async file =>
    Response.json(await fixture(file.slice(0, -5))) });
  const client = createClient({ context, adapter });
  const first = (await client.assign((await fixture('assignment-request')).items)).results[0];
  const id = first.participationId;
  async function check(row) {
    const before = await client.getParticipationHistory(id);
    assert.equal(row.transfer.status, feedback === 'Silent' ? 'unconfirmed' : 'failed');
    const pending = await client.retryTransfer(row.transfer);
    assert.equal(pending.eventId, row.transfer.eventId);
    assert.equal(pending.status, 'pendingPublication');
    assert.equal((await client.getTransfer(id)).status, 'confirmed');
    await assert.rejects(client.retryTransfer(row.transfer), { status: 409 });
    assert.deepEqual(await client.getParticipationHistory(id), before);
  }
  await check(first);
  const ended = (await client.terminate([{ participationId: id, expectedRevision: 1,
    expectedActiveAssignmentId: first.assignmentId, reason: 'Einde' }])).results[0];
  assert.equal(ended.assignmentId, null);
  await check(ended);
  await assert.rejects(client.retryTransfer(first.transfer), e => e.problem.error.code === 'revisionConflict');
  context.switchUser(users[1]);
  await assert.rejects(client.getTransfer(id), { status: 404 });
  await assert.rejects(client.retryTransfer(ended.transfer), { status: 404 });
});

test('bounded group recovery skips confirmed rows, preserves partial success and never repeats an uncertain POST', async () => {
  const rows = Array.from({ length: 300 }, () => entry({ ...failure, participationId: crypto.randomUUID() }));
  const posted = new Set();
  let active = 0, peak = 0, done = 0;
  const client = {
    async getTransfer(id) {
      const current = posted.has(id) || id === rows[3].participationId ? confirmed : failure;
      if (id === rows[1].participationId) throw { status: 404 };
      if (id === rows[2].participationId && posted.has(id)) throw { status: 503 };
      return { ...current, participationId: id };
    },
    async retryTransfer({ participationId: id }) {
      assert.ok(!posted.has(id));
      posted.add(id);
      peak = Math.max(peak, ++active);
      await delay(1);
      active--;
      if (id === rows[0].participationId || id === rows[2].participationId) throw new TypeError('network');
      if (id === rows[4].participationId) throw { status: 409, problem: { error: { code: 'transferRetryNotAllowed' } } };
      return { ...accepted, participationId: id };
    },
  };
  await retrySelected(rows.slice(0, 150), client, signal, (_, count) => { done = count; });
  assert.equal(done, 150);
  assert.equal(peak, 4);
  assert.equal(posted.size, 148);
  assert.deepEqual(rows.slice(0, 6).map(r => r.kind),
    ['confirmed', 'unavailable', 'unavailable', 'confirmed', 'confirmed', 'pendingPublication']);
  assert.ok(rows.slice(0, 150).every(item => !item.allowed));
  assert.ok(rows.slice(150).every(item => item.allowed && !posted.has(item.participationId)));
});

for (const navigation of ['navigate', 'switchUser']) test(navigation + ' aborts remaining recovery work even if GET ignores abort', async () => {
  const context = createContext();
  context.switchUser(users[0]);
  const scope = context.capture();
  let reads = 0, posts = 0;
  const pending = retrySelected(Array.from({ length: 20 }, () => entry()), {
    async getTransfer() { reads++; await delay(5); return failure; },
    async retryTransfer() { posts++; },
  }, scope.signal, assert.fail);
  context[navigation](navigation === 'navigate' ? 'dashboard' : users[1]);
  await assert.rejects(pending, { name: 'AbortError' });
  assert.equal(reads, 4);
  assert.equal(posts, 0);
});

test('a late confirmation before submit and a revision conflict during submit both prevent another attempt', async () => {
  const first = entry(), second = entry({ ...failure, participationId: crypto.randomUUID() });
  let posts = 0;
  await retrySelected([first, second], {
    async getTransfer(id) {
      if (id === first.participationId) return confirmed;
      return posts ? { ...confirmed, participationId: id, revision: 2, eventId: crypto.randomUUID() } : second.current;
    },
    async retryTransfer() {
      posts++;
      throw { status: 409, problem: { error: { code: 'revisionConflict' } } };
    },
  }, signal, () => {});
  assert.equal(posts, 1);
  assert.deepEqual([first.kind, second.kind], ['confirmed', 'superseded']);
  assert.equal(first.allowed || second.allowed, false);
});

test('a new failure on the same event requires fresh selection', () => {
  const item = entry();
  item.selected = true;
  observe(item, { ...failure, lastUpdatedAt: '2026-12-19T12:00:00Z' });
  assert.equal(item.allowed, true);
  assert.equal(item.selected, false);
});
