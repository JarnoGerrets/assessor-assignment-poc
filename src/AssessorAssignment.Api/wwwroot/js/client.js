import { createExampleAssignments } from './example-assignments.js';
import { visibleParticipations } from './participant-selection.js';
import { commandResult } from './command-result.js';

const commands = { '/api/assignments': 'assign', '/api/assignments/replace': 'replace', '/api/assignments/terminate': 'terminate' };

export function filterParticipations(items, filters = {}) {
  const { assignmentFilter } = filters;
  if (assignmentFilter && !['assigned', 'notAssigned', 'withdrawn'].includes(assignmentFilter)) {
    throw new ApiError(400, { code: 'invalidRequest', message: 'Ongeldig deelnemerfilter.' });
  }
  return visibleParticipations(items, filters);
}

export class ApiError extends Error {
  constructor(status, problem) {
    super(problem?.error?.message || problem?.message || problem?.title || `Verzoek mislukt (HTTP ${status}).`);
    this.name = 'ApiError';
    this.status = status;
    this.problem = problem;
  }
}

function parseJson(source) {
  return JSON.parse(source, (key, value, context) => {
    if (['revision', 'currentRevision', 'expectedRevision'].includes(key) && Number.isInteger(value) && !Number.isSafeInteger(value)) {
      return BigInt(context.source);
    }
    return value;
  });
}

async function readResponse(response) {
  if (response.status === 204) return null;
  let body;
  try {
    body = parseJson(await response.text());
  }
  catch { throw new ApiError(response.status, { message: 'De server gaf geen geldig JSON-antwoord.' }); }
  if (!response.ok) throw new ApiError(response.status, body);
  return body;
}

export function createHttpAdapter({ fetchImpl = globalThis.fetch } = {}) {
  return {
    mode: 'http',
    async request(path, options) {
      // Same-origin only; there is deliberately no fallback to fixtures.
      return readResponse(await fetchImpl(path, { ...options, cache: 'no-store' }));
    },
  };
}

export function createExampleAdapter({ fetchImpl = globalThis.fetch, examplesUrl = '/examples/', feedback } = {}) {
  let users, state;
  const readExample = async (file, signal) => readResponse(await fetchImpl(`${examplesUrl}${file}`, {
    signal, cache: 'no-store', headers: { Accept: 'application/json' },
  }));
  const missing = () => new ApiError(404, { code: 'resourceNotFound', message: 'Deze gegevens zijn niet beschikbaar.' });
  const invalid = () => new ApiError(400, { code: 'invalidRequest', message: 'Dit verzoek is ongeldig.' });
  const unsupported = () => new ApiError(501, { code: 'exampleNotAvailable', message: 'Voor dit verzoek zijn geen voorbeeldgegevens beschikbaar.' });
  const scenarioFiles = ['assignment-result', 'assignment-stale-result', 'bulk-result', 'awaiting', 'transfer-failed', 'redacted-result'];

  return {
    mode: 'examples',
    async request(path, { method, headers, signal, body }) {
      users ??= await readExample('users-response.json', signal);
      if (method === 'GET' && path === '/api/users') return structuredClone(users);
      const user = users.items.find(item => item.userId === headers.get('X-Demo-User-Id'));
      if (!user) throw new ApiError(400, { code: 'invalidUserContext', message: 'Onbekende voorbeeldgebruiker.' });
      const url = new URL(path, 'http://examples.local');
      if (!state) {
        const manifest = await readExample('scenarios.json', signal);
        state ??= createExampleAssignments(manifest, users.items, feedback);
      }
      signal.throwIfAborted();
      if (method === 'GET' && url.pathname === '/api/assessors') {
        return structuredClone(state.assessorOverview(user, url.searchParams.get('q') ?? ''));
      }
      if (method === 'GET' && url.pathname === '/api/example-results') {
        const name = url.searchParams.get('name');
        if (!scenarioFiles.includes(name) || !state.sessions(user).items.some(session => session.assessment.code === 'HTTP-SYS')) throw missing();
        if (name === 'awaiting' || name === 'transfer-failed') {
          const result = await readExample('assignment-result.json', signal);
          result.results[0].transfer = await readExample(name === 'awaiting' ? 'transfer-awaiting-response.json' : 'transfer-failed-response.json', signal);
          return result;
        }
        return readExample(`${name}.json`, signal);
      }
      if (method === 'POST' && Object.hasOwn(commands, url.pathname)) {
        let request;
        try { request = parseJson(body); } catch { throw invalid(); }
        const result = state.command(commands[url.pathname], request, headers.get('Idempotency-Key'), user);
        if (!result) throw invalid();
        return structuredClone(result);
      }
      const transferRoute = url.pathname.match(/^\/api\/participations\/([\w-]+)\/transfer(\/retry)?$/);
      if (transferRoute) {
        const [, id, retry] = transferRoute;
        const current = state.details(id, user)?.participation.transfer;
        if (!current) throw missing();
        if (!retry && method === 'GET') return structuredClone(current);
        if (!retry || method !== 'POST') throw invalid();
        let request;
        try { request = parseJson(body); } catch { throw invalid(); }
        const result = state.retry(id, request, headers.get('Idempotency-Key'), user);
        if (!result) throw invalid();
        if (result.code) throw new ApiError(409, { error: result });
        return structuredClone(result);
      }
      const candidateRoute = url.pathname.match(/^\/api\/participations\/([\w-]+)\/candidates$/);
      if (method === 'GET' && candidateRoute) {
        const purpose = url.searchParams.get('purpose') ?? 'assign';
        if (!['assign', 'replace', 'correct'].includes(purpose)) throw invalid();
        const result = state.candidates(candidateRoute[1], purpose, user);
        if (!result) throw missing();
        return structuredClone(result);
      }
      const sessionCandidates = url.pathname.match(/^\/api\/sessions\/([\w-]+)\/candidates$/);
      if (method === 'GET' && sessionCandidates) {
        const purpose = url.searchParams.get('purpose');
        if (!['assign', 'replace', 'correct'].includes(purpose)) throw invalid();
        const roster = state.participations(sessionCandidates[1], user);
        if (!roster) throw missing();
        const items = roster.items.map(row => state.candidates(row.participationId, purpose, user));
        return structuredClone({ items, totalCount: items.length });
      }
      const participationRoute = url.pathname.match(/^\/api\/sessions\/([\w-]+)\/participations$/);
      if (method === 'GET' && participationRoute) {
        const snapshot = state.participations(participationRoute[1], user);
        if (!snapshot) throw missing();
        const items = filterParticipations(snapshot.items, Object.fromEntries(url.searchParams));
        return structuredClone({ ...snapshot, items, totalCount: items.length });
      }
      const detailsRoute = url.pathname.match(/^\/api\/participations\/([\w-]+)(\/history)?$/);
      if (method === 'GET' && detailsRoute) {
        const [, id, history] = detailsRoute;
        const snapshot = history ? state.history(id, user) : state.details(id, user);
        if (!snapshot) throw missing();
        return structuredClone(snapshot);
      }
      if (method === 'GET' && url.pathname === '/api/dashboard') {
        if (url.search) throw invalid();
        const result = state.dashboard(user);
        if (!result) throw unsupported();
        return structuredClone(result);
      }
      if (method === 'GET' && url.pathname === '/api/sessions') {
        const selection = url.searchParams.get('selection');
        if (selection !== null && (!['active', 'missing', 'attention'].includes(selection) ||
          url.searchParams.getAll('selection').length !== 1)) throw invalid();
        const snapshot = state.sessions(user, selection);
        if (!snapshot || (!selection && !snapshot.items.length)) throw unsupported();
        const enums = { readiness: ['fullyAssigned', 'partiallyAssigned', 'notAssigned', 'noParticipants', 'unavailable'],
          type: ['scheduled', 'submission'], status: ['scheduled', 'cancelled', 'completed'] };
        for (const [key, values] of Object.entries(enums)) {
          if (url.searchParams.has(key) && !values.includes(url.searchParams.get(key))) throw invalid();
        }
        const q = (url.searchParams.get('q') || '').trim().toLowerCase();
        const items = snapshot.items.filter(item =>
          [item.assessment.code, item.assessment.name].some(value => value.toLowerCase().includes(q)) &&
          Object.keys(enums).every(key => !url.searchParams.has(key) || item[key] === url.searchParams.get(key)));
        return structuredClone({ ...snapshot, items, totalCount: items.length });
      }
      throw unsupported();
    },
  };
}

/** Public boundary shared by HTTP and examples. No caller-supplied domain is authority. */
export function createClient({ context, adapter = createHttpAdapter() }) {
  async function request(path, { method = 'GET', body, headers, signal, students } = {}) {
    if (!/^\/api\/[\w/-]+(?:\?[^#]*)?$/.test(path)) throw new TypeError('Gebruik een relatief /api/-pad.');
    const scope = context.capture();
    const discovery = path === '/api/users' && method === 'GET';
    const requestHeaders = new Headers(headers);
    requestHeaders.set('Accept', 'application/json');
    requestHeaders.delete('X-Demo-User-Id');
    if (!discovery) {
      if (!scope.user) throw new ApiError(400, { code: 'missingUserContext', message: 'Kies eerst een gebruiker.' });
      requestHeaders.set('X-Demo-User-Id', scope.user.userId);
    }
    if (body !== undefined) requestHeaders.set('Content-Type', 'application/json');
    const requestSignal = signal ? AbortSignal.any([signal, scope.signal]) : scope.signal;
    try {
      const payload = JSON.stringify(body, (key, value) =>
        key === 'expectedRevision' && typeof value === 'bigint' ? JSON.rawJSON(value.toString()) : value);
      const response = await adapter.request(path, {
        method, headers: requestHeaders, signal: requestSignal,
        ...(payload === undefined ? {} : { body: payload }),
      });
      scope.assertCurrent();
      requestSignal.throwIfAborted();
      const action = method === 'POST' && commands[path.split('?')[0]];
      if (action) {
        // Correlate with the exact body sent, even if the caller changed its selection while waiting.
        return commandResult(response, requestHeaders.get('Idempotency-Key'), action, parseJson(payload)?.items, students);
      }
      return response;
    } catch (error) {
      scope.assertCurrent();
      requestSignal.throwIfAborted();
      throw error;
    }
  }
  const command = (path, items, key = crypto.randomUUID(), rows) => request(path, {
    // Keep the reviewed identity local. It is not part of the HTTP command.
    students: rows && new Map(rows.map(row => [row.participationId.toLowerCase(), row.studentId])),
    method: 'POST', body: { items }, headers: { 'Idempotency-Key': key },
  });
  const participationPath = id => {
    if (typeof id !== 'string' || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id)) {
      throw new TypeError('Ongeldige deelname.');
    }
    return `/api/participations/${id}`;
  };
  const sessionPath = id => {
    if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id)) throw new TypeError('Ongeldig toetsmoment.');
    return `/api/sessions/${id}`;
  };
  return Object.freeze({ mode: adapter.mode, request, getUsers: () => request('/api/users'),
    getTransfer: (id, options) => request(`${participationPath(id)}/transfer`, options),
    retryTransfer: ({ participationId, revision, eventId }, signal) =>
      request(`${participationPath(participationId)}/transfer/retry`, {
        method: 'POST', signal, headers: { 'Idempotency-Key': crypto.randomUUID() },
        body: { expectedRevision: revision, originalEventId: eventId },
      }),
    getParticipation: (id, options) => request(participationPath(id), options),
    getAssessors(q = '', options) {
      const search = q.trim();
      return request('/api/assessors' + (search ? '?' + new URLSearchParams({ q: search }) : ''), options);
    },
    getParticipationHistory: (id, options) => request(`${participationPath(id)}/history`, options),
    getCandidates: (id, purpose = 'assign', options) => {
      const query = purpose === 'assign' ? '' : `?${new URLSearchParams({ purpose })}`;
      return request(`/api/participations/${id}/candidates${query}`, options);
    },
    getSessionCandidates: (id, purpose, options) =>
      request(`${sessionPath(id)}/candidates?${new URLSearchParams({ purpose })}`, options),
    assign: (items, key, rows) => command('/api/assignments', items, key, rows),
    replace: (items, key, rows) => command('/api/assignments/replace', items, key, rows),
    terminate: (items, key, rows) => command('/api/assignments/terminate', items, key, rows),
    getParticipations(sessionId, filters = {}, options) {
      const query = new URLSearchParams();
      for (const key of ['q', 'assignmentFilter', 'assessorId']) {
        if (filters[key]?.trim()) query.set(key, filters[key].trim());
      }
      return request(`${sessionPath(sessionId)}/participations${query.size ? `?${query}` : ''}`, options);
    },
    getDashboard: options => request('/api/dashboard', options),
    getSessions({ q = '', readiness = '', selection = '' } = {}, options) {
      const query = new URLSearchParams();
      if (q.trim()) query.set('q', q.trim());
      if (readiness) query.set('readiness', readiness);
      if (selection) query.set('selection', selection);
      return request(`/api/sessions${query.size ? `?${query}` : ''}`, options);
    },
  });
}
