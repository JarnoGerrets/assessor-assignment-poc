import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { setImmediate } from 'node:timers/promises';
import { setupDocument } from './dialog-dom.mjs';
import { createContext } from '../../src/AssessorAssignment.Api/wwwroot/js/context.js';
import { createClient, createExampleAdapter, createHttpAdapter } from '../../src/AssessorAssignment.Api/wwwroot/js/client.js';
import { loadParticipants } from '../../src/AssessorAssignment.Api/wwwroot/js/participants.js';
import { createRecoverySelection } from '../../src/AssessorAssignment.Api/wwwroot/js/results.js';

const fixture = async name => JSON.parse(await readFile(new URL(`../../docs/examples/${name}.json`, import.meta.url)));
const baseline = await fixture('participations-response');
const candidates = await fixture('candidates-response');
const user = (await fixture('users-response')).items[0];
function clientFor(fetchImpl) {
  const context = createContext('participants', baseline.session.sessionId);
  context.switchUser(user);
  return { context, client: createClient({ context, adapter: createHttpAdapter({ fetchImpl }) }) };
}

test('R03 interrupted POST and failed GET retain the warning until retry reads the roster, without replay', async () => {
  setupDocument();
  const calls = [];
  const options = clientFor(async (url, { method }) => {
    calls.push(method);
    if (url.endsWith('candidates')) return Response.json(candidates);
    if (method === 'POST') throw new Error('Connection lost');
    if (calls.length === 4) return Response.json({}, { status: 503 });
    return Response.json(baseline);
  });
  const initialSelection = [baseline.items[0].participationId];
  const roster = await loadParticipants({ ...options, initialSelection });
  document.body.append(roster);
  const assign = roster.querySelector('.participant-actions').children.find(button => button.dataset.action === 'assign');
  assert.equal(assign.disabled, false);
  assign.onclick();
  await setImmediate();
  const dialog = document.body.querySelector('dialog');
  const select = dialog.querySelector('select');
  select.value = candidates.items[0].assessorId;
  select.onchange();
  const submitter = dialog.querySelector('.primary');
  assert.equal(submitter.disabled, false);
  submitter.parentElement.onsubmit({ preventDefault() {}, submitter });
  await setImmediate();
  assert.deepEqual(calls, ['GET', 'GET', 'POST', 'GET']);
  const failure = document.body.children[0];
  const message = failure.querySelector('p').textContent;
  assert.match(failure.querySelector('.error').textContent, /Laden mislukt/);
  assert.match(message, /Uitkomst niet bevestigd/);
  assert.doesNotMatch(message, /opnieuw opgehaald/);
  failure.querySelector('button').dispatchEvent(new Event('click'));
  await setImmediate();
  assert.deepEqual(calls, ['GET', 'GET', 'POST', 'GET', 'GET']);
  assert.match(document.body.querySelector('.participants').querySelector('p').textContent,
    /Uitkomst niet bevestigd.*opnieuw opgehaald/);
});

test('R04 foreign participation in a successful response never reaches S08', async () => {
  const { items } = await fixture('assignment-request');
  const result = await fixture('assignment-result');
  result.results[0].participationId = baseline.items[1].participationId;
  result.results[0].student.displayName = 'Vreemde naam';
  const { client } = clientFor(() => Response.json(result));
  await assert.rejects(client.assign(items, result.requestId), { message: 'Ongeldig verwerkingsantwoord.' });
});

test('R04 reject partial, reordered or contradictory rows and every inconsistent summary counter', async () => {
  const { items } = await fixture('bulk-request');
  const result = await fixture('bulk-result');
  const cases = {
    'missing request ID': value => delete value.requestId,
    'foreign request': value => value.requestId = items[0].participationId,
    'missing summary': value => delete value.summary,
    'missing row': value => value.results.pop(),
    'extra row': value => value.results.push(value.results[0]),
    'swapped rows': value => value.results.reverse(),
    'swapped participants': value => {
      const [a, b] = value.results;
      value.results.splice(0, 2, { ...b, rowIndex: 0 }, { ...a, rowIndex: 1 });
    },
    'duplicate index': value => value.results[1].rowIndex = 0,
    'text index': value => value.results[1].rowIndex = '1',
    'foreign failed row': value => value.results[2].participationId = items[0].participationId,
    'foreign transfer': value => value.results[1].transfer.participationId = items[0].participationId,
    'missing event': value => value.results[0].transfer.eventId = null,
    'false confirmation': value => Object.assign(value.results[0].transfer, { status: 'confirmed', errorCode: 'feedbackTimeout' }),
    'manual publication retry': value => Object.assign(value.results[0].transfer,
      { status: 'failed', retryAllowed: true, errorCode: 'publicationFailed' }),
    'missing transfer': value => value.results[0].transfer = null,
    'retry of pending transfer': value => value.results[0].transfer.retryAllowed = true,
    'foreign revision': value => value.results[0].currentRevision++,
    'unknown status': value => value.results[1].status = 'accepted',
    'missing failure reason': value => value.results[2].errorCode = null,
    'processed with error': value => value.results[1].errorCode = 'revisionConflict',
    'missing student': value => delete value.results[1].student,
    'false duplicate': value => {
      Object.assign(value.results[2], { status: 'skipped', errorCode: 'duplicateParticipation' });
      Object.assign(value.summary, { failedCount: 0, skippedCount: 1 });
    },
  };
  for (const key of Object.keys(result.summary)) cases[key] = value => value.summary[key]++;
  for (const [label, change] of Object.entries(cases)) {
    const response = structuredClone(result);
    change(response);
    const { client } = clientFor(() => Response.json(response));
    await assert.rejects(client.assign(items, result.requestId), { message: 'Ongeldig verwerkingsantwoord.' }, label);
  }
});

test('R04 a redacted duplicate stays hidden and a visible write conflict without a transfer can be reviewed', async () => {
  const { items } = await fixture('redacted-request');
  const result = await fixture('redacted-result');
  items.push({ ...items[0], participationId: items[0].participationId.toUpperCase() });
  result.results.push({ ...result.results[0], rowIndex: 1, status: 'skipped', errorCode: 'duplicateParticipation' });
  Object.assign(result.summary, { totalSubmitted: 2, skippedCount: 1 });
  const { client } = clientFor(() => Response.json(result));
  const redacted = await client.assign(items, result.requestId);
  assert.equal(createRecoverySelection(redacted).allowed.size, 0);
  result.results[1].student = baseline.items[0].student;
  await assert.rejects(client.assign(items, result.requestId), /Ongeldig verwerkingsantwoord/);

  const { items: assignment } = await fixture('assignment-request');
  const conflict = await fixture('assignment-stale-result');
  Object.assign(conflict.results[0], { errorCode: 'temporaryWriteConflict', transfer: null });
  const visible = await clientFor(() => Response.json(conflict)).client.assign(assignment, conflict.requestId);
  assert.deepEqual([...createRecoverySelection(visible).allowed], [assignment[0].participationId]);
});

test('R04 correlate against the original body across asynchronous reads, with case-insensitive UUIDs', async () => {
  const { items } = await fixture('duplicate-request');
  const result = await fixture('duplicate-result');
  const id = items[0].participationId;
  result.results[0].participationId = id.toUpperCase();
  result.results[1].transfer.participationId = id.toUpperCase();
  const { client } = clientFor(() => Response.json(result));
  items[1].participationId = id.toUpperCase();
  const pending = client.assign(items, result.requestId.toUpperCase(), baseline.items);
  items[0].participationId = items[0].assessorId;
  const { results } = await pending;
  assert.deepEqual(results.map(row => row.status), ['unchanged', 'skipped']);
  for (const [index, row] of results.entries()) {
    const expected = index ? id.toUpperCase() : id;
    assert.equal(row.participationId, expected);
    assert.equal(row.transfer.participationId, expected);
  }
  items[0].participationId = id;
  result.results[1] = { ...result.results[0], rowIndex: 1 };
  Object.assign(result.summary, { unchangedCount: 2, skippedCount: 0 });
  await assert.rejects(client.assign(items, result.requestId), /Ongeldig verwerkingsantwoord/);
});

test('R04 the same correlation guard covers change commands and examples, excluding the standalone gallery', async () => {
  for (const [name, method] of [['replacement', 'replace'], ['correction', 'replace'], ['termination', 'terminate']]) {
    const { items } = await fixture(name + '-request');
    const result = await fixture(name + '-result');
    const { client } = clientFor(() => Response.json(result));
    await assert.rejects(client[method](items), /Ongeldig verwerkingsantwoord/);
  }
  const context = createContext();
  context.switchUser(user);
  const adapter = createExampleAdapter({ fetchImpl: async path =>
    Response.json(await fixture(path.split('/').at(-1).replace('.json', ''))) });
  const request = adapter.request;
  adapter.request = async (path, options) => {
    const response = await request(path, options);
    if (options.method === 'POST') response.summary.processedCount++;
    return response;
  };
  const client = createClient({ context, adapter });
  const { items } = await fixture('assignment-request');
  await assert.rejects(client.assign(items), /Ongeldig verwerkingsantwoord/);
  assert.deepEqual(await client.request('/api/example-results?name=bulk-result'), await fixture('bulk-result'));
});

test('R04 reject a foreign student on the right participation, stale identity and incomplete failures', async () => {
  for (const [name, method, corrupt] of [
    ['assignment', 'assign', row => row.student = baseline.items[1].student],
    ['replacement', 'replace', (row, item) => row.assignmentId = item.expectedActiveAssignmentId],
    ['duplicate', 'assign', row => row.assignmentId = crypto.randomUUID()],
    ['assignment-stale', 'assign', row => Object.assign(row, { currentRevision: null, assignmentId: null, transfer: null })],
  ]) {
    const { items } = await fixture((name === 'assignment-stale' ? 'assignment' : name) + '-request');
    const result = await fixture(name + '-result');
    corrupt(result.results.at(-1), items.at(-1));
    const { client } = clientFor(() => Response.json(result));
    await assert.rejects(client[method](items, result.requestId, baseline.items), /Ongeldig verwerkingsantwoord/, name);
  }
});

test('S06 rejects an incomplete recovery read before announcing a refresh', async () => {
  setupDocument();
  const { loadDetails } = await import('../../src/AssessorAssignment.Api/wwwroot/js/details.js');
  const options = clientFor(() => Response.json({ ...baseline, totalCount: 0 }));
  await assert.rejects(loadDetails({ ...options, sessionId: baseline.session.sessionId,
    participationId: baseline.items[0].participationId, rosterDetails: true, recovering: true }),
  /ongeldig formaat/);
});
