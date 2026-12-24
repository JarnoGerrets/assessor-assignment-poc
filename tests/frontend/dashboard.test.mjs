import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createContext } from '../../src/AssessorAssignment.Api/wwwroot/js/context.js';
import { createClient, createExampleAdapter, createHttpAdapter } from '../../src/AssessorAssignment.Api/wwwroot/js/client.js';

const fixture = async file => JSON.parse(await readFile(new URL('../../docs/examples/' + file, import.meta.url)));
const users = (await fixture('users-response.json')).items;

test('dashboard and drill-downs follow the same example assignments, including the seeded group', async () => {
  const context = createContext();
  context.switchUser(users[0]);
  const client = createClient({ context, adapter: createExampleAdapter({
    fetchImpl: async path => Response.json(await fixture(path.split('/').at(-1))),
  }) });
  const expected = await fixture('dashboard-response.json');
  const before = await client.getDashboard();
  assert.equal(before.asOf, (await fixture('scenarios.json')).exampleClock);
  assert.deepEqual(before.upcomingSessions.map(s => s.sessionId), expected.upcomingSessions.map(s => s.sessionId));
  assert.deepEqual([before.sessionCount, before.activeAssignmentCount, before.validAssignmentCount,
    before.missingAssignmentCount, before.attentionSessionCount], [4, 5, 5, 29, 3]);
  const { items } = await fixture('assignment-request.json');
  const [created] = (await client.assign(items)).results;
  const assigned = await client.getDashboard();
  assert.equal(assigned.activeAssignmentCount, 6);
  assert.equal(assigned.missingAssignmentCount, 28);
  assert.equal(assigned.upcomingSessions[0].validAssignmentCount, 1);
  assert.equal((await client.getSessions({ selection: 'active' })).totalCount, 2);
  assert.equal((await client.getSessions({ selection: 'active', q: 'Systems', readiness: 'partiallyAssigned' })).totalCount, 1);
  assert.equal((await client.getSessions({ selection: 'missing' })).totalCount, 3);
  const attention = await client.getSessions({ selection: 'attention' });
  assert.equal(attention.totalCount, assigned.attentionSessionCount);
  assert.ok(attention.items.every(s => s.attentionReasons.includes('missing')));
  await client.terminate([{ participationId: created.participationId, expectedRevision: created.currentRevision,
    expectedActiveAssignmentId: created.assignmentId, reason: 'Controle' }]);
  assert.deepEqual({ ...await client.getDashboard(), asOf: before.asOf }, before);
  context.switchUser(users[1]);
  assert.equal((await client.getDashboard()).activeAssignmentCount, 0);
  assert.equal((await client.getSessions({ selection: 'active' })).totalCount, 0);
  context.switchUser(users[2]);
  await assert.rejects(client.getDashboard(), e => e.status === 501);
});

test('dashboard uses the scoped client and rejects a late response from another domain', async () => {
  const context = createContext();
  context.switchUser(users[0]);
  const pending = Promise.withResolvers();
  let called;
  const client = createClient({ context, adapter: createHttpAdapter({ fetchImpl: (path, options) => {
    called = { path, options };
    return pending.promise;
  } }) });
  const response = client.getDashboard();
  assert.equal(called.path, '/api/dashboard');
  assert.equal(called.options.headers.get('X-Demo-User-Id'), users[0].userId);
  context.switchUser(users[1]);
  assert.ok(called.options.signal.aborted);
  pending.resolve(Response.json(await fixture('dashboard-response.json')));
  await assert.rejects(response, { name: 'AbortError' });
});
