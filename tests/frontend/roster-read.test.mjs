import test from 'node:test';
import assert from 'node:assert/strict';
import { observeRosterRead, readRoster } from '../../src/AssessorAssignment.Api/wwwroot/js/roster-read.js';

test('a dialog opened mid-read observes the current request and only the latest roster is applied', async () => {
  const scope = new AbortController();
  const first = Promise.withResolvers(), last = Promise.withResolvers();
  const seen = [];
  let dialog;
  globalThis.document = { querySelector: () => dialog };
  const older = readRoster(scope.signal, first.promise);
  dialog = { awaitRoster: promise => seen.push(promise) };
  observeRosterRead(dialog, scope.signal);
  const newer = readRoster(scope.signal, last.promise);
  last.resolve(2);
  assert.equal(await newer, 2);
  first.resolve(0);
  assert.equal(await older, null);
  observeRosterRead(dialog, scope.signal);
  assert.deepEqual(seen, [first.promise, last.promise]);
  const pending = readRoster(scope.signal, Promise.resolve(3));
  scope.abort();
  assert.equal(await pending, null);
});
