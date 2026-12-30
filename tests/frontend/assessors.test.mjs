import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createContext } from '../../src/AssessorAssignment.Api/wwwroot/js/context.js';
import { createClient, createExampleAdapter, createHttpAdapter } from '../../src/AssessorAssignment.Api/wwwroot/js/client.js';
import { validOverview, visibleAssessors } from '../../src/AssessorAssignment.Api/wwwroot/js/assessors.js';
import { concernsAssessors, concernsSession } from '../../src/AssessorAssignment.Api/wwwroot/js/live.js';

const fixture = file => readFile(new URL('../../docs/examples/' + file, import.meta.url), 'utf8').then(JSON.parse);
const { items: users } = await fixture('users-response.json');
function examples() {
  const context = createContext();
  context.switchUser(users[0]);
  const adapter = createExampleAdapter({ fetchImpl: async path => Response.json(await fixture(path.split('/').pop())) });
  return { context, client: createClient({ context, adapter }) };
}

test('all five example domains, unique qualifications and scoped zero counts', async () => {
  const { context, client } = examples();
  for (const [index, user] of users.entries()) {
    context.switchUser(user);
    const data = await client.getAssessors();
    assert.ok(validOverview(data));
    assert.equal(data.totalCount, [7, 1, 0, 0, 0][index]);
    if (index < 2) {
      const alex = data.items.find(p => p.displayName === 'Alex Example');
      assert.equal(alex.activeAssignmentCount, 0);
      assert.deepEqual(alex.qualifiedAssessments.map(t => t.code), index ? ['HTTP-BUS'] : ['HTTP-PORT', 'HTTP-SYS']);
    }
  }
});

test('name or number search combines with qualification and numeric sort', async () => {
  const { client } = examples();
  assert.equal((await client.getAssessors('  aLeX ')).totalCount, 1);
  assert.equal((await client.getAssessors('EMP-002')).items[0].displayName, 'Blair Example');
  assert.equal((await client.getAssessors('unmatched')).totalCount, 0);
  const { items } = await client.getAssessors('emp-');
  const { code } = items.find(p => p.employeeNumber === 'DEMO-EMP-1').qualifiedAssessments[0];
  const counts = asc => visibleAssessors(items, code.toLowerCase(), 'activeAssignmentCount', asc)
    .map(p => p.activeAssignmentCount);
  assert.deepEqual(counts(true), [0, 0, 1, 4]);
  assert.deepEqual(counts(false), [4, 1, 0, 0]);
  assert.equal(visibleAssessors(items, '', 'employeeNumber', true)[0].employeeNumber, 'DEMO-EMP-1');
  assert.equal(visibleAssessors(items, '', 'displayName', false)[0].displayName.startsWith('Dani'), true);
});

test('one assessment code includes Alex and Bas across distinct IDs, code casing and input order', () => {
  // The API has already collapsed Alex's qualifications for A and B to A.
  const [alex, bas, cleo] = [['Alex', 'A', 'ICT-001'], ['Bas', 'B', 'ict-001'], ['Cleo', 'C', 'ICT-002']]
    .map(([displayName, assessmentId, code]) => ({
      assessorId: displayName, employeeNumber: 'EMP-' + displayName, displayName,
      isCertified: true, activeAssignmentCount: 0,
      qualifiedAssessments: [{ assessmentId, code, name: 'Software Engineering' }],
    }));
  for (const items of [[alex, bas, cleo], [cleo, bas, alex]]) {
    assert.ok(validOverview({ items, totalCount: items.length, asOf: '2026-12-14T00:00:00Z' }));
    assert.deepEqual(visibleAssessors(items, 'ict-001', 'displayName', true).map(p => p.displayName), ['Alex', 'Bas']);
  }
});

test('current relations follow single assignment, replacement, correction, termination and group commands', async () => {
  const { context, client } = examples();
  const counts = async () => (await client.getAssessors('Example')).items.map(p => p.activeAssignmentCount);
  const [item] = (await fixture('assignment-request.json')).items;
  const [first, second] = (await client.getAssessors('Example')).items;
  let [row] = (await client.assign([item])).results;
  assert.deepEqual(await counts(), [1, 0, 0]);
  context.switchUser(users[1]);
  assert.deepEqual(await counts(), [0]);
  context.switchUser(users[0]);
  const current = () => ({ participationId: item.participationId, expectedRevision: row.currentRevision,
    expectedActiveAssignmentId: row.assignmentId, reason: 'Controle' });
  [row] = (await client.replace([{ ...current(), replacementAssessorId: second.assessorId, kind: 'replace' }])).results;
  assert.deepEqual(await counts(), [0, 1, 0]);
  [row] = (await client.replace([{ ...current(), replacementAssessorId: first.assessorId, kind: 'correct' }])).results;
  assert.deepEqual(await counts(), [1, 0, 0]);
  await client.terminate([current()]);
  assert.deepEqual(await counts(), [0, 0, 0]);
  const session = (await client.getSessions({ q: 'DEMO-BULK' })).items[0];
  const roster = await client.getParticipations(session.sessionId);
  const people = (await client.getAssessors('DEMO-EMP')).items;
  const command = roster.items.filter(p => !p.revision && p.enrollmentStatus === 'enrolled').slice(0, 4)
    .map(({ participationId }, i) => ({ participationId, expectedRevision: 0, assessorId: people[i % 2].assessorId }));
  assert.equal((await client.assign(command)).summary.processedCount, 4);
  assert.deepEqual((await client.getAssessors('DEMO-EMP')).items.map(p => p.activeAssignmentCount), [6, 3, 0, 0]);
});

test('one scoped GET with encoded q, late response cannot cross a domain switch', async () => {
  const context = createContext();
  context.switchUser(users[0]);
  let release;
  const client = createClient({ context, adapter: createHttpAdapter({ fetchImpl: (path, options) => {
    assert.equal(path, '/api/assessors?q=Jo+%26+Co');
    assert.equal(options.headers.get('X-Demo-User-Id'), users[0].userId);
    return new Promise(resolve => { release = () => resolve(Response.json({})); });
  } }) });
  const pending = client.getAssessors(' Jo & Co ');
  context.switchUser(users[1]);
  release();
  await assert.rejects(pending, { name: 'AbortError' });
});

test('incomplete and duplicate responses never masquerade as valid or empty lists', async () => {
  const data = await fixture('assessors-response.json');
  assert.ok(validOverview(data));
  const person = data.items[0];
  for (const bad of [{ isCertified: false }, { qualifiedAssessments: [] }, { activeAssignmentCount: -1 },
    { displayName: ' ' }, { qualifiedAssessments: [...person.qualifiedAssessments, person.qualifiedAssessments[0]] }]) {
    assert.ok(!validOverview({ ...data, totalCount: 1, items: [{ ...person, ...bad }] }));
  }
  assert.ok(!validOverview({ ...data, totalCount: 2, items: [person, person] }));
  assert.ok(!validOverview({ ...data, asOf: null }));
  assert.ok(!validOverview({ ...data, items: [] }));
});

test('scope includes assignments, staff-only, mixed and fallback hints but excludes publication and student-only hints', () => {
  const only = { kind: 'assessors', sessionIds: [] };
  assert.ok(concernsAssessors(only));
  assert.ok(!concernsSession(only, null) && !concernsSession(only, 'session'));
  for (const kind of ['source', 'roster']) {
    assert.ok(!concernsAssessors({ kind, sessionIds: ['session'] }));
    assert.ok(concernsAssessors({ kind, sessionIds: ['session'], assessors: true }));
    assert.ok(concernsAssessors({ kind, sessionIds: [] }));
  }
  assert.ok(concernsAssessors({ kind: 'assignment', sessionIds: ['session'] }));
});
