import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createExampleAssignments } from '../../src/AssessorAssignment.Api/wwwroot/js/example-assignments.js';
import { createContext } from '../../src/AssessorAssignment.Api/wwwroot/js/context.js';
import { createClient, createExampleAdapter, createHttpAdapter } from '../../src/AssessorAssignment.Api/wwwroot/js/client.js';
import { demoDateLabel } from '../../src/AssessorAssignment.Api/wwwroot/js/demo-date.js';

const fixture = async file => JSON.parse(await readFile(new URL('../../docs/examples/' + file, import.meta.url)));
const users = (await fixture('users-response.json')).items;

test('the live demo date is an optional calendar date on dashboard, sessions and participants', async () => {
  const context = createContext();
  context.switchUser(users[0]);
  const reference = '2026-12-14';
  const asOf = '2027-03-01T10:00:00Z';
  const client = createClient({ context, adapter: createHttpAdapter({
    fetchImpl: async () => Response.json({ asOf, demoReferenceDate: reference }),
  }) });
  for (const response of [await client.getDashboard(), await client.getSessions(),
    await client.getParticipations(crypto.randomUUID())]) {
    assert.equal(response.asOf, asOf);
    assert.equal(demoDateLabel(response.demoReferenceDate), 'Demodatum · 14 december 2026');
  }
  assert.equal(demoDateLabel(undefined), '');
});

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

test('example workload follows status while progress, withdrawals and independent reasons stay visible', async () => {
  const scenario = await fixture('scenarios.json');
  const { sessions, participations, qualifications } = scenario.sourceFacts;
  const [main, empty, resit] = sessions;
  const user = users[0];
  const state = createExampleAssignments(scenario, [], 'Failure');
  const check = (work, reasons) => {
    const dashboard = state.dashboard(user);
    const attention = state.sessions(user, 'attention');
    assert.equal(dashboard.missingAssignmentCount, work);
    assert.equal(dashboard.attentionSessionCount, reasons.length);
    assert.deepEqual(attention.items.map(s => s.attentionReasons), reasons);
    const missing = state.sessions(user, 'missing').items;
    assert.ok(missing.every(s => s.status === 'scheduled' && s.missingAssignmentCount > 0));
    if (work !== null) assert.equal(missing.reduce((n, s) => n + s.missingAssignmentCount, 0), work);
  };
  Object.assign(resit, { type: 'submission', deadline: scenario.exampleClock, startsAt: null });
  check(4, [['missing'], ['missing']]); // deadline first, three enrolled and one withdrawn at main
  const body = await fixture('assignment-request.json');
  assert.equal(state.command('assign', body, crypto.randomUUID(), user).summary.processedCount, 1);
  check(3, [['missing'], ['missing', 'failed']]);
  main.status = 'completed';
  check(1, [['missing'], ['failed']]);
  const history = state.participations(main.sessionId, user);
  assert.equal(history.session.missingAssignmentCount, 2);
  assert.equal(history.session.readiness, 'partiallyAssigned');
  assert.ok(history.items.every(row => !row.availableActions.includes('assign')));
  main.status = 'cancelled';
  check(1, [['missing'], ['failed']]);
  const qualification = qualifications.find(q => q.assessorId === body.items[0].assessorId && q.assessmentId === main.assessmentId);
  qualification.isQualified = null;
  check(1, [['missing'], ['unavailable', 'failed']]);
  assert.equal(state.dashboard(user).validAssignmentCount, null);
  qualification.isQualified = false;
  check(1, [['missing'], ['invalid', 'failed']]);
  main.status = 'scheduled';
  check(4, [['missing'], ['missing', 'invalid', 'failed']]);
  participations[0].status = 'withdrawn';
  check(3, [['missing'], ['missing', 'invalid', 'failed']]);
  resit.status = 'cancelled';
  empty.status = 'completed';
  check(2, [['missing', 'invalid', 'failed']]);
});

test('example completed-only domain keeps progress and clears attention after confirmed retry', async () => {
  const scenario = await fixture('scenarios.json');
  const state = createExampleAssignments(scenario, [], 'Silent');
  const user = users[0];
  const [main] = scenario.sourceFacts.sessions;
  const body = await fixture('assignment-request.json');
  const [created] = state.command('assign', body, crypto.randomUUID(), user).results;
  for (const session of scenario.sourceFacts.sessions) session.status = 'completed';
  const check = (work, reasons) => {
    const dashboard = state.dashboard(user);
    assert.equal(dashboard.sessionCount, 3);
    assert.equal(dashboard.missingAssignmentCount, work);
    assert.equal(dashboard.attentionSessionCount, reasons.length);
    assert.deepEqual(state.sessions(user, 'attention').items.map(s => s.attentionReasons), reasons);
    assert.deepEqual(state.sessions(user, 'missing').items.map(s => s.sessionId), work ? [main.sessionId] : []);
  };
  check(0, [['unconfirmed']]);
  state.retry(created.participationId, { originalEventId: created.transfer.eventId, expectedRevision: created.currentRevision },
    crypto.randomUUID(), user);
  check(0, []);
  const past = state.sessions(user).items.find(s => s.sessionId === main.sessionId);
  assert.deepEqual([past.validAssignmentCount, past.missingAssignmentCount, past.readiness], [1, 2, 'partiallyAssigned']);
  main.status = 'scheduled';
  check(2, [['missing']]);
  main.status = 'completed';
  check(0, []);
});

test('example unknown counts only block workload for scheduled sessions', async () => {
  const scenario = await fixture('scenarios.json');
  const [main] = scenario.sourceFacts.sessions;
  const state = createExampleAssignments(scenario);
  main.startsAt = null;
  for (const status of ['scheduled', 'completed', 'cancelled']) {
    main.status = status;
    const dashboard = state.dashboard(users[0]);
    assert.equal(dashboard.sourceInformation, 'incomplete');
    assert.equal(dashboard.validAssignmentCount, null);
    assert.equal(dashboard.missingAssignmentCount, status === 'scheduled' ? null : 1);
    assert.equal(dashboard.attentionSessionCount, 2);
    assert.ok(!dashboard.upcomingSessions.some(s => s.sessionId === main.sessionId));
    const unavailable = state.sessions(users[0], 'attention').items.find(s => s.sessionId === main.sessionId);
    assert.deepEqual(unavailable.attentionReasons, ['unavailable']);
    assert.equal(unavailable.missingAssignmentCount, null);
    assert.equal(state.sessions(users[0], 'missing').totalCount, 1);
  }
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
