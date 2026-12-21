export function filterParticipations(items, { q = '', assignmentFilter = '', assessorId = '' } = {}) {
  if (assignmentFilter && !['assigned', 'notAssigned', 'withdrawn'].includes(assignmentFilter)) {
    throw new ApiError(400, { code: 'invalidRequest', message: 'Ongeldig deelnemerfilter.' });
  }
  const search = q.trim().toLowerCase();
  return items.filter(row => (!search || [row.student?.studentNumber, row.student?.displayName,
    row.activeAssignment?.assessor?.displayName].some(value => value?.toLowerCase().includes(search))) &&
    (!assessorId || row.activeAssignment?.assessor?.assessorId === assessorId) &&
    (!assignmentFilter || (assignmentFilter === 'assigned' ? !!row.activeAssignment :
      assignmentFilter === 'withdrawn' ? row.enrollmentStatus === 'withdrawn' :
        row.enrollmentStatus === 'enrolled' && !row.activeAssignment)));
}

export class ApiError extends Error {
  constructor(status, problem) {
    super(problem?.error?.message || problem?.message || problem?.title || `Verzoek mislukt (HTTP ${status}).`);
    this.name = 'ApiError';
    this.status = status;
    this.problem = problem;
  }
}

async function readResponse(response) {
  if (response.status === 204) return null;
  let body;
  try {
    body = JSON.parse(await response.text(), (key, value, context) => {
      if (['revision', 'currentRevision'].includes(key) && typeof value === 'number' && !Number.isSafeInteger(value)) {
        return BigInt(context.source);
      }
      return value;
    });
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

export function createExampleAdapter({ fetchImpl = globalThis.fetch, examplesUrl = '/examples/' } = {}) {
  // Extend this registry when a subsequent screen adds a supported example exchange.
  // No business snapshots are fabricated for domains absent from the validated examples.
  let assigned = false;
  let lifecycle = null;
  const routes = new Map([['GET /api/users', 'users-response.json']]);
  const readExample = async (file, signal) => readResponse(await fetchImpl(`${examplesUrl}${file}`, {
    signal, cache: 'no-store', headers: { Accept: 'application/json' },
  }));
  return {
    mode: 'examples',
    async request(path, options) {
      const url = new URL(path, 'http://examples.local');
      if (options.method === 'GET' && url.pathname === '/api/example-results') {
        const users = await readExample('users-response.json', options.signal);
        const baseline = await readExample('participations-response.json', options.signal);
        if (users.items.find(u => u.userId === options.headers.get('X-Demo-User-Id'))?.domain.domainId !== baseline.session.domain.domainId) throw new ApiError(404, { message: 'Voorbeeld niet beschikbaar.' });
        const files = ['assignment-result', 'assignment-stale-result', 'bulk-result', 'awaiting', 'transfer-failed', 'redacted-result'];
        const name = url.searchParams.get('name');
        if (!files.includes(name)) throw new ApiError(404, { message: 'Voorbeeld niet beschikbaar.' });
        if (['awaiting', 'transfer-failed'].includes(name)) {
          const result = await readExample('assignment-result.json', options.signal);
          result.results[0].transfer = await readExample(name === 'awaiting' ? 'transfer-awaiting-response.json' : 'transfer-failed-response.json', options.signal);
          return result;
        }
        return readExample(`${name}.json`, options.signal);
      }
      const candidateRoute = options.method === 'GET' && url.pathname.match(/^\/api\/participations\/([\w-]+)\/candidates$/);
      const creating = options.method === 'POST' && url.pathname === '/api/assignments';
      const changing = options.method === 'POST' && ['/api/assignments/replace', '/api/assignments/terminate'].includes(url.pathname);
      if (candidateRoute || creating || changing) {
        const users = await readExample('users-response.json', options.signal);
        const user = users.items.find(item => item.userId === options.headers.get('X-Demo-User-Id'));
        const baseline = await readExample('participations-response.json', options.signal);
        if (user?.domain.domainId !== baseline.session.domain.domainId) throw new ApiError(404, { message: 'De deelname is niet beschikbaar.' });
        const unsupported = () => new ApiError(501, { code: 'exampleNotAvailable', message: 'Dit verzoek heeft geen gevalideerd voorbeeld.' });
        if (candidateRoute) {
          const purpose = url.searchParams.get('purpose') ?? 'assign';
          if (purpose !== 'assign') {
            const snapshot = await readExample('replacement-candidates-response.json', options.signal);
            if (assigned && !lifecycle && ['replace', 'correct'].includes(purpose) && snapshot.participationId === candidateRoute[1]) {
              return { ...snapshot, purpose };
            }
            throw unsupported();
          }
          for (const file of ['candidates-response.json', 'candidates-empty-response.json']) {
            const snapshot = await readExample(file, options.signal);
            if (snapshot.participationId === candidateRoute[1]) {
              if (lifecycle && file === 'candidates-response.json') throw unsupported();
              if (assigned && file === 'candidates-response.json') return { ...snapshot, items: [], totalCount: 0, unavailableReason: 'assignmentAlreadyExists' };
              return snapshot;
            }
          }
        } else if (creating) {
          const body = JSON.parse(options.body);
          if (lifecycle) throw unsupported();
          for (const [requestFile, resultFile] of assigned ? [['assignment-stale-request.json', 'assignment-stale-result.json']] :
            [['assignment-request.json', 'assignment-result.json'], ['out-of-domain-request.json', 'out-of-domain-result.json']]) {
            const expected = await readExample(requestFile, options.signal);
            if (JSON.stringify(body) !== JSON.stringify(expected)) continue;
            const result = await readExample(resultFile, options.signal);
            options.signal.throwIfAborted();
            if (result.results.some(row => row.status === 'processed')) assigned = true;
            return { ...result, requestId: options.headers.get('Idempotency-Key') };
          }
        } else {
          const before = lifecycle;
          const { items } = JSON.parse(options.body);
          const [row] = items;
          if (!assigned || items.length !== 1 || typeof row.reason !== 'string' || !row.reason.trim()) throw unsupported();
          const terminating = url.pathname.endsWith('/terminate');
          const active = before?.items.find(item => item.participationId === row.participationId);
          if (terminating ? active?.activeAssignment?.assignmentId !== row.expectedActiveAssignmentId : before) throw unsupported();
          const exchanges = terminating ? ['termination'] : ['replacement', 'correction', 'replacement-failed'];
          for (const name of exchanges) {
            const { items: [expected] } = await readExample(`${name}-request.json`, options.signal);
            if (Object.keys(row).length !== Object.keys(expected).length ||
                Object.keys(expected).some(key => key !== 'reason' && row[key] !== expected[key])) continue;
            const result = await readExample(`${name}-result.json`, options.signal);
            if (result.results[0].status === 'processed') {
              let snapshot, participation;
              if (terminating) {
                const details = await readExample('participation-details-response.json', options.signal);
                snapshot = { ...baseline, session: details.session, asOf: details.asOf };
                participation = details.participation;
              } else {
                snapshot = await readExample('bulk-interrupted-participations-response.json', options.signal);
                const history = await readExample('history-response.json', options.signal);
                const committed = result.results[0];
                const assignment = history.assignments.find(item => item.assignmentId === committed.assignmentId);
                const previous = snapshot.items.find(item => item.participationId === row.participationId);
                participation = { ...previous, revision: committed.currentRevision, transfer: committed.transfer,
                  activeAssignment: { ...assignment, endedAt: null, endedBy: null, endReason: null } };
              }
              options.signal.throwIfAborted();
              if (lifecycle !== before) throw unsupported();
              lifecycle = { ...snapshot, items: snapshot.items.map(item => item.participationId === participation.participationId ? participation : item) };
            }
            return { ...result, requestId: options.headers.get('Idempotency-Key') };
          }
        }
        throw unsupported();
      }
      const participationRoute = url.pathname.match(/^\/api\/sessions\/([\w-]+)\/participations$/);
      if (options.method === 'GET' && participationRoute) {
        const users = await readExample('users-response.json', options.signal);
        const user = users.items.find(item => item.userId === options.headers.get('X-Demo-User-Id'));
        if (!user) throw new ApiError(400, { code: 'invalidUserContext', message: 'Onbekende voorbeeldgebruiker.' });
        for (const file of ['participations-response.json', 'resit-participations-response.json', 'business-participations-response.json']) {
          let snapshot = await readExample(file, options.signal);
          if (assigned && file === 'participations-response.json') snapshot = lifecycle ?? await readExample('bulk-interrupted-participations-response.json', options.signal);
          if (snapshot.session.sessionId === participationRoute[1] && snapshot.session.domain.domainId === user.domain.domainId) {
            const items = filterParticipations(snapshot.items, Object.fromEntries(url.searchParams));
            return { ...snapshot, items, totalCount: items.length };
          }
        }
        throw new ApiError(501, { code: 'exampleNotAvailable', message: 'Voor dit toetsmoment en deze gebruiker is geen gevalideerd deelnemersvoorbeeld beschikbaar.' });
      }
      if (options.method === 'GET' && url.pathname === '/api/sessions') {
        const users = await readExample('users-response.json', options.signal);
        const user = users.items.find(item => item.userId === options.headers.get('X-Demo-User-Id'));
        if (!user) throw new ApiError(400, { code: 'invalidUserContext', message: 'Onbekende voorbeeldgebruiker.' });
        const snapshot = await readExample('sessions-response.json', options.signal);
        if (assigned) {
          const current = lifecycle ?? await readExample('bulk-interrupted-participations-response.json', options.signal);
          snapshot.items = snapshot.items.map(item => item.sessionId === current.session.sessionId ? current.session : item);
        }
        // Fixture scoping is only example simulation; HTTP scope remains the backend's responsibility.
        if (!snapshot.items.some(item => item.domain.domainId === user.domain.domainId)) {
          throw new ApiError(501, { code: 'exampleNotAvailable', message: 'Voor dit domein zijn geen gevalideerde sessievoorbeelden beschikbaar.' });
        }
        const enums = { readiness: ['fullyAssigned', 'partiallyAssigned', 'notAssigned', 'noParticipants', 'unavailable'],
          type: ['scheduled', 'submission'], status: ['scheduled', 'cancelled', 'completed'] };
        for (const [key, values] of Object.entries(enums)) {
          if (url.searchParams.has(key) && !values.includes(url.searchParams.get(key))) {
            throw new ApiError(400, { code: 'invalidRequest', message: 'Ongeldig sessiefilter.' });
          }
        }
        const q = (url.searchParams.get('q') || '').trim().toLowerCase();
        const items = snapshot.items.filter(item => item.domain.domainId === user.domain.domainId &&
          [item.assessment.code, item.assessment.name].some(value => value.toLowerCase().includes(q)) &&
          Object.keys(enums).every(key => !url.searchParams.has(key) || item[key] === url.searchParams.get(key)));
        return { ...snapshot, items, totalCount: items.length };
      }
      const file = routes.get(`${options.method} ${path}`);
      if (!file) throw new ApiError(501, { code: 'exampleNotAvailable', message: 'Dit verzoek is nog niet beschikbaar in voorbeeldmodus.' });
      return readResponse(await fetchImpl(`${examplesUrl}${file}`, {
        signal: options.signal, cache: 'no-store', headers: { Accept: 'application/json' },
      }));
    },
  };
}

/** Public boundary shared by HTTP and examples. No caller-supplied domain is authority. */
export function createClient({ context, adapter = createHttpAdapter() }) {
  async function request(path, { method = 'GET', body, headers, signal } = {}) {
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
      const response = await adapter.request(path, {
        method, headers: requestHeaders, signal: requestSignal,
        ...(body === undefined ? {} : { body: JSON.stringify(body, (key, value) =>
          key === 'expectedRevision' && typeof value === 'bigint' ? JSON.rawJSON(value.toString()) : value) }),
      });
      scope.assertCurrent();
      requestSignal.throwIfAborted();
      return response;
    } catch (error) {
      scope.assertCurrent();
      requestSignal.throwIfAborted();
      throw error;
    }
  }
  const command = (path, items, key = crypto.randomUUID()) => request(path, {
    method: 'POST', body: { items }, headers: { 'Idempotency-Key': key },
  });
  return Object.freeze({ mode: adapter.mode, request, getUsers: () => request('/api/users'),
    getCandidates: (id, purpose = 'assign', options) => {
      const query = purpose === 'assign' ? '' : `?${new URLSearchParams({ purpose })}`;
      return request(`/api/participations/${id}/candidates${query}`, options);
    },
    assign: (items, key) => command('/api/assignments', items, key),
    replace: (items, key) => command('/api/assignments/replace', items, key),
    terminate: (items, key) => command('/api/assignments/terminate', items, key),
    getParticipations(sessionId, filters = {}, options) {
      if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(sessionId)) throw new TypeError('Ongeldig toetsmoment.');
      const query = new URLSearchParams();
      for (const key of ['q', 'assignmentFilter', 'assessorId']) {
        if (filters[key]?.trim()) query.set(key, filters[key].trim());
      }
      return request(`/api/sessions/${sessionId}/participations${query.size ? `?${query}` : ''}`, options);
    },
    getSessions({ q = '', readiness = '' } = {}, options) {
      const query = new URLSearchParams();
      if (q.trim()) query.set('q', q.trim());
      if (readiness) query.set('readiness', readiness);
      return request(`/api/sessions${query.size ? `?${query}` : ''}`, options);
    },
  });
}
