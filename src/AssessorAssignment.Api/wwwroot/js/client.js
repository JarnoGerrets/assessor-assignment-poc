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
  return {
    mode: 'examples',
    async request(path, options) {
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
  return Object.freeze({ mode: adapter.mode, request, getUsers: () => request('/api/users') });
}
