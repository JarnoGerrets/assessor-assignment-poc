import { setupDocument } from './dialog-dom.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { setImmediate } from 'node:timers/promises';
import { createContext } from '../../src/AssessorAssignment.Api/wwwroot/js/context.js';
import { openAssignment } from '../../src/AssessorAssignment.Api/wwwroot/js/assign.js';
import { openAssignmentChange } from '../../src/AssessorAssignment.Api/wwwroot/js/change.js';

const fixture = async name => JSON.parse(await readFile(new URL(`../../docs/examples/${name}-response.json`, import.meta.url)));
const { items: [a, b, c] } = await fixture('candidates');
const { items: users } = await fixture('users');
const { items: [first, second], session } = await fixture('participations');

function assigned(row, assessor, revision) {
  return { ...row, revision, availableActions: ['replace', 'correct', 'terminate'], assignmentValidity: 'valid',
    activeAssignment: { assignmentId: row.participationId + revision, assessor } };
}
function roster(items) { return { session, items, totalCount: items.length }; }
function response(row, purpose = 'assign') {
  const items = [a, b, c].filter(item => item !== row.activeAssignment?.assessor);
  return { participationId: row.participationId, currentRevision: row.revision, purpose,
    activeAssignmentId: row.activeAssignment?.assignmentId ?? null, items, totalCount: items.length };
}
function setup(rows = [first], kind = 'assign') {
  setupDocument();
  const context = createContext();
  context.switchUser(users[0]);
  const requests = [], sent = [];
  function read() {
    const request = Promise.withResolvers();
    requests.push(request);
    return request.promise; // Transport deliberately ignores abort.
  }
  const write = items => { sent.push(items); return new Promise(() => {}); };
  const client = { getCandidates: read, getSessionCandidates: read, assign: write, replace: write, terminate: write };
  const options = { context, client, session };
  if (kind === 'assign') openAssignment({ ...options, participation: rows[0] });
  else openAssignmentChange({ ...options, participations: rows, kind: kind === 'terminate' ? kind : 'change' });
  const dialog = document.body.querySelector('dialog');
  const confirm = dialog.querySelector('.primary');
  const select = dialog.querySelector('select');
  const review = dialog.querySelector('.review-change');
  const reason = dialog.querySelector('textarea');
  const radios = dialog.querySelector('.change-types')?.children.slice(1).map(label => label.querySelector('input'));
  function changeKind(type) {
    for (const radio of radios) radio.checked = radio.value === type;
    return radios.find(radio => radio.checked).onchange();
  }
  if (radios) changeKind(kind);
  if (reason) { reason.value = 'Rooster aangepast'; reason.oninput(); }
  return { dialog, context, sent, requests, select, confirm, reason, changeKind,
    choose(candidate) {
      assert.ok(select.children.some(item => item.value === candidate.assessorId));
      select.value = candidate.assessorId;
      select.onchange();
    },
    acknowledge() { review.checked = true; review.onchange(); },
    submit() { confirm.parentElement.onsubmit({ preventDefault() {}, submitter: confirm }); },
  };
}

test('R01 S04 blocks the previous choice while candidates for revision 2 are pending', async () => {
  const ui = setup();
  ui.requests[0].resolve(response(first));
  await setImmediate();
  ui.choose(a);
  assert.equal(ui.confirm.disabled, false);
  const current = { ...first, revision: 2 };
  const pending = ui.dialog.refreshLive(roster([current]));
  ui.submit();
  console.log('S04 roster 0 -> 2, POSTs during load', ui.sent.length, 'phase', ui.dialog.dataset.phase);
  assert.equal(ui.sent.length, 0);
  assert.equal(ui.confirm.disabled, true);
  ui.requests[1].resolve(response(current));
  await pending;
  assert.equal(ui.confirm.disabled, true);
  ui.choose(b);
  ui.acknowledge();
  ui.submit();
  ui.submit();
  assert.deepEqual(ui.sent, [[{ participationId: first.participationId, expectedRevision: 2, assessorId: b.assessorId }]]);
});

for (const kind of ['replace', 'correct']) for (const count of [1, 2]) {
  test(`R01 S05 ${kind} (${count}) immediately excludes B when A becomes B`, async () => {
    const rows = [first, second].slice(0, count).map(row => assigned(row, a, 1));
    const ui = setup(rows, kind);
    const answer = rows => count === 1 ? response(rows[0], kind) : roster(rows.map(row => response(row, kind)).reverse());
    ui.requests[0].resolve(answer(rows));
    await setImmediate();
    ui.choose(b);
    assert.equal(ui.confirm.disabled, false);
    const current = [assigned(first, b, 2), ...rows.slice(1)];
    const pending = ui.dialog.refreshLive(roster(current));
    ui.acknowledge();
    ui.submit();
    console.log(kind, count, 'roster A/1 -> B/2, POSTs during load', ui.sent.length,
      'B -> B', ui.sent[0]?.[0].replacementAssessorId === b.assessorId, 'phase', ui.dialog.dataset.phase);
    assert.equal(ui.sent.length, 0);
    assert.equal(ui.confirm.disabled, true);
    assert.ok(!ui.select.children.some(item => item.value === b.assessorId));
    ui.requests[1].resolve(answer(current));
    await pending;
    assert.equal(ui.confirm.disabled, true);
    ui.choose(c);
    ui.acknowledge();
    ui.submit();
    ui.submit();
    assert.equal(ui.sent.length, 1);
    assert.deepEqual(ui.sent[0], current.map(row => ({ participationId: row.participationId, expectedRevision: row.revision,
      expectedActiveAssignmentId: row.activeAssignment.assignmentId, replacementAssessorId: c.assessorId,
      kind, reason: 'Rooster aangepast' })));
  });
}

test('S04 ignores both a late initial answer and a stale reply to the newest request', async () => {
  const ui = setup();
  const current = { ...first, revision: 2 };
  const pending = ui.dialog.refreshLive(roster([current]));
  ui.requests[0].resolve(response(first));
  await setImmediate();
  assert.equal(ui.dialog.dataset.phase, 'loading');
  ui.requests[1].resolve(response(first));
  await pending;
  assert.equal(ui.select.disabled, true);
  assert.match(ui.dialog.querySelector('.assignment-dialog-status').textContent, /gewijzigd/);
  ui.acknowledge();
  ui.submit();
  assert.equal(ui.sent.length, 0);
  for (const mismatch of [{ purpose: 'correct' }, { participationId: second.participationId }, { activeAssignmentId: 'stale' }]) {
    const refresh = ui.dialog.refreshLive(roster([current]));
    ui.requests.at(-1).resolve({ ...response(current), ...mismatch });
    await refresh;
    assert.equal(ui.confirm.disabled, true);
    assert.equal(ui.select.disabled, true);
  }
});

test('S04 rechecks a suspended choice only for the identical returning participation', async () => {
  for (const revision of [0, 2]) {
    const ui = setup();
    ui.requests[0].resolve(response(first));
    await setImmediate();
    ui.choose(b);
    await ui.dialog.refreshLive(roster([]));
    await ui.dialog.refreshLive(roster([]));
    assert.equal(ui.select.disabled, true);
    assert.equal(ui.confirm.disabled, true);
    const row = { ...first, revision };
    const fresh = ui.dialog.refreshLive(roster([row]));
    assert.equal(ui.confirm.disabled, true);
    ui.requests[1].resolve(response(row));
    await fresh;
    assert.equal(ui.select.value, revision === 0 ? b.assessorId : '');
    assert.equal(ui.confirm.disabled, revision !== 0);
  }
});

test('S05 changing purpose and selection supersedes pending reads even when they ignore abort', async () => {
  const rows = [first, second].map(row => assigned(row, a, 1));
  const ui = setup(rows, 'replace');
  const correction = ui.changeKind('correct');
  const checkbox = ui.dialog.querySelector('.assignment-group').children[1].querySelector('input');
  checkbox.checked = false;
  checkbox.onchange();
  ui.requests[2].resolve(response(rows[0], 'correct'));
  await setImmediate();
  ui.choose(c);
  ui.requests[1].reject(new Error('stale'));
  await correction;
  ui.requests[0].resolve(roster(rows.map(row => response(row, 'replace'))));
  await setImmediate();
  assert.equal(ui.dialog.dataset.phase, 'ready');
  ui.submit();
  assert.equal(ui.sent[0].length, 1);
  assert.equal(ui.sent[0][0].kind, 'correct');
  assert.equal(ui.sent[0][0].participationId, first.participationId);
});

test('S05 a failed roster read blocks confirmation even after a purpose or reason change', async () => {
  const row = assigned(first, a, 1);
  const ui = setup([row], 'replace');
  ui.requests[0].resolve(response(row, 'replace'));
  await setImmediate();
  ui.choose(c);
  const pending = Promise.withResolvers();
  ui.dialog.awaitRoster(pending.promise);
  assert.equal(ui.confirm.disabled, true);
  pending.reject(new Error('offline'));
  await setImmediate();
  await ui.changeKind('correct');
  ui.reason.oninput();
  ui.submit();
  assert.equal(ui.requests.length, 1);
  assert.equal(ui.sent.length, 0);
  assert.equal(ui.dialog.dataset.phase, 'roster');
  assert.match(ui.dialog.querySelector('.assignment-dialog-status').textContent, /verversen mislukt/);
});

test('S07 termination requires a profile and review on recovery, never a candidate read', async () => {
  const row = { ...assigned(first, a, 1), enrollmentStatus: 'withdrawn', availableActions: ['terminate'] };
  const ui = setup([row], 'terminate');
  assert.equal(ui.confirm.disabled, false);
  await ui.dialog.refreshLive(roster([{ ...row, student: null }]));
  assert.match(ui.dialog.querySelector('.assignment-review').querySelector('span').textContent, /studentprofiel ontbreekt/);
  ui.acknowledge();
  ui.submit();
  assert.equal(ui.sent.length, 0);
  await ui.dialog.refreshLive(roster([row]));
  assert.equal(ui.confirm.disabled, true);
  ui.acknowledge();
  ui.submit();
  ui.submit();
  assert.equal(ui.requests.length, 0);
  assert.deepEqual(ui.sent, [[{ participationId: first.participationId, expectedRevision: 1,
    expectedActiveAssignmentId: row.activeAssignment.assignmentId, reason: 'Rooster aangepast' }]]);
});

test('close and context switch neutralize a late candidate response and detached submit handler', async () => {
  for (const dismiss of [ui => ui.dialog.close(), ui => ui.context.switchUser(users[1])]) {
    const ui = setup();
    dismiss(ui);
    ui.requests[0].resolve(response(first));
    await setImmediate();
    ui.submit();
    assert.equal(ui.dialog.dataset.phase, 'closed');
    assert.equal(ui.select.disabled, true);
    assert.equal(ui.sent.length, 0);
  }
});

test('S04 a reused roster object cannot advance the reviewed revision in place', async () => {
  const row = structuredClone(first);
  const ui = setup([row]);
  ui.requests[0].resolve(response(row));
  await setImmediate();
  ui.choose(a);
  row.revision = 2;
  const pending = ui.dialog.refreshLive(roster([row]));
  ui.requests[1].resolve(response(row));
  await pending;
  assert.equal(ui.select.value, '');
  ui.choose(c);
  assert.equal(ui.confirm.disabled, true);
  assert.equal(ui.dialog.querySelector('.assignment-review').hidden, false);
});

test('submit rechecks a reason changed without an input event', () => {
  const ui = setup([assigned(first, a, 1)], 'terminate');
  assert.equal(ui.confirm.disabled, false);
  ui.reason.value = '   ';
  ui.submit();
  assert.equal(ui.sent.length, 0);
  assert.equal(ui.confirm.disabled, true);
  assert.equal(ui.dialog.dataset.phase, 'checking');
});
