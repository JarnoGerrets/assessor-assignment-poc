import assert from 'node:assert/strict';
import test from 'node:test';
import { createContext } from '../../src/AssessorAssignment.Api/wwwroot/js/context.js';
import { initialDemoUser, rememberDemoUser } from '../../src/AssessorAssignment.Api/wwwroot/js/demo-identity.js';

const key = 'assessorAssignment.demoUserId';
const tech = { userId: '9f651752-0e86-5514-a4d0-a59b9357e9c3', domain: { name: 'Technology' } };
const business = { userId: '4ebcf281-dd97-5d80-a700-921b346341bc', domain: { name: 'Business' } };

function storage(t, value) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'sessionStorage', previous);
    else delete globalThis.sessionStorage;
  });
  const values = new Map(value === null ? [] : [[key, value]]);
  Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: {
    getItem: name => values.get(name) ?? null,
    setItem: (name, id) => values.set(name, id),
    removeItem: name => values.delete(name),
  } });
  return values;
}

test('only the ID is remembered and a reordered directory supplies the current user object', t => {
  const values = storage(t, null);
  rememberDemoUser(business.userId);
  assert.deepEqual([...values], [[key, business.userId]]);
  const current = { ...business, displayName: 'New label' };
  assert.equal(initialDemoUser([tech, current]), current);
  assert.equal(initialDemoUser([current, tech]), current);
});

test('a missing, malformed, unknown or removed choice falls back to the first available user', t => {
  const values = storage(t, null);
  assert.equal(initialDemoUser([business, tech]), business);
  for (const id of ['', ' ', 'invalid', JSON.stringify(business), '00000000-0000-4000-8000-000000000001', business.userId]) {
    values.set(key, id);
    const user = initialDemoUser([tech]);
    assert.equal(user, tech);
    rememberDemoUser(user.userId);
    assert.deepEqual([...values], [[key, tech.userId]]);
  }
});

test('a restored deep link has one initial lifetime and a real user change cancels it', t => {
  storage(t, business.userId);
  const context = createContext('toetsmomenten', 'requested');
  const transitions = [];
  context.subscribe(() => transitions.push([context.user.userId, context.sessionId]));
  context.switchUser(initialDemoUser([tech, business]));
  const previous = context.capture();
  context.sessionFilters.q = 'Business';
  context.selections.add('row');
  context.switchUser(tech);
  assert.deepEqual(transitions, [[business.userId, 'requested'], [tech.userId, null]]);
  assert.ok(previous.signal.aborted);
  assert.equal(context.sessionFilters.q, '');
  assert.equal(context.selections.size, 0);
});
