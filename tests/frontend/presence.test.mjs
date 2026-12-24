import test from 'node:test';
import assert from 'node:assert/strict';
import { presenceState, presenceText } from '../../src/AssessorAssignment.Api/wwwroot/js/presence.js';

test('Dutch peer status is hidden when empty and shows every supplied name', () => {
  assert.equal(presenceText([]), '');
  assert.equal(presenceText(['Bas']), 'Bas heeft dit toetsmoment ook geopend.');
  assert.equal(presenceText(['Bas', 'Jarno']), 'Bas en Jarno hebben dit toetsmoment ook geopend.');
  assert.equal(presenceText(['Bas', 'Jarno', 'Sam']), 'Bas, Jarno en Sam hebben dit toetsmoment ook geopend.');
});

test('direct entry waits for Ready and a stale visit or out-of-order snapshot cannot replace the current one', async () => {
  const calls = [];
  let text;
  const state = presenceState((id, visit) => { calls.push({ id, visit }); return true; }, next => text = next);
  await state.select('A');
  assert.equal(calls.length, 0);
  await state.ready();
  await state.select('A');
  await state.select('B');
  await state.select('A');
  assert.deepEqual(calls.map(c => c.id), ['A', 'B', 'A']);
  state.changed({ visit: calls[0].visit, version: 1, names: ['Stale'] });
  assert.equal(text, '');
  state.changed({ visit: calls[2].visit, version: 3, names: ['Bas'] });
  state.changed({ visit: calls[2].visit, version: 2, names: [] });
  assert.equal(text, presenceText(['Bas']));
  await state.select(null);
  await state.select(null);
  assert.equal(text, '');
  assert.equal(calls.length, 4);
  assert.equal(calls.at(-1).id, null);
});

test('late denial, disconnect and reconnect never restore a previous session or old names', async () => {
  const calls = [];
  let release, text;
  const state = presenceState((id, visit) => {
    calls.push({ id, visit });
    return id === 'A' ? new Promise(resolve => { release = resolve; }) : true;
  }, next => text = next);
  state.ready();
  const slow = state.select('A');
  await state.select('B');
  state.changed({ visit: calls[1].visit, version: 5, names: ['Jarno'] });
  release(false);
  await slow;
  assert.equal(text, presenceText(['Jarno']));
  state.lost();
  state.changed({ visit: calls[1].visit, version: 6, names: ['Bas'] });
  assert.match(text, /onbekend/);
  await state.select('C');
  assert.match(text, /onbekend/);
  await state.ready();
  await state.resume();
  assert.deepEqual(calls.map(c => c.id), ['A', 'B', 'C']);
  state.changed({ visit: calls[2].visit, version: 1, names: [] });
  assert.equal(text, '');
});

test('resume clears an old visit if navigation while offline left the same socket connected', async () => {
  const calls = [];
  const state = presenceState(id => { calls.push(id); return true; }, () => {});
  state.ready();
  await state.select('A');
  state.lost();
  await state.select(null);
  await state.resume();
  await state.resume();
  assert.deepEqual(calls, ['A', null]);
});

test('failed registration is advisory, retried on resume without polling', async () => {
  let calls = 0, text;
  const state = presenceState(async () => ++calls > 1, message => text = message);
  state.ready();
  await state.select('A');
  assert.match(text, /onbekend/);
  await state.resume();
  await state.resume();
  assert.equal(calls, 2);
});
