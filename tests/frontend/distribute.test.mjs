import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { countAssignments, distribute, keepQuantities, proposalTransfers } from '../../src/AssessorAssignment.Api/wwwroot/js/distribute.js';
import { proposalLabels } from '../../src/AssessorAssignment.Api/wwwroot/js/assignment-messages.js';
import { assignmentItems, assignmentScope, groupCandidates, reconcileProposal,
  selectAssessor, chooseAssessor, reviewProposal, resetProposal, remainingGroup } from '../../src/AssessorAssignment.Api/wwwroot/js/bulk-proposal.js';
import { createClient, createExampleAdapter } from '../../src/AssessorAssignment.Api/wwwroot/js/client.js';
import { createContext } from '../../src/AssessorAssignment.Api/wwwroot/js/context.js';
import { createRecoverySelection } from '../../src/AssessorAssignment.Api/wwwroot/js/results.js';

const fixture = async file => JSON.parse(await readFile(new URL(`../../docs/examples/${file}.json`, import.meta.url)));
const baseline = await fixture('participations-response');
const assignedRow = (await fixture('assignment-preserved-details-response')).participation;
const [tech, business] = (await fixture('users-response')).items;
const ids = ['a', 'b', 'c', 'd'];
const eligible = (size, candidates) => new Map(Array.from({ length: size }, (_, i) => [String(i), new Set(candidates)]));
const counts = (proposal, assessors) => {
  const result = countAssignments(proposal);
  return assessors.map(id => result.get(id) ?? 0);
};

test('equal eligibility gives a difference of at most one with or without surplus assessors', () => {
  for (const [size, expected] of [[1, [1]], [5, [5]], [5, [3, 2]], [2, [1, 1, 0]], [25, [9, 8, 8]], [100, [25, 25, 25, 25]]]) {
    const assessors = ids.slice(0, expected.length);
    const input = eligible(size, assessors);
    const proposal = distribute(input, new Set(assessors));
    assert.deepEqual(counts(proposal, assessors), expected);
    assert.deepEqual(proposal, distribute(new Map([...input].reverse()), new Set([...assessors].reverse())));
  }
  assert.equal(distribute(eligible(5, ids), new Set()).size, 0);
});

test('existing loads produce the most even attainable total', () => {
  const assessors = ids.slice(0, 2);
  const distributeWithLoad = (size, existing) => counts(distribute(eligible(size, assessors), new Set(assessors), existing), assessors);
  assert.deepEqual(distributeWithLoad(20, new Map([['a', 10]])), [5, 15]);
  assert.deepEqual(distributeWithLoad(5, new Map([['a', 20]])), [0, 5]);
  assert.deepEqual(distributeWithLoad(5), [3, 2]);
});

test('automatic balancing includes existing loads across four assessors', () => {
  const selected = new Set(ids);
  const existing = new Map([['a', 2], ['b', 5]]);
  const newCounts = counts(distribute(eligible(22, ids), selected, existing), ids);
  assert.equal(newCounts.reduce((sum, newCount) => sum + newCount, 0), 22);
  assert.deepEqual(newCounts.map((count, i) => count + (existing.get(ids[i]) ?? 0)).sort(), [7, 7, 7, 8]);
  assert.deepEqual(counts(distribute(eligible(15, ids), selected, new Map([['a', 15]])), ids), [0, 5, 5, 5]);
});

test('plus and minus prefer the highest donor and lowest recipient and keep earlier quantities fixed', () => {
  const selected = new Set(ids);
  const input = eligible(9, ids);
  const existing = new Map([['a', 6], ['b', 1], ['d', 4]]);
  let proposal = new Map([['0', 'a'], ['1', 'a'], ['2', 'b'], ['3', 'b'], ['4', 'b'],
    ['5', 'c'], ['6', 'c'], ['7', 'd'], ['8', 'd']]);
  const manual = new Map([['0', 'a']]);
  const quantities = new Map();
  function adjust(assessor, step) {
    const plan = proposalTransfers(proposal, input, selected, existing, manual)(assessor, step, id => !quantities.has(id));
    assert.ok(plan);
    assert.equal(plan.length, 1);
    proposal = new Map([...proposal, ...plan]);
    quantities.set(assessor, countAssignments(proposal).get(assessor) ?? 0);
    assert.equal(proposal.size, input.size);
    assert.equal(proposal.get('0'), 'a');
  }
  adjust('b', 1);
  assert.deepEqual(counts(proposal, ids), [1, 4, 2, 2]);
  adjust('b', 1);
  assert.deepEqual(counts(proposal, ids), [1, 5, 2, 1]);
  adjust('d', -1);
  assert.deepEqual(counts(proposal, ids), [1, 5, 3, 0]);
  adjust('d', 1);
  assert.deepEqual(counts(proposal, ids), [1, 5, 2, 1]);
  const adjusted = keepQuantities(distribute(input, selected, existing, manual), input, selected, existing, manual, quantities);
  assert.deepEqual(counts(adjusted, ids), [1, 5, 2, 1]);
  assert.equal(adjusted.get('0'), 'a');
});

test('an indirect transfer preserves the intermediary count and respects restricted candidates and manual choices', () => {
  const selected = new Set(['a', 'b', 'c']);
  const input = new Map([['one', new Set(['a', 'b'])], ['two', new Set(['b', 'c'])]]);
  const proposal = new Map([['one', 'b'], ['two', 'c']]);
  const existing = new Map();
  const moves = proposalTransfers(proposal, input, selected, existing, new Map())('a', 1, id => id !== 'b');
  assert.deepEqual(moves, [['two', 'b'], ['one', 'a']]);
  assert.deepEqual(counts(new Map([...proposal, ...moves]), [...selected]), [1, 1, 0]);
  assert.equal(proposalTransfers(proposal, input, selected, existing, new Map([['one', 'b']]))('a', 1, () => true), null);
  assert.equal(proposalTransfers(proposal, input, selected, existing, new Map())('a', -1, () => true), null);
  assert.equal(keepQuantities(proposal, input, selected, existing, new Map([['one', 'b']]), new Map([['a', 1]])), null);
});

test('no transfers can occur with one assessor or when either endpoint is unavailable', () => {
  const input = eligible(1, ['a']);
  const selected = new Set(['a']);
  const proposal = distribute(input, selected);
  const transfer = proposalTransfers(proposal, input, selected, new Map(), new Map());
  for (const step of [-1, 1]) assert.equal(transfer('a', step, () => true), null);
});

test('assessor eligibility is per participant and automatic choices can move to improve balance', () => {
  const input = new Map([['1', new Set(['a', 'b'])], ['2', new Set(['a'])], ['3', new Set()]]);
  const selected = new Set(['a', 'b']);
  assert.deepEqual(distribute(input, selected), new Map([['1', 'b'], ['2', 'a']]));
  const manual = new Map([['1', 'a'], ['3', 'b']]);
  assert.deepEqual(distribute(input, selected, new Map(), manual), new Map([['1', 'a'], ['2', 'a']]));
  assert.deepEqual(distribute(input, selected, undefined, new Map([['1', 'a'], ['2', 'a']])),
    new Map([['1', 'a'], ['2', 'a']]));
});

test('all-remaining scope uses enrollments, action hints, active relationships and full scoped counts', () => {
  const assigned = { ...assignedRow, assignmentValidity: 'invalid' };
  const rows = [assigned, baseline.items[1], { ...baseline.items[2], availableActions: [] }, baseline.items[3]];
  const scope = assignmentScope(baseline.session, rows, tech);
  assert.equal(scope.retained, 1);
  assert.deepEqual(scope.remaining, [rows[1]]);
  assert.equal(scope.existing.get(assigned.activeAssignment.assessor.assessorId), 1);
  assert.equal(assignmentScope(baseline.session, rows, business).complete, false);
  assert.equal(assignmentScope(baseline.session, rows.slice(1), tech).complete, false);
  assert.equal(assignmentScope(baseline.session, [{ ...assigned, student: null }, ...rows.slice(1)], tech).complete, false);
  assert.equal(assignmentScope({ ...baseline.session, sourceInformation: 'incomplete' }, rows, tech).remaining.length, 0);
});

test('confirmation requires exactly the original open rows, their valid candidates and current revisions', () => {
  const rows = baseline.items.slice(0, 2).map((row, i) => ({ ...row, revision: i ? 4n : 3 }));
  const [a, b] = rows.map(row => row.participationId);
  const candidates = new Map([[a, { ids: new Set(['x']), revision: 3 }], [b, { ids: new Set(['y']), revision: 4n }]]);
  const proposal = new Map([[a, 'x'], [b, 'y']]);
  const selected = new Set(['x', 'y']);
  const build = (scope, choices = proposal) => assignmentItems(scope, choices, candidates, selected, baseline.session.sessionId);
  assert.deepEqual(build(rows), [
    { participationId: a, assessorId: 'x', expectedRevision: 3 },
    { participationId: b, assessorId: 'y', expectedRevision: 4n },
  ]);
  assert.equal(build([rows[0], rows[0]]), null);
  assert.equal(build([assignedRow, rows[1]]), null);
  assert.equal(build(rows, new Map([[a, 'x']])), null);
  assert.equal(build(rows, new Map([[a, 'y'], [b, 'x']])), null);
  candidates.get(b).revision = 5;
  assert.equal(build(rows), null);
  candidates.get(b).revision = undefined;
  assert.equal(build(rows), null);
});

test('group creation retains separate eligibility by ID and rejects inconsistent snapshots', () => {
  const rows = baseline.items.slice(0, 2);
  const scope = assignmentScope(baseline.session, baseline.items, tech);
  const group = { totalCount: 2, items: rows.map((row, i) => ({
    participationId: row.participationId, purpose: 'assign', activeAssignmentId: null,
    currentRevision: row.revision, items: [{ assessorId: ids[i], displayName: ids[i] }], totalCount: 1
  })).reverse() };
  const load = () => groupCandidates(group, rows, scope);
  assert.deepEqual([...load().candidates.values()].map(entry => [...entry.ids]), [['a'], ['b']]);
  group.items[0].currentRevision += 2;
  assert.deepEqual(load(), { error: 'staleAssignments' });
  group.items[0].currentRevision -= 2;
  group.items[1].activeAssignmentId = 'new';
  assert.deepEqual(load(), { error: 'staleAssignments' });
  group.items[1] = group.items[0];
  assert.deepEqual(load(), { error: 'invalidCandidates' });
  group.totalCount++;
  assert.deepEqual(load(), { error: 'incompleteCandidates' });
  assert.equal(proposalLabels[load().error], 'De kandidatenlijst is onvolledig.');
});

test('reconciliation preserves intent, flags revisions and workload, and releases only infeasible quantities', () => {
  const participations = baseline.items.slice(0, 3);
  const [a, b, c] = participations.map(row => row.participationId);
  const selected = new Set(['x', 'y', 'z']);
  const loaded = { candidates: new Map([a, b, c].map(id => [id, { ids: selected }])),
    assessors: new Map([...selected].map(id => [id, id])) };
  const snapshot = { existing: new Map() };
  const state = { selected, snapshot, participations, candidates: loaded.candidates, manual: new Map([[a, 'x']]),
    quantities: new Map([['x', 2], ['y', 1]]), proposal: new Map([[a, 'x'], [b, 'x'], [c, 'y']]) };
  const unchanged = reconcileProposal(state, snapshot, participations, loaded);
  assert.deepEqual(unchanged.warnings, []);
  assert.equal(unchanged.proposal, state.proposal);
  const updated = reconcileProposal(state, { existing: new Map([['x', 4]]) },
    participations.map(row => ({ ...row, revision: row.revision + 2 })), loaded);
  assert.deepEqual(updated.warnings, ['participationsChanged', 'workloadChanged']);
  assert.equal(updated.proposal.get(a), 'x');
  assert.deepEqual(counts(updated.proposal, [...selected]), [2, 1, 0]);
  const smaller = reconcileProposal(state, snapshot, participations.slice(0, 2),
    { ...loaded, candidates: new Map([...loaded.candidates].slice(0, 2)) });
  assert.equal(smaller.proposal.size, 2);
  assert.deepEqual([...smaller.quantities], [['x', 2]]);
  assert.deepEqual(smaller.warnings, ['participationsChanged', 'quantitiesReleased']);
  assert.equal(smaller.warnings.map(code => proposalLabels[code]).join(' '),
    'De inschrijving of toewijzing is gewijzigd. Controleer de resterende deelnemers. Niet alle ingestelde aantallen zijn nog mogelijk.');
});

test('example bulk persists only successful rows and retries with fresh facts, revisions and a new key', async () => {
  const context = createContext();
  context.switchUser(tech);
  const client = createClient({ context, adapter: createExampleAdapter({ fetchImpl: async path =>
    Response.json(await fixture(path.split('/').at(-1).replace('.json', ''))) }) });
  const { items: [session] } = await client.getSessions({ q: 'DEMO-BULK' });
  const baseline = await client.getParticipations(session.sessionId);
  const scope = assignmentScope(session, baseline.items, tech);
  assert.equal(scope.remaining.length, 25);
  assert.equal(scope.retained, 5);
  const [first, second, third] = scope.remaining;
  const { items: assessors } = await client.getCandidates(first.participationId);
  assert.equal(assessors.length, 4);
  const assessorIds = assessors.map(assessor => assessor.assessorId);
  const unavailable = (await fixture('candidates-response')).items[0].assessorId;
  const items = [first, second, third].map(({ participationId, revision }, index) => ({
    participationId, expectedRevision: revision, assessorId: [assessorIds[0], unavailable, assessorIds[2]][index],
  }));
  const result = await client.assign(items);
  assert.deepEqual(result.results.map(row => [row.status, row.errorCode]), [
    ['processed', null], ['failed', 'assessorNotQualified'], ['processed', null],
  ]);
  assert.deepEqual([...createRecoverySelection(result).allowed], [second.participationId]);
  assert.equal((await client.getParticipationHistory(second.participationId)).revision, 0);
  const candidates = await client.getCandidates(second.participationId);
  const retry = await client.assign([{ participationId: second.participationId,
    assessorId: candidates.items[1].assessorId, expectedRevision: candidates.currentRevision }]);
  assert.notEqual(result.requestId, retry.requestId);
  assert.equal(retry.summary.processedCount, 1);
  assert.equal((await client.getSessions({ q: 'DEMO-BULK' })).items[0].validAssignmentCount, 8);
  const after = await client.getParticipations(session.sessionId);
  assert.deepEqual(after.items.slice(0, 5), baseline.items.slice(0, 5));
  for (const [index, row] of [first, second, third].entries()) {
    const history = await client.getParticipationHistory(row.participationId);
    assert.equal(history.revision, 1);
    assert.equal(history.assignments.length, 1);
    assert.equal(history.assignments[0].assessor.assessorId, assessorIds[index]);
    assert.deepEqual(history.audit.map(entry => entry.action), ['created']);
    const detail = await client.getParticipation(row.participationId);
    assert.deepEqual(detail.participation, after.items.find(item => item.participationId === row.participationId));
    assert.equal(detail.participation.transfer.status, 'pendingPublication');
  }
  assert.equal(after.items.at(-1).enrollmentStatus, 'withdrawn');
  const unchanged = { ...items[0], expectedRevision: 1 };
  const withdrawn = { ...items[2], participationId: after.items.at(-1).participationId };
  const followup = await client.assign([unchanged, unchanged, withdrawn, items[2]]);
  assert.deepEqual(followup.results.map(row => [row.status, row.errorCode]), [
    ['unchanged', null], ['skipped', 'duplicateParticipation'], ['failed', 'participationNotEnrolled'],
    ['failed', 'revisionConflict'],
  ]);
  const allFailed = await client.assign([withdrawn, items[2]]);
  assert.equal(allFailed.summary.failedCount, 2);
  assert.deepEqual(await client.getParticipations(session.sessionId), after);
  context.switchUser(business);
  assert.equal((await client.getSessions({ q: 'DEMO-BULK' })).totalCount, 0);
  await assert.rejects(client.getParticipations(session.sessionId), error => error.status === 404);
});

test('manual choices and fixed counts can be declined or reset without mutating the reviewed proposal', () => {
  const { sessionId } = baseline.session;
  const snapshot = assignmentScope(baseline.session, baseline.items, tech);
  const rows = snapshot.remaining.slice(0, 2);
  const candidates = new Map(rows.map(({ participationId, revision }) =>
    [participationId, { ids: new Set(['x', 'y']), revision }]));
  const assessors = new Map([['x', 'Alex'], ['y', 'Bo']]);
  const initial = reconcileProposal({ snapshot, participations: rows, quantities: new Map() },
    snapshot, rows, { candidates, assessors });
  assert.equal(reviewProposal(initial, sessionId).valid, false);
  assert.equal(reviewProposal(initial, sessionId).missing, 2);
  const first = selectAssessor(initial, 'x', true).next;
  const id = rows[0].participationId;
  assert.deepEqual(chooseAssessor(first, id, 'y'), { error: 'unavailableChoice' });
  const balanced = selectAssessor(first, 'y', true).next;
  const review = reviewProposal(balanced, sessionId);
  assert.equal(review.valid, true);
  const fixed = review.adjustment('x', 1)();
  assert.deepEqual([...fixed.quantities], [['x', 2]]);
  assert.equal(reviewProposal(fixed, sessionId).adjustment('x', 1), null);
  assert.deepEqual(chooseAssessor(fixed, id, 'y'), { error: 'choiceConflict' });
  const manual = chooseAssessor(fixed, id, 'x').next;
  const removal = selectAssessor(manual, 'x', false);
  assert.ok(removal.releasesManual && removal.releasesQuantity);
  assert.deepEqual(counts(removal.next.proposal, ['x', 'y']), [0, 2]);
  assert.deepEqual([...manual.manual], [[id, 'x']]);
  assert.deepEqual(counts(manual.proposal, ['x', 'y']), [2, 0]);
  assert.deepEqual(resetProposal(manual), balanced);
  assert.deepEqual([...manual.quantities], [['x', 2]]);
  assert.deepEqual([...balanced.quantities], []);
  assert.equal(reviewProposal(manual, 'another-session').adjustment('x', -1), null);
  const partial = review.adjustment('x', -1)();
  assert.deepEqual(selectAssessor(partial, 'y', false), { error: 'selectionConflict' });
});

test('recovery respects the original order, both attempt IDs and only the reviewed revisions', () => {
  const [first, second, other] = baseline.items;
  const resit = { ...second, student: first.student, isResit: true };
  const ids = [first.participationId, resit.participationId];
  const snapshot = { remaining: [other, resit, first] };
  assert.deepEqual(remainingGroup(ids, snapshot), [first, resit]);
  const revisions = new Map([[ids[0], first.revision + 1], [ids[1], resit.revision]]);
  assert.deepEqual(remainingGroup(ids, snapshot, revisions), [resit]);
});
