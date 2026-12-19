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
    super(problem?.message || problem?.title || `Verzoek mislukt (HTTP ${status}).`);
    this.name = 'ApiError';
    this.status = status;
    this.problem = problem;
  }
}

async function readResponse(response) {
  if (response.status === 204) return null;
  let body;
  try { body = await response.json(); }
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
  const routes = new Map([['GET /api/users', 'users-response.json']]);
  const readExample = async (file, signal) => readResponse(await fetchImpl(`${examplesUrl}${file}`, {
    signal, cache: 'no-store', headers: { Accept: 'application/json' },
  }));
  return {
    mode: 'examples',
    async request(path, options) {
      const url = new URL(path, 'http://examples.local');
      const participationRoute = url.pathname.match(/^\/api\/sessions\/([\w-]+)\/participations$/);
      if (options.method === 'GET' && participationRoute) {
        const users = await readExample('users-response.json', options.signal);
        const user = users.items.find(item => item.userId === options.headers.get('X-Demo-User-Id'));
        if (!user) throw new ApiError(400, { code: 'invalidUserContext', message: 'Onbekende voorbeeldgebruiker.' });
        for (const file of ['participations-response.json', 'resit-participations-response.json', 'business-participations-response.json']) {
          const snapshot = await readExample(file, options.signal);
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
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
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
  return Object.freeze({ mode: adapter.mode, request, getUsers: () => request('/api/users'),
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
