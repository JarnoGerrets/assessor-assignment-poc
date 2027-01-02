import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createClient, createExampleAdapter, createHttpAdapter, filterParticipations } from '../../src/AssessorAssignment.Api/wwwroot/js/client.js';
import { createContext } from '../../src/AssessorAssignment.Api/wwwroot/js/context.js';
import { transferProblem, transferLabels } from '../../src/AssessorAssignment.Api/wwwroot/js/assignment-status.js';
import { actionAvailability } from '../../src/AssessorAssignment.Api/wwwroot/js/participant-roster.js';
import { createParticipantSelection, selectionFacts } from '../../src/AssessorAssignment.Api/wwwroot/js/participant-selection.js';
import { loadParticipants } from '../../src/AssessorAssignment.Api/wwwroot/js/participants.js';
const fixture = async name => JSON.parse(await readFile(new URL(`../../docs/examples/${name}.json`, import.meta.url)));
const baseline = await fixture('participations-response');
const assigned = (await fixture('assignment-preserved-details-response')).participation;
const users = (await fixture('users-response')).items;
const mixed = [assigned, ...baseline.items.slice(1)];

test('only current transmission, rejection and timeout problems intersect local roster filters', () => {
  const { participationId, revision } = assigned;
  const row = (status, errorCode) => ({ ...assigned, transfer: { participationId, revision, status, errorCode } });
  const failures = [row('failed', 'publicationFailed'), row('failed', 'externalProcessingFailed'), row('unconfirmed')];
  assert.deepEqual(failures.map(item => transferLabels[transferProblem(item)]),
    ['Verzending mislukt', 'Verwerking mislukt', 'Bevestiging uitgebleven']);
  const others = ['pendingPublication', 'awaitingFeedback', 'confirmed', 'notApplicable', 'superseded', 'unknown']
    .map(status => row(status));
  others.push({ ...assigned, transfer: null }, { ...failures[1], revision: revision + 1 },
    { ...failures[0], participationId: 'other' });
  const filter = { transferIssues: true, q: 'http-001', assignmentFilter: 'assigned', assessorId: assigned.activeAssignment.assessor.assessorId };
  assert.deepEqual(filterParticipations([...failures, ...others], filter), failures);
  for (const other of [{ q: 'other' }, { assignmentFilter: 'withdrawn' }, { assessorId: 'other' }])
    assert.deepEqual(filterParticipations(failures, { ...filter, ...other }), []);
  const ended = { ...failures[1], enrollmentStatus: 'withdrawn', activeAssignment: null, availableActions: ['retryTransfer'] };
  assert.deepEqual(filterParticipations([ended], { transferIssues: true, assignmentFilter: 'withdrawn' }), [ended]);
  const selection = createParticipantSelection([ended]);
  selection.toggle(participationId, true);
  assert.equal(selection.selected.size, 0);
  assert.equal(actionAvailability([ended], 'details'), '');
  assert.ok(actionAvailability([ended], 'assign'));
});

test('participant search matches number/name/current assessor with AND filters and active-relation semantics', () => {
  for (const q of [' http-001 ', 'ADA example', 'alex EXAMPLE']) assert.deepEqual(filterParticipations(mixed, { q }), [assigned]);
  assert.equal(filterParticipations(mixed, { q: 'example', assignmentFilter: 'assigned', assessorId: assigned.activeAssignment.assessor.assessorId }).length, 1);
  assert.equal(filterParticipations(mixed, { q: 'Ben', assignmentFilter: 'assigned' }).length, 0);
  assert.equal(filterParticipations(mixed, { assignmentFilter: 'notAssigned' }).length, 2);
  assert.equal(filterParticipations(mixed, { assignmentFilter: 'withdrawn' }).length, 1);
  assert.equal(filterParticipations([{ ...assigned, assignmentValidity: 'invalid' }], { assignmentFilter: 'assigned' }).length, 1);
  assert.equal(filterParticipations([{ ...assigned, enrollmentStatus: 'withdrawn' }], { assignmentFilter: 'assigned' }).length, 1);
  assert.throws(() => filterParticipations(mixed, { assignmentFilter: 'invalid' }), error => error.status === 400);
  assert.doesNotThrow(() => filterParticipations([{ ...baseline.items[0], student: null }], { q: 'abc' }));
});

test('selection uses ParticipationId, keeps hidden explicit selections and selects only visible enrolled rows', () => {
  const resit = { ...baseline.items[0], participationId: 'separate-attempt', isResit: true };
  const items = [...baseline.items, resit];
  const selection = createParticipantSelection(items);
  selection.toggle(baseline.items[0].participationId, true);
  selection.toggle(resit.participationId, true);
  assert.equal(selection.selected.size, 2);
  assert.equal(selection.view({ q: 'Ben' }).hidden, 2);
  selection.visible([baseline.items[1], baseline.items[3]], true);
  assert.equal(selection.selected.size, 3);
  assert.ok(!selection.selected.has(baseline.items[2].participationId));
  assert.ok(!selection.selected.has(baseline.items[3].participationId));
  selection.visible([resit], false);
  assert.equal(selection.selected.size, 2);
  selection.toggle('unknown', true);
  assert.equal(selection.selected.size, 2);
  selection.clear(); assert.equal(selection.selected.size, 0);
});

test('select-all ignores withdrawn rows and preserves an individually selected termination', () => {
  const participationId = baseline.items[3].participationId;
  const withdrawn = { ...baseline.items[3], activeAssignment: { ...assigned.activeAssignment, participationId },
    assignmentValidity: 'invalid', availableActions: ['terminate'] };
  const selection = createParticipantSelection([assigned, baseline.items[1], withdrawn]);
  const visible = filterParticipations([assigned, baseline.items[1], withdrawn], { assignmentFilter: 'assigned' });

  selection.visible(visible, true);
  assert.deepEqual(selection.rows(), [assigned]);
  selection.toggle(participationId, true);
  selection.visible(visible, false);
  assert.deepEqual(selection.rows(), [withdrawn]);
  assert.equal(actionAvailability(selection.rows(), 'terminate'), '');
  const refreshed = createParticipantSelection(baseline.items, selection.selected);
  assert.deepEqual(refreshed.rows(), [], 'a withdrawn row without an active assignment is no longer selectable');
});

test('selection notices identify removed participations without retaining previous profile data', () => {
  const [first, second, third] = baseline.items;
  const selected = new Set([first.participationId, second.participationId, third.participationId]);
  const current = [{ ...first, student: null, enrollmentStatus: 'withdrawn' }, third];
  assert.deepEqual(createParticipantSelection(baseline.items, selected).refresh(current), [first.participationId, second.participationId]);
  assert.deepEqual([...selected], [third.participationId]);
});

test('return compares only selected attempts, with a separate explicit recovery selection', () => {
  const first = baseline.items[0];
  const resit = { ...first, participationId: 'resit', isResit: true };
  const selected = new Set([first.participationId, resit.participationId]);
  const previous = selectionFacts([first, resit]);
  assert.deepEqual(previous.get(first.participationId), { enrolled: true, assigned: false });
  const current = [assigned, { ...resit, student: null }];
  const restored = createParticipantSelection(current, selected, undefined, previous);
  assert.deepEqual(restored.removed, [first.participationId]);
  assert.deepEqual(restored.rows(), [current[1]]);
  const recovery = createParticipantSelection(current, selected, [assigned.participationId], previous);
  assert.deepEqual(recovery.rows(), [assigned]);
  assert.deepEqual(recovery.removed, []);
});

test('action availability rejects empty, mixed, withdrawn and server-denied selections', () => {
  for (const action of ['assign', 'replace', 'terminate', 'details']) assert.ok(actionAvailability([], action));
  assert.equal(actionAvailability([baseline.items[0], baseline.items[1]], 'assign'), '');
  for (const action of ['replace', 'terminate']) {
    assert.equal(actionAvailability([assigned], action), '');
    assert.ok(actionAvailability([assigned, baseline.items[1]], action));
    assert.ok(actionAvailability([baseline.items[0]], action));
    assert.ok(actionAvailability([{ ...assigned, availableActions: [] }], action));
  }
  assert.ok(actionAvailability([assigned, baseline.items[1]], 'assign'));
  assert.ok(actionAvailability([baseline.items[3]], 'assign'));
  assert.ok(actionAvailability([{ ...baseline.items[0], availableActions: [] }], 'assign'));
  assert.equal(actionAvailability([{ ...assigned, assignmentValidity: 'invalid' }], 'terminate'), '');
  assert.equal(actionAvailability([baseline.items[3]], 'details'), '');
  assert.ok(actionAvailability([assigned, baseline.items[0]], 'details'));
});

test('example reads match the canonical baseline and keep empty sessions and domains separate', async () => {
  const context = createContext(); context.switchUser(users[0]);
  const client = createClient({ context, adapter: createExampleAdapter({ fetchImpl: async path => Response.json(await fixture(path.split('/').at(-1).replace('.json', ''))) }) });
  assert.deepEqual(await client.getParticipations(baseline.session.sessionId), baseline);
  const resit = await fixture('resit-participations-response');
  assert.deepEqual(await client.getParticipations(resit.session.sessionId), resit);
  const portfolio = (await fixture('sessions-response')).items[1];
  assert.deepEqual(await client.getParticipations(portfolio.sessionId), { session: portfolio, items: [], totalCount: 0, asOf: baseline.asOf });
  assert.equal((await client.getParticipations(baseline.session.sessionId, { assignmentFilter: 'withdrawn', q: 'dena' })).totalCount, 1);
  context.switchUser(users[1]);
  await assert.rejects(client.getParticipations(baseline.session.sessionId), error => error.status === 404);
  await assert.rejects(client.getParticipations(portfolio.sessionId), error => error.status === 404);
  const business = await fixture('business-participations-response');
  assert.deepEqual(await client.getParticipations(business.session.sessionId), business);
});

test('HTTP participant request carries exact SessionId, encoded agreed filters and active user; failures have no fallback', async () => {
  const context = createContext(); context.switchUser(users[0]);
  const calls = [];
  const client = createClient({ context, adapter: createHttpAdapter({ fetchImpl: async (path, options) => {
    calls.push({ path, options }); return Response.json({ message: 'Niet toegankelijk' }, { status: 404 });
  } }) });
  await assert.rejects(client.getParticipations(baseline.session.sessionId, { q: ' A&B ', assignmentFilter: 'assigned', assessorId: 'actor' }), error => error.status === 404);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].path, `/api/sessions/${baseline.session.sessionId}/participations?q=A%26B&assignmentFilter=assigned&assessorId=actor`);
  assert.equal(calls[0].options.headers.get('X-Demo-User-Id'), users[0].userId);
});

test('participant loader rejects late response after session or user transition and clears shared selection', async () => {
  for (const transition of ['session', 'user']) {
    const context = createContext(); context.switchUser(users[0]); context.navigate('toetsmomenten', baseline.session.sessionId);
    let resolve;
    const client = createClient({ context, adapter: { request: () => new Promise(done => { resolve = done; }) } });
    const pending = loadParticipants({ client, context, signal: context.capture().signal });
    context.selections.add(baseline.items[0].participationId);
    if (transition === 'session') context.navigate('toetsmomenten', '40e7d2c5-df73-5082-8e9f-b37c012b1707');
    else context.switchUser(users[1]);
    assert.equal(context.selections.size, 0);
    resolve(baseline);
    await assert.rejects(pending, error => error.name === 'AbortError');
  }
});

test('roster header reflects visible enrollments while refresh updates both hidden attempts and filter results', () => {
  const [first, second, third, withdrawn] = baseline.items;
  const shared = new Set([third.participationId]);
  const selection = createParticipantSelection(baseline.items, shared, [first.participationId, 'unknown']);
  assert.deepEqual([...shared], [first.participationId]);
  assert.deepEqual(selection.view().header, { disabled: false, checked: false, indeterminate: true });
  const filter = { q: second.student.studentNumber };
  const subset = selection.view(filter);
  assert.deepEqual(subset.rows, [second]);
  assert.equal(subset.hidden, 1);
  assert.deepEqual(subset.header, { disabled: false, checked: false, indeterminate: false });
  selection.visible(subset.rows, true);
  assert.deepEqual(selection.view(filter).header, { disabled: false, checked: true, indeterminate: false });
  assert.deepEqual(selection.view({ assignmentFilter: 'withdrawn' }).header,
    { disabled: true, checked: false, indeterminate: false });
  const updated = { ...second, revision: second.revision + 1 };
  assert.deepEqual(selection.refresh([withdrawn, third, updated, assigned]), [first.participationId]);
  assert.deepEqual(selection.rows(), [updated]);
  assert.deepEqual(selection.view(filter).rows, [updated]);
  assert.equal(selection.view(filter).hidden, 0);
});
