import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setImmediate } from 'node:timers/promises';
import { createContext } from '../../src/AssessorAssignment.Api/wwwroot/js/context.js';
import { createClient, createHttpAdapter } from '../../src/AssessorAssignment.Api/wwwroot/js/client.js';
import { setupDocument, Element } from './dialog-dom.mjs';
import { loadParticipants } from '../../src/AssessorAssignment.Api/wwwroot/js/participants.js';

test('S08 a late recovery read cannot reopen termination after a newer live revision', async () => {
  setupDocument();
  document.createElementNS = (_, tag) => new Element(tag);
  document.querySelector = () => document.body.children.find(el => el.tag === 'dialog' && el.open);
  document.activeElement = document.body;
  const fixture = name => JSON.parse(readFileSync('docs/examples/' + name + '.json', 'utf8'));
  const roster = fixture('participations-response');
  const original = fixture('assignment-preserved-details-response').participation;
  const context = createContext('toetsmomenten', roster.session.sessionId);
  context.switchUser(fixture('users-response').items[0]);
  const [a, b] = roster.items;
  for (const row of [a, b]) Object.assign(row, {
    revision: 1, assignmentValidity: 'valid', availableActions: ['terminate'],
    activeAssignment: { ...original.activeAssignment, participationId: row.participationId, assignmentId: crypto.randomUUID() },
    transfer: { ...original.transfer, participationId: row.participationId, eventId: crypto.randomUUID() },
  });
  Object.assign(roster.session, { validAssignmentCount: 2, missingAssignmentCount: 1 });
  const newer = structuredClone(roster);
  for (const row of newer.items.slice(0, 2)) Object.assign(row, {
    revision: 2, activeAssignment: null, assignmentValidity: 'notAssigned', availableActions: ['assign'],
    transfer: { ...row.transfer, revision: 2, eventId: crypto.randomUUID() },
  });
  Object.assign(newer.session, { validAssignmentCount: 0, missingAssignmentCount: 3 });
  const earlier = structuredClone(newer);
  earlier.items[1] = b;
  Object.assign(earlier.session, { validAssignmentCount: 1, missingAssignmentCount: 2 });
  const oldRead = Promise.withResolvers();
  let gets = 0, posts = 0;
  const client = createClient({ context, adapter: createHttpAdapter({ async fetchImpl(path, { method, headers }) {
    if (method === 'GET') return Response.json(await [roster, oldRead.promise, newer][gets++]);
    posts++;
    assert.equal(posts, 1);
    return Response.json({
      requestId: headers.get('Idempotency-Key'),
      summary: { totalSubmitted: 2, processedCount: 1, failedCount: 1, skippedCount: 0, unchangedCount: 0 },
      results: earlier.items.slice(0, 2).map((row, i) => ({
        rowIndex: i, participationId: row.participationId, student: row.student, currentRevision: row.revision,
        assignmentId: row.activeAssignment?.assignmentId ?? null, transfer: row.transfer,
        status: i ? 'failed' : 'processed', errorCode: i ? 'temporaryWriteConflict' : null, message: i ? 'Conflict' : 'OK',
      })),
    });
  } }) });
  function submit() {
    const dialog = document.querySelector('dialog[open]');
    const reason = dialog.querySelector('textarea');
    reason.value = 'Stop'; reason.oninput();
    const submitter = dialog.querySelector('.primary');
    assert.equal(submitter.disabled, false);
    submitter.parentElement.onsubmit({ preventDefault() {}, submitter });
  }
  const initial = await loadParticipants({ client, context, rosterDetails: true, initialSelection: [a.participationId, b.participationId] });
  document.body.append(initial);
  initial.querySelector('.participant-actions').children.find(el => el.dataset.action === 'terminate').onclick();
  submit();
  await setImmediate();
  const results = document.body.children[0];
  const checkbox = results.querySelector('.result-table').querySelector('input');
  checkbox.checked = true; checkbox.onchange();
  const waiting = results.querySelector('.result-actions').querySelector('button').onclick();
  assert.equal(gets, 2);
  await results.refreshLive();
  oldRead.resolve(earlier);
  await waiting;
  if (document.querySelector('dialog[open]')) submit();
  assert.equal(posts, 1);
  assert.equal(gets, 3);
  assert.equal(document.querySelector('dialog[open]'), undefined);
  assert.match(results.querySelector('.error').textContent, /gewijzigd/);
  results.dispose();
});
