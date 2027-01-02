import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createContext } from '../../src/AssessorAssignment.Api/wwwroot/js/context.js';
import { createClient, createExampleAdapter, createHttpAdapter } from '../../src/AssessorAssignment.Api/wwwroot/js/client.js';
import { resultMessage } from '../../src/AssessorAssignment.Api/wwwroot/js/assign.js';
const fixture = async name => JSON.parse(await readFile(new URL(`../../docs/examples/${name}.json`, import.meta.url)));
const users = await fixture('users-response');

test('assignment command sends one contract row, active context and correlation key', async () => {
  const context = createContext(); context.switchUser(users.items[0]);
  const body = await fixture('assignment-request'); let call;
  const client = createClient({ context, adapter: createHttpAdapter({fetchImpl: async (path, options) => {
    call = {path,options};
    return Response.json({ ...await fixture('assignment-result'), requestId: options.headers.get('Idempotency-Key') });
  }}) });
  await client.assign(body.items, '11111111-1111-4111-8111-111111111111');
  assert.equal(call.path, '/api/assignments'); assert.equal(call.options.method, 'POST');
  assert.deepEqual(JSON.parse(call.options.body), body);
  assert.equal(call.options.headers.get('X-Demo-User-Id'), users.items[0].userId);
  assert.equal(call.options.headers.get('Idempotency-Key'), '11111111-1111-4111-8111-111111111111');
});
test('example creation evaluates current revisions and supports the next participant without resetting state', async () => {
  const context = createContext(); context.switchUser(users.items[0]);
  const client = createClient({context, adapter:createExampleAdapter({fetchImpl:async url => Response.json(await fixture(url.split('/').at(-1).replace('.json','')))})});
  const body = await fixture('assignment-request'); const id = body.items[0].participationId;
  assert.equal((await client.getCandidates(id)).items.length, 3);
  assert.equal((await client.assign([{...body.items[0], expectedRevision:77}])).results[0].errorCode, 'revisionConflict');
  assert.equal((await client.assign(body.items)).results[0].status,'processed');
  const baseline = await fixture('participations-response');
  assert.equal((await client.getParticipations(baseline.session.sessionId)).items[0].revision,1);
  const stale = await fixture('assignment-stale-request');
  assert.equal((await client.assign(stale.items)).results[0].errorCode,'revisionConflict');
  const secondId = baseline.items[1].participationId;
  const { items: candidates } = await client.getCandidates(secondId);
  assert.equal(candidates.length, 3);
  assert.equal((await client.assign([{ participationId: secondId, assessorId: candidates[2].assessorId, expectedRevision: 0 }])).results[0].status, 'processed');
  const refreshed = await client.getParticipations(baseline.session.sessionId);
  assert.deepEqual(refreshed.items.map(row => row.revision), [1, 1, 0, 0]);
  assert.equal(refreshed.session.validAssignmentCount, 2);
  assert.equal((await fixture('participations-response')).items[0].revision,0);
});
test('local registration and transfer status remain separate; documented reasons survive', async () => {
  assert.match(resultMessage(await fixture('assignment-result')), /lokaal geregistreerd.*wacht op verzending/);
  assert.match(resultMessage(await fixture('assignment-stale-result')), /gewijzigd/);
  for (const code of ['assessorNotQualified','participationNotEnrolled','assignmentAlreadyExists','otherValidation']) {
    assert.doesNotMatch(resultMessage({results:[{status:'failed',errorCode:code,message:'Server reason'}]}), /Server reason/);
  }
});
