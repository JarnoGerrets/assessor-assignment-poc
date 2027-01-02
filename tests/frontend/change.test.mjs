import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createContext } from '../../src/AssessorAssignment.Api/wwwroot/js/context.js';
import { createClient, createExampleAdapter, createHttpAdapter } from '../../src/AssessorAssignment.Api/wwwroot/js/client.js';
import { actionAvailability } from '../../src/AssessorAssignment.Api/wwwroot/js/participant-roster.js';
import { createParticipantSelection } from '../../src/AssessorAssignment.Api/wwwroot/js/participant-selection.js';
import { loadChangeCandidates } from '../../src/AssessorAssignment.Api/wwwroot/js/change.js';

const fixture = async name => JSON.parse(await readFile(new URL(`../../docs/examples/${name}.json`, import.meta.url)));
const { items: users } = await fixture('users-response');
const preserved = await fixture('assignment-preserved-details-response');
const key = '11111111-1111-4111-8111-111111111111';

test('HTTP changes send the canonical bodies, candidate purposes, context and correlation', async () => {
  const context = createContext();
  context.switchUser(users[0]);
  const calls = [];
  let response;
  const client = createClient({ context, adapter: createHttpAdapter({ fetchImpl: async (path, options) => {
    calls.push({ path, ...options });
    return Response.json(response ?? {});
  } }) });
  const id = preserved.participation.participationId;
  for (const kind of ['replace', 'correct']) {
    await client.getCandidates(id, kind);
    const call = calls.at(-1);
    assert.equal(call.path, `/api/participations/${id}/candidates?purpose=${kind}`);
    assert.equal(call.method, 'GET');
    assert.equal(call.headers.get('X-Demo-User-Id'), users[0].userId);
  }
  for (const [name, method] of [['replacement', 'replace'], ['correction', 'replace'], ['termination', 'terminate']]) {
    const body = await fixture(`${name}-request`);
    response = { ...await fixture(`${name}-result`), requestId: key };
    await client[method](body.items, key);
    const call = calls.at(-1);
    assert.equal(call.path, `/api/assignments/${method}`);
    assert.equal(call.method, 'POST');
    assert.deepEqual(JSON.parse(call.body), body);
    assert.equal(call.headers.get('X-Demo-User-Id'), users[0].userId);
    assert.equal(call.headers.get('Idempotency-Key'), key);
  }
});

test('HTTP revision round-trip preserves the full nonnegative Int64 wire number', async () => {
  const context = createContext();
  context.switchUser(users[0]);
  let written;
  const adapter = createHttpAdapter({ fetchImpl: async (path, options) => {
    if (options.method === 'POST') {
      written = options.body;
      return Response.json({ ...await fixture('assignment-stale-result'), requestId: options.headers.get('Idempotency-Key') });
    }
    return new Response('{"currentRevision":9223372036854775807}');
  } });
  const client = createClient({ context, adapter });
  const body = await fixture('termination-request');
  const { currentRevision } = await client.getCandidates(body.items[0].participationId, 'replace');
  assert.equal(currentRevision, 9223372036854775807n);
  body.items[0].expectedRevision = currentRevision;
  await client.terminate(body.items);
  assert.match(written, /"expectedRevision":9223372036854775807[,}]/);
});

const baseline = await fixture('participations-response');
const business = await fixture('business-participations-response');
const { items: [alex, blair, casey] } = await fixture('candidates-response');
const sessionId = baseline.session.sessionId;
const assignment = (row, assessor) => ({ participationId: row.participationId, assessorId: assessor.assessorId, expectedRevision: row.revision });
const termination = (row, reason = 'Rooster aangepast') => ({
  participationId: row.participationId, expectedActiveAssignmentId: row.activeAssignment.assignmentId, expectedRevision: row.revision, reason,
});
const replacement = (row, assessor, kind = 'replace') => ({ ...termination(row), kind, replacementAssessorId: assessor.assessorId });

function exampleClient() {
  const context = createContext();
  context.switchUser(users[0]);
  const client = createClient({ context, adapter: createExampleAdapter({ fetchImpl: async path =>
    Response.json(await fixture(path.split('/').at(-1).replace('.json', ''))) }) });
  return { context, client };
}

test('one session GET supplies all selected candidates, matched by participation and checked against every revision', async () => {
  const context = createContext();
  context.switchUser(users[0]);
  const selection = Array.from({ length: 300 }, (_, revision) => ({
    sessionId, participationId: crypto.randomUUID(), revision,
    activeAssignment: { assignmentId: crypto.randomUUID(), assessor: revision ? alex : blair },
  }));
  const snapshots = selection.map(row => ({
    participationId: row.participationId, purpose: 'correct', currentRevision: row.revision,
    activeAssignmentId: row.activeAssignment.assignmentId, items: [alex, blair, casey], totalCount: 3,
  })).reverse();
  const calls = [];
  const client = createClient({ context, adapter: createHttpAdapter({ fetchImpl: async (path, options) => {
    calls.push({ path, ...options });
    return Response.json({ items: snapshots, totalCount: snapshots.length });
  } }) });
  assert.deepEqual(await loadChangeCandidates(client, selection, 'correct'), [casey]);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].path, `/api/sessions/${sessionId}/candidates?purpose=correct`);
  assert.equal(calls[0].method, 'GET');
  assert.equal(calls[0].headers.get('X-Demo-User-Id'), users[0].userId);
  snapshots[0].currentRevision++;
  await assert.rejects(loadChangeCandidates(client, selection, 'correct'), /toewijzing is gewijzigd/);
  snapshots.shift();
  await assert.rejects(loadChangeCandidates(client, selection, 'correct'), /Ongeldige kandidatenlijst/);
  snapshots.push(snapshots[0]);
  await assert.rejects(loadChangeCandidates(client, selection, 'correct'), /Ongeldige kandidatenlijst/);
});

test('session candidates in example mode respect scope and only intersect the selected subset', async () => {
  const { context, client } = exampleClient();
  await client.assign([alex, blair, casey].map((assessor, i) => assignment(baseline.items[i], assessor)));
  const { items } = await client.getParticipations(sessionId);
  const group = await client.getSessionCandidates(sessionId, 'replace');
  assert.equal(group.totalCount, items.length);
  assert.deepEqual(group.items, await Promise.all(items.map(row => client.getCandidates(row.participationId, 'replace'))));
  assert.deepEqual(await loadChangeCandidates(client, items.slice(0, 3), 'replace'), []);
  assert.deepEqual(await loadChangeCandidates(client, items.slice(0, 2), 'replace'), [casey]);
  assert.deepEqual(await loadChangeCandidates(client, [items[0]], 'replace'), [blair, casey]);
  const initial = await client.getSessionCandidates(sessionId, 'assign');
  assert.deepEqual(initial.items, await Promise.all(items.map(row => client.getCandidates(row.participationId))));
  await assert.rejects(client.getSessionCandidates(sessionId, 'unknown'), { status: 400 });
  context.switchUser(users[1]);
  await assert.rejects(client.getSessionCandidates(sessionId, 'assign'), { status: 404 });
  await assert.rejects(client.getSessionCandidates(sessionId, 'correct'), { status: 404 });
});

test('example state keeps S03, S06 and S08 consistent through every change, including history and audit', async () => {
  const { client } = exampleClient();
  const snapshot = () => client.getParticipations(sessionId);
  const ids = new Set();
  const events = new Set();
  async function step(action, item, expectedRevision, count, assessor) {
    const result = await client[action]([item], key);
    const [outcome] = result.results;
    assert.equal(result.requestId, key);
    assert.equal(outcome.status, 'processed');
    assert.equal(outcome.currentRevision, expectedRevision);
    assert.equal(outcome.transfer.status, 'pendingPublication');
    assert.equal(outcome.transfer.revision, expectedRevision);
    assert.ok(!events.has(outcome.transfer.eventId));
    events.add(outcome.transfer.eventId);
    const current = await snapshot();
    const row = current.items.find(row => row.participationId === item.participationId);
    assert.equal(current.session.validAssignmentCount, count);
    assert.equal(current.session.missingAssignmentCount, 3 - count);
    assert.equal(current.session.readiness, count === 3 ? 'fullyAssigned' : 'partiallyAssigned');
    assert.deepEqual((await client.getSessions()).items[0], current.session);
    assert.equal(row.revision, expectedRevision);
    assert.deepEqual(row.transfer, outcome.transfer);
    assert.equal(row.activeAssignment?.assignmentId ?? null, outcome.assignmentId);
    assert.equal(row.activeAssignment?.assessor.assessorId, assessor?.assessorId);
    assert.equal(row.assignmentValidity, assessor ? 'valid' : 'notAssigned');
    const details = await client.getParticipation(item.participationId);
    assert.deepEqual(details.participation, row);
    assert.deepEqual(details.session, current.session);
    const history = await client.getParticipationHistory(item.participationId);
    assert.equal(history.revision, row.revision);
    assert.equal(history.participationId, row.participationId);
    assert.deepEqual(history.student, row.student);
    assert.equal(history.audit.length, expectedRevision);
    assert.equal(history.assignments.length, history.audit.filter(entry => entry.action !== 'terminated').length);
    assert.deepEqual(history.assignments.filter(assignment => assignment.endedAt === null), assessor ? [row.activeAssignment] : []);
    const audit = history.audit.at(-1);
    const actionName = { assign: 'created', replace: item.kind === 'correct' ? 'corrected' : 'replaced', terminate: 'terminated' }[action];
    assert.deepEqual(audit, {
      auditId: audit.auditId, assignmentId: assessor ? outcome.assignmentId : item.expectedActiveAssignmentId,
      action: actionName, actor: { type: 'demoUser', userId: users[0].userId, displayName: users[0].displayName },
      occurredAt: outcome.transfer.lastUpdatedAt, reason: item.reason ?? null, sourceEventId: null,
    });
    assert.equal(new Set(history.audit.map(entry => entry.auditId)).size, history.audit.length);
    if (assessor) assert.equal(row.activeAssignment.startedAt, audit.occurredAt);
    if (item.expectedActiveAssignmentId) {
      const ended = history.assignments.find(assignment => assignment.assignmentId === item.expectedActiveAssignmentId);
      assert.equal(ended.endedAt, audit.occurredAt);
      assert.deepEqual(ended.endedBy, audit.actor);
      assert.equal(ended.endReason, audit.reason);
    }
    if (assessor) {
      assert.ok(!ids.has(outcome.assignmentId));
      ids.add(outcome.assignmentId);
      assert.deepEqual(row.availableActions, ['replace', 'correct', 'terminate']);
    } else assert.deepEqual(row.availableActions, ['assign']);
    return row;
  }
  const [ada, ben, cato] = baseline.items;
  let a = await step('assign', assignment(ada, alex), 1, 1, alex);
  const b = await step('assign', assignment(ben, blair), 1, 2, blair);
  const candidates = await client.getCandidates(a.participationId, 'replace');
  assert.deepEqual(candidates.items, [blair, casey]);
  assert.equal(candidates.currentRevision, 1);
  assert.equal(candidates.activeAssignmentId, a.activeAssignment.assignmentId);
  a = await step('replace', replacement(a, blair), 2, 2, blair);
  assert.deepEqual((await client.getCandidates(a.participationId, 'correct')).items, [alex, casey]);
  a = await step('replace', replacement(a, casey, 'correct'), 3, 2, casey);
  a = await step('terminate', termination(a), 4, 1);
  assert.ok((await client.getParticipationHistory(a.participationId)).assignments.every(assignment => assignment.endedAt));
  const afterTermination = await client.getCandidates(a.participationId);
  assert.equal(afterTermination.currentRevision, 4);
  assert.deepEqual(afterTermination.items, [alex, blair, casey]);
  await step('assign', assignment(a, alex), 5, 2, alex);
  await step('assign', assignment(cato, casey), 1, 3, casey);
  assert.deepEqual((await snapshot()).items[1], b);
});

test('details and empty history keep two attempts of the same student separate and enforce scope', async () => {
  const { context, client } = exampleClient();
  const [first] = baseline.items;
  const { items: [resit] } = await fixture('resit-participations-response');
  assert.equal(first.studentId, resit.studentId);
  assert.notEqual(first.participationId, resit.participationId);
  const emptyHistory = await fixture('history-empty-response');
  const initialDetails = await client.getParticipation(resit.participationId);
  assert.equal(initialDetails.participation.isResit, true);
  assert.equal((await client.getParticipation(first.participationId)).participation.isResit, false);
  assert.deepEqual(await client.getParticipationHistory(resit.participationId), emptyHistory);
  assert.equal((await client.assign([assignment(first, alex)])).summary.processedCount, 1);
  assert.deepEqual(await client.getParticipation(resit.participationId), { ...initialDetails,
    asOf: (await client.getParticipations(resit.sessionId)).asOf });
  assert.deepEqual(await client.getParticipationHistory(resit.participationId), emptyHistory);
  context.switchUser(users[1]);
  const unavailable = error => error.status === 404 && error.problem.code === 'resourceNotFound';
  for (const id of [first.participationId, resit.participationId, key]) {
    await assert.rejects(client.getParticipation(id), unavailable);
    await assert.rejects(client.getParticipationHistory(id), unavailable);
  }
});

test('failed replacement and unchanged assignment preserve the active relationship, revision and complete audit', async () => {
  const { client } = exampleClient();
  const [first] = baseline.items;
  await client.assign([assignment(first, alex)]);
  const id = first.participationId;
  const before = await client.getParticipation(id);
  const history = await client.getParticipationHistory(id);
  const stateBefore = await client.getParticipations(sessionId);
  const active = before.participation;
  const failed = await client.replace([replacement(active, alex)]);
  assert.equal(failed.results[0].errorCode, 'invalidReplacementCandidate');
  assert.equal(failed.results[0].assignmentId, active.activeAssignment.assignmentId);
  assert.equal(failed.results[0].currentRevision, active.revision);
  const noOp = await client.assign([assignment(active, alex)]);
  assert.equal(noOp.results[0].status, 'unchanged');
  assert.deepEqual(await client.getParticipation(id), before);
  assert.deepEqual(await client.getParticipationHistory(id), history);
  assert.deepEqual(await client.getParticipations(sessionId), stateBefore);
});

test('example group commands apply only explicit rows, check current relationships and retain rows that fail', async () => {
  const { client } = exampleClient();
  const snapshot = () => client.getParticipations(sessionId);
  const result = await client.assign(baseline.items.slice(0, 3).map(row => assignment(row, alex)));
  assert.equal(result.summary.processedCount, 3);
  const [a, b, c] = (await snapshot()).items;
  const wrongRelationship = { ...replacement(b, blair), expectedActiveAssignmentId: a.activeAssignment.assignmentId };
  const changes = await client.replace([replacement(a, blair), wrongRelationship, replacement(a, casey)]);
  assert.deepEqual(changes.summary, { totalSubmitted: 3, processedCount: 1, unchangedCount: 0, skippedCount: 1, failedCount: 1 });
  assert.deepEqual(changes.results.map(row => row.errorCode), [null, 'revisionConflict', 'duplicateParticipation']);
  const [newA, unchangedB, unchangedC] = (await snapshot()).items;
  assert.deepEqual(unchangedB, b);
  assert.deepEqual(unchangedC, c);
  assert.equal(newA.activeAssignment.assessor.assessorId, blair.assessorId);
  assert.equal((await client.terminate([termination(b, '   ')])).results[0].errorCode, 'missingTerminationReason');
  assert.equal((await client.replace([replacement(b, alex)])).results[0].errorCode, 'invalidReplacementCandidate');
  assert.equal((await client.terminate([termination(a)])).results[0].errorCode, 'revisionConflict');
  assert.deepEqual((await snapshot()).items, [newA, b, c, baseline.items[3]]);
  const terminated = await client.terminate([termination(b), termination(c)]);
  assert.equal(terminated.summary.processedCount, 2);
  assert.deepEqual((await snapshot()).items.map(row => row.revision), [2, 2, 2, 0]);
});

test('example candidate and write eligibility use the exact assessment and do not disclose state across domains', async () => {
  const { context, client } = exampleClient();
  const [ada] = baseline.items;
  const [businessAda] = business.items;
  await client.assign([assignment(ada, alex)]);
  const wrongScope = (await client.assign([assignment(businessAda, alex)])).results[0];
  assert.equal(wrongScope.participationId, businessAda.participationId);
  assert.equal(wrongScope.errorCode, 'resourceNotFound');
  for (const field of ['student', 'currentRevision', 'assignmentId', 'transfer']) assert.equal(wrongScope[field], null);
  context.switchUser(users[1]);
  await assert.rejects(client.getCandidates(ada.participationId, 'replace'), { status: 404 });
  assert.deepEqual((await client.getCandidates(businessAda.participationId)).items, [alex]);
  const ineligible = (await client.assign([assignment(businessAda, casey)])).results[0];
  assert.equal(ineligible.errorCode, 'assessorNotQualified');
  assert.equal(ineligible.currentRevision, 0);
  await assert.rejects(client.assign([{ ...assignment(businessAda, alex), domainId: users[1].domain.domainId }]), { status: 400 });
  await client.assign([assignment(businessAda, alex)]);
  const scoped = (await client.getParticipations(business.session.sessionId)).items[0];
  assert.deepEqual(scoped.availableActions, ['terminate']);
  context.switchUser(users[0]);
  assert.equal((await client.getParticipations(sessionId)).items[0].revision, 1);
  assert.equal((await client.getParticipations(sessionId)).session.validAssignmentCount, 1);
});

test('a missing student blocks the whole termination selection, even with a stale action hint', () => {
  const { participation } = preserved;
  const blocked = { ...participation, participationId: 'missing', enrollmentStatus: 'withdrawn',
    student: null, availableActions: ['terminate'] };
  const selection = createParticipantSelection([participation, blocked]);
  for (const row of [participation, blocked]) selection.toggle(row.participationId, true);
  assert.deepEqual(selection.rows(), [participation, blocked]);
  assert.match(actionAvailability(selection.rows(), 'terminate'), /studentprofiel.*opnieuw/);
  blocked.student = participation.student;
  assert.equal(actionAvailability(selection.rows(), 'terminate'), '');
});

test('termination of an active withdrawn participant follows the action hint; correction can be offered independently', () => {
  const { participation } = preserved;
  const withdrawn = { ...participation, enrollmentStatus: 'withdrawn', availableActions: ['terminate'] };
  const correctionOnly = { ...participation, availableActions: ['correct'] };
  assert.equal(actionAvailability([withdrawn], 'terminate'), '');
  assert.ok(actionAvailability([withdrawn], 'replace'));
  assert.equal(actionAvailability([correctionOnly], 'replace'), '');
  const selection = createParticipantSelection([withdrawn]);
  selection.toggle(withdrawn.participationId, true);
  assert.deepEqual(selection.rows(), [withdrawn]);
});
