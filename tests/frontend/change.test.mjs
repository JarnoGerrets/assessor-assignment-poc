import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createContext } from '../../src/AssessorAssignment.Api/wwwroot/js/context.js';
import { createClient, createExampleAdapter, createHttpAdapter } from '../../src/AssessorAssignment.Api/wwwroot/js/client.js';
import { actionAvailability, createParticipantSelection } from '../../src/AssessorAssignment.Api/wwwroot/js/participants.js';

const fixture = async name => JSON.parse(await readFile(new URL(`../../docs/examples/${name}.json`, import.meta.url)));
const { items: users } = await fixture('users-response');
const preserved = await fixture('assignment-preserved-details-response');
const key = '11111111-1111-4111-8111-111111111111';

test('HTTP changes send the canonical bodies, candidate purposes, context and correlation', async () => {
  const context = createContext();
  context.switchUser(users[0]);
  const calls = [];
  const client = createClient({ context, adapter: createHttpAdapter({ fetchImpl: async (path, options) => {
    calls.push({ path, ...options });
    return Response.json({});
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
      return Response.json({});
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

test('example lifecycle runs replacement and correction alternatives, preserves a failed relationship and ends it via termination', async () => {
  for (const name of ['replacement', 'correction']) {
    const context = createContext();
    context.switchUser(users[0]);
    const client = createClient({ context, adapter: createExampleAdapter({ fetchImpl: async path =>
      Response.json(await fixture(path.split('/').at(-1).replace('.json', ''))) }) });
    await client.assign((await fixture('assignment-request')).items);
    const id = preserved.participation.participationId;
    const sessionId = preserved.session.sessionId;
    const current = async () => (await client.getParticipations(sessionId)).items.find(row => row.participationId === id);
    const initial = await current();
    const body = await fixture(`${name}-request`);
    const [item] = body.items;
    assert.equal((await client.getCandidates(id, item.kind)).purpose, item.kind);
    await assert.rejects(client.replace([{ ...item, expectedActiveAssignmentId: 'stale' }]), { status: 501 });
    await assert.rejects(client.replace([{ ...item, reason: '   ' }]), { status: 501 });
    assert.equal((await client.replace((await fixture('replacement-failed-request')).items)).results[0].errorCode, 'assessorNotQualified');
    assert.deepEqual(await current(), initial);
    const replaced = await client.replace([{ ...item, reason: 'Actuele zakelijke reden' }], key);
    assert.deepEqual(replaced, { ...(await fixture(`${name}-result`)), requestId: key });
    assert.equal((await current()).activeAssignment.assessor.assessorId, item.replacementAssessorId);
    assert.equal((await current()).revision, 2);
    const termination = await fixture('termination-request');
    assert.deepEqual(await client.terminate(termination.items, key), { ...(await fixture('termination-result')), requestId: key });
    assert.deepEqual(await current(), (await fixture('participation-details-response')).participation);
    await assert.rejects(client.terminate(termination.items), { status: 501 });
    context.switchUser(users[1]);
    await assert.rejects(client.getCandidates(id, 'replace'), { status: 404 });
  }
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
