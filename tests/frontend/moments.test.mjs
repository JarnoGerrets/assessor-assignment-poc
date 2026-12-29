import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createClient, createExampleAdapter, createHttpAdapter } from '../../src/AssessorAssignment.Api/wwwroot/js/client.js';
import { createContext } from '../../src/AssessorAssignment.Api/wwwroot/js/context.js';
import { readinessLabels } from '../../src/AssessorAssignment.Api/wwwroot/js/assignment-status.js';
import { sessionTime } from '../../src/AssessorAssignment.Api/wwwroot/js/moments.js';
const fixture = async file => JSON.parse(await readFile(new URL(`../../docs/examples/${file}`, import.meta.url)));
const users = (await fixture('users-response.json')).items;
const sessions = await fixture('sessions-response.json');
function examples() {
  const context = createContext('toetsmomenten'); context.switchUser(users[0]);
  const adapter = createExampleAdapter({ fetchImpl: async path => Response.json(await fixture(path.split('/').at(-1))) });
  return { context, client: createClient({ context, adapter }) };
}

test('canonical sessions retain separate SessionIds and unmodified counts; search code/name and AND readiness', async () => {
  const { client } = examples();
  const overview = await client.getSessions();
  assert.deepEqual(overview.items.filter(item => item.assessment.code !== 'DEMO-BULK'), sessions.items);
  assert.equal(overview.asOf, sessions.asOf);
  assert.equal(overview.totalCount, sessions.totalCount + 1);
  for (const q of [' http-sYs ', 'SYSTEMS design']) {
    const found = await client.getSessions({ q });
    assert.equal(found.totalCount, 2);
    assert.equal(new Set(found.items.map(s => s.sessionId)).size, 2);
    assert.equal(found.items[0].enrolledParticipantCount, 3);
    assert.deepEqual((await client.getSessions({ q, readiness: 'notAssigned' })).items, [sessions.items[0], sessions.items[2]]);
  }
  assert.equal((await client.getSessions({ q: 'portfolio', readiness: 'fullyAssigned' })).totalCount, 0);
  assert.deepEqual(await client.getSessions({ q: '  ' }), overview);
});

test('example adapter accepts agreed enums, rejects invalid ones, and never fabricates another domain snapshot', async () => {
  const { context, client } = examples();
  for (const readiness of Object.keys(readinessLabels)) {
    assert.ok((await client.getSessions({ readiness })).items.every(item => item.readiness === readiness));
  }
  await assert.rejects(client.getSessions({ readiness: 'unknown' }), error => error.status === 400);
  assert.equal((await client.request('/api/sessions?type=submission&status=scheduled')).totalCount, 1);
  context.switchUser(users[1]);
  assert.deepEqual((await client.getSessions()).items.map(session => session.assessment.code), ['HTTP-BUS']);
  for (const user of users.slice(2)) {
    context.switchUser(user);
    await assert.rejects(client.getSessions(), error => error.status === 501 && error.problem.code === 'exampleNotAvailable');
  }
});

test('HTTP session queries trim/encode search and include only agreed filters and active identity; errors never fall back', async () => {
  const context = createContext(); context.switchUser(users[1]);
  const calls = [];
  const client = createClient({ context, adapter: createHttpAdapter({ fetchImpl: async (path, options) => {
    calls.push({ path, options }); return Response.json({ message: 'Unavailable' }, { status: 503 });
  } }) });
  await assert.rejects(client.getSessions({ q: '  A&B + C  ', readiness: 'notAssigned' }), error => error.status === 503);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].path, '/api/sessions?q=A%26B+%2B+C&readiness=notAssigned');
  assert.equal(calls[0].options.headers.get('X-Demo-User-Id'), users[1].userId);
});

test('overview filters survive session and other page navigation and clear with domain-specific state on user switch', () => {
  const context = createContext('toetsmomenten'); context.switchUser(users[0]);
  Object.assign(context.sessionFilters, { q: 'Systems', readiness: 'notAssigned' });
  context.navigate('toetsmomenten', sessions.items[2].sessionId);
  assert.equal(context.sessionId, sessions.items[2].sessionId);
  context.navigate('toetsmomenten');
  assert.deepEqual(context.sessionFilters, { q: 'Systems', readiness: 'notAssigned' });
  context.navigate('toetsmomenten', sessions.items[0].sessionId);
  context.switchUser(users[1]);
  assert.equal(context.sessionId, null);
  assert.deepEqual(context.sessionFilters, { q: '', readiness: '' });
});

test('all readiness labels are distinct and times use contract type without inventing missing source information', async () => {
  assert.equal(new Set(Object.values(readinessLabels)).size, 5);
  assert.match(sessionTime(sessions.items[1]), /^Deadline:/);
  assert.match(sessionTime({ ...sessions.items[0], startsAt: null }), /onbekend/);
  const unavailable = await fixture('sessions-incomplete-response.json');
  assert.equal(unavailable.items[0].readiness, 'unavailable');
  assert.equal(unavailable.items[0].validAssignmentCount, null);
});
