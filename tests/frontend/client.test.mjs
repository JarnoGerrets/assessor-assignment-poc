import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createContext } from '../../src/AssessorAssignment.Api/wwwroot/js/context.js';
import { ApiError, createClient, createExampleAdapter, createHttpAdapter } from '../../src/AssessorAssignment.Api/wwwroot/js/client.js';

const users = JSON.parse(await readFile(new URL('../../docs/examples/users-response.json', import.meta.url))).items;
const deferred = () => {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
};

test('discovery has no demo header; business calls use the selected user, overriding caller headers', async () => {
  const calls = [];
  const context = createContext();
  const client = createClient({ context, adapter: createHttpAdapter({ fetchImpl: async (path, options) => {
    calls.push({ path, ...options });
    return Response.json({ items: [], totalCount: 0 });
  } }) });
  await client.getUsers();
  assert.equal(calls[0].headers.has('X-Demo-User-Id'), false);
  await assert.rejects(client.request('/api/sessions'), error => error.problem.code === 'missingUserContext');
  assert.equal(calls.length, 1);
  for (const user of users) {
    context.switchUser(user);
    await client.request('/api/sessions?q=test', { headers: { 'X-Demo-User-Id': 'wrong' } });
    assert.equal(calls.at(-1).headers.get('X-Demo-User-Id'), user.userId);
    assert.equal(calls.at(-1).body, undefined);
    assert.equal(calls.at(-1).path, '/api/sessions?q=test');
  }
  await assert.rejects(client.request('https://other.invalid/api/sessions'), TypeError);
});

test('HTTP errors preserve status/problem and never fetch examples', async () => {
  const calls = [];
  const client = createClient({ context: createContext(), adapter: createHttpAdapter({ fetchImpl: async path => {
    calls.push(path);
    return Response.json({ code: 'unavailable', message: 'Unavailable' }, { status: 503 });
  } }) });
  assert.equal(client.mode, 'http');
  await assert.rejects(client.getUsers(), error => error instanceof ApiError && error.status === 503 && error.problem.code === 'unavailable');
  assert.deepEqual(calls, ['/api/users']);
});

test('example discovery reads the canonical fixture with the HTTP DTO shape', async () => {
  const reads = [];
  const adapter = createExampleAdapter({ fetchImpl: async (path, options) => {
    reads.push(path);
    assert.equal(new Headers(options.headers).has('X-Demo-User-Id'), false);
    return Response.json(JSON.parse(await readFile(new URL(`../../docs${path}`, import.meta.url))));
  } });
  const context = createContext();
  const client = createClient({ context, adapter });
  assert.equal(client.mode, 'examples');
  assert.deepEqual((await client.getUsers()).items, users);
  assert.deepEqual(reads, ['/examples/users-response.json']);
  context.switchUser(users[0]);
  assert.ok((await client.getAssessors()).totalCount > 0);
  await assert.rejects(client.request('/api/unsupported'), error => error.status === 501);
});

test('load returns screens without caching them and rejects late responses after a user switch', async () => {
  const context = createContext('toetsmomenten', 'initial-session');
  context.switchUser(users[0]);
  assert.equal(context.sessionId, 'initial-session');
  const screen = { title: 'old page' };
  assert.equal(await context.load(async () => screen), screen);
  assert.equal('data' in context, false);
  context.selections.add('old selection');
  const late = deferred();
  let signal;
  const pending = context.load(scope => { signal = scope.signal; return late.promise; });
  context.switchUser(users[1]);
  assert.equal(signal.aborted, true);
  assert.equal(context.page, 'toetsmomenten');
  assert.equal(context.sessionId, null);
  assert.equal(context.selections.size, 0);
  assert.deepEqual(await context.load(async () => ['new data']), ['new data']);
  late.resolve(['stale data']);
  await assert.rejects(pending, { name: 'AbortError' });
  assert.equal(context.user, users[1]);
});

test('late HTTP success and failure are ignored even when transport ignores abort', async () => {
  for (const outcome of ['resolve', 'reject']) {
    const context = createContext();
    context.switchUser(users[0]);
    const late = deferred();
    const client = createClient({ context, adapter: createHttpAdapter({ fetchImpl: () => late.promise }) });
    const pending = client.request('/api/sessions');
    context.switchUser(users[1]);
    late[outcome](outcome === 'resolve' ? Response.json({ stale: true }) : new Error('Old failure'));
    await assert.rejects(pending, { name: 'AbortError' });
  }
});

test('navigation and caller cancellation also invalidate outstanding requests', async () => {
  const context = createContext();
  context.switchUser(users[0]);
  const late = deferred();
  const pending = context.load(() => late.promise);
  context.navigate('beoordelaars');
  late.resolve('old page');
  await assert.rejects(pending, { name: 'AbortError' });
  const failure = deferred();
  const failing = context.load(() => failure.promise);
  context.navigate('dashboard');
  failure.reject(new Error('old page error'));
  await assert.rejects(failing, { name: 'AbortError' });
  const controller = new AbortController();
  const client = createClient({ context, adapter: createHttpAdapter({ fetchImpl: async () => {
    controller.abort();
    return Response.json({});
  } }) });
  await assert.rejects(client.request('/api/assessors', { signal: controller.signal }), { name: 'AbortError' });
});
