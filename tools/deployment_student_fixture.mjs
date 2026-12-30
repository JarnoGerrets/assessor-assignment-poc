// Isolated rehearsal only. Forward the real source unless a loopback operator selects a bulk fixture.
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';

const upstream = process.env.STUDENT_FIXTURE_ORIGIN || 'http://student-publisher:8080';
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const loopback = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
let fixture;

async function source(path, method = 'GET', body) {
  return fetch(upstream + path, { method, body, redirect: 'manual',
    headers: body && { 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(10000) });
}

function json(response, value, status = 200) {
  response.writeHead(status, { 'Content-Type': 'application/json' });
  response.end(JSON.stringify(value));
}

async function input(request) {
  const chunks = [];
  let length = 0;
  for await (const chunk of request) {
    length += chunk.length;
    if (length > 65536) throw new RangeError('Fixture input exceeds the limit');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

async function setFixture(request, response) {
  if (request.method !== 'POST' || !loopback.has(request.socket.remoteAddress)) {
    json(response, { error: 'unknown operation' }, 404);
    return;
  }
  const query = JSON.parse(await input(request));
  if (query.reset === true) {
    fixture = undefined;
    json(response, { count: 0 });
    return;
  }
  if (!uuid.test(query.domainId) || !uuid.test(query.sessionId)) {
    json(response, { error: 'fixture requires domain and session IDs' }, 400);
    return;
  }

  const root = '/api/domains/' + query.domainId;
  const path = root + '/sessions/' + query.sessionId;
  const [detail, roster] = await Promise.all([source(path), source(path + '/participations')]);
  if (!detail.ok || !roster.ok) throw new Error('Student fixture source is unavailable');
  const session = await detail.json();
  const template = (await roster.json()).find(item => item.enrollmentStatus === 'enrolled');
  if (!template) throw new Error('Fixture session requires an enrolled participant');

  const rows = new Map(Array.from({ length: 300 }, (_, index) => {
    const participationId = randomUUID();
    const row = { ...template, participationId, studentId: randomUUID(), student: {
      ...template.student, studentNumber: 'REHEARSAL-' + String(index + 1).padStart(3, '0')
    } };
    return [participationId, row];
  }));
  session.enrolledParticipationIds = [...rows.keys()];
  fixture = { root, path, session, rows };
  json(response, { count: rows.size, ids: [...rows.keys()] });
}

async function handle(request, response) {
  const path = request.url;
  if (path === '/control/bulk') return setFixture(request, response);
  const method = request.method;
  const body = method === 'POST' ? await input(request) : undefined;
  const active = fixture;
  if (active) {
    if (path === active.path && method === 'GET') return json(response, active.session);
    if (path === active.path + '/participations' && method === 'GET')
      return json(response, [...active.rows.values()]);
    if (path === active.root + '/sessions' && method === 'GET') {
      const current = await source(path);
      if (!current.ok) return forward(response, current);
      return json(response, (await current.json())
        .map(row => row.sessionId === active.session.sessionId ? active.session : row));
    }
    if (path.startsWith(active.root + '/participations/') && method === 'GET') {
      const row = active.rows.get(path.split('/').at(-1));
      if (row) return json(response, row);
    }
    if ([active.root + '/participations/lookup', active.root + '/enrollments/lookup'].includes(path) && method === 'POST') {
      const requested = JSON.parse(body);
      const keys = new Set(requested.keys);
      const synthetic = [...active.rows.values()].filter(row => keys.delete(row.participationId));
      if (synthetic.length) {
        const items = path.endsWith('/enrollments/lookup')
          ? synthetic.map(({ domainId, participationId, enrollmentStatus }) => ({ domainId, participationId, enrollmentStatus }))
          : synthetic;
        if (!keys.size) return json(response, { items, notFound: [] });
        const current = await source(path, method, JSON.stringify({ keys: [...keys] }));
        if (!current.ok) return forward(response, current);
        const lookup = await current.json();
        return json(response, { items: [...items, ...lookup.items], notFound: lookup.notFound });
      }
    }
  }
  return forward(response, await source(path, method, body));
}

async function forward(response, upstreamResponse) {
  const body = Buffer.from(await upstreamResponse.arrayBuffer());
  response.writeHead(upstreamResponse.status, { 'Content-Type': upstreamResponse.headers.get('content-type') || 'text/plain' });
  response.end(body);
}

createServer((request, response) => {
  handle(request, response).catch(() => json(response, { error: 'student fixture request failed' }, 502));
}).listen(8080);
