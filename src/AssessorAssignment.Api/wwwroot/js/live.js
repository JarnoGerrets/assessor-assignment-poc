import { watchPresence } from './presence.js';

// One running read and at most one trailing read, also during a sustained burst.
export function refreshQueue(read, failed, delay = 160) {
  let timer, running = false, dirty = false, disposed = false;
  let lastRead = -Infinity, interval = 0;
  function schedule() {
    if (disposed || running || timer || !dirty || document.hidden) return;
    const wait = typeof delay === 'function' ? delay() : delay;
    const screenDelay = Number.isFinite(wait) && wait >= 0 ? wait : 160;
    timer = setTimeout(async () => {
      timer = null;
      if (disposed || document.hidden) return;
      running = true;
      dirty = false;
      lastRead = performance.now();
      try { await read(); }
      catch (error) { if (!disposed && error.name !== 'AbortError') failed(error); }
      finally { running = false; schedule(); }
    }, Math.max(screenDelay, interval - (performance.now() - lastRead)));
  }
  return {
    reset() {
      clearTimeout(timer);
      timer = null;
      dirty = false;
      lastRead = -Infinity;
    },
    request(minInterval = 0) {
      // Reconnect and return-to-tab reads take precedence over a delayed bulk refresh.
      if (timer && minInterval < interval) { clearTimeout(timer); timer = null; }
      interval = dirty ? Math.min(interval, minInterval) : minInterval;
      dirty = true;
      schedule();
    },
    dispose() { disposed = true; clearTimeout(timer); },
  };
}

export function concernsSession(change, sessionId) {
  if (change.kind === 'assessors') return false;
  if (!sessionId) return change.kind !== 'roster';
  return !change.sessionIds?.length || change.sessionIds.includes(sessionId);
}

const backoff = attempt => [1000, 2000, 5000, 10000][attempt] ?? 30000;

export function concernsAssessors(change) {
  return change.kind === 'assignment' || change.kind === 'assessors' || change.assessors === true ||
    !change.sessionIds?.length;
}

export function connectLive({ userId, sessionId, dashboard = () => false, assessors = () => false, details = () => false, view = sessionId,
  registered, disconnected, read, report, delay, presencePage, signalR = globalThis.signalR }) {
  const events = new AbortController();
  const { signal } = events;
  let connected = false, warning = '', failure = '', broker = '';
  let readRetry, failures = 0;
  let retry, attempt = 0, starting = false, generation = 0;
  const display = () => {
    if (!signal.aborted) report([warning, failure, broker].filter(Boolean).join(' '));
  };
  const lost = () => {
    disconnected?.();
    presence?.lost();
    generation++;
    connected = false;
    warning = 'Liveverbinding verbroken. Gegevens kunnen verouderd zijn.';
    display();
  };
  let requested;
  const currentView = target => target && target.view === view() && target.session === sessionId()
    && target.dashboard === dashboard();
  function resetView() {
    queue.reset();
    clearTimeout(readRetry);
    requested = undefined;
    failures = 0;
    failure = '';
    display();
  }
  function request(minInterval = 0, refreshHistory = true, historyOnly = false) {
    if (!currentView(requested)) {
      resetView();
      requested = { view: view(), session: sessionId(), dashboard: dashboard(), refreshHistory: false, roster: false, retry: false };
    }
    // A transfer hint must not overwrite a queued profile change or reconnect.
    requested.refreshHistory ||= refreshHistory;
    requested.roster ||= !historyOnly;
    queue.request(minInterval);
  }
  function retryRead(target) {
    if (failures >= 3) return;
    readRetry = setTimeout(() => {
      if (target !== requested || !currentView(target)) return;
      target.retry = true;
      queue.request();
    }, backoff(failures++));
  }
  // A successful navigation can satisfy the same retry as a live read.
  // Leave the queue intact for hints that arrived while navigation was pending.
  function rosterApplied() {
    clearTimeout(readRetry);
    if (requested) requested.retry = false;
    failures = 0;
    failure = '';
    if (connected) warning = '';
    display();
  }
  const queue = refreshQueue(async () => {
    const target = requested;
    if (!currentView(target) || !(target.roster || target.refreshHistory || target.retry)) return;
    const current = generation;
    const options = {
      refreshHistory: target.refreshHistory || target.retry, historyOnly: !target.roster && !target.retry,
      // A catch-up started inside this read covers hints already queued for
      // the same view. Anything arriving after it starts still gets a turn.
      consumePending() {
        if (signal.aborted || current !== generation || target !== requested || !currentView(target)) return;
        target.refreshHistory = target.roster = target.retry = false;
        queue.reset();
      },
    };
    target.refreshHistory = target.roster = target.retry = false;
    // History has its own error UI. It cannot satisfy a failed roster read,
    // consume its back-off timer or clear its warning.
    if (!options.historyOnly) clearTimeout(readRetry);
    let applied;
    try { applied = await read(request, options); }
    catch (error) {
      if (current === generation && currentView(target)) throw error;
      return;
    }
    if (options.historyOnly || current !== generation || !currentView(target) || signal.aborted) return;
    if (applied === false) {
      // A write in progress or an interrupted read is not a successful retry.
      if (failures) retryRead(target);
      return;
    }
    rosterApplied();
  }, error => {
    // A reconnected API may precede its sources. Retry transient failures only, never poll.
    if (!error.status || error.status >= 500) retryRead(requested);
    // The assessor page replaces the table with its own accessible error and retry.
    failure = assessors() ? '' : [502, 503, 504].includes(error.status)
      ? 'Brongegevens tijdelijk niet beschikbaar. De getoonde gegevens kunnen verouderd zijn.'
      : 'Actualiseren via de centrale API is mislukt. De getoonde gegevens kunnen verouderd zijn.';
    display();
  }, delay);
  const ready = configured => {
    if (signal.aborted) return;
    generation++;
    connected = true;
    presence?.ready();
    broker = configured ? '' : 'Service Bus niet ingesteld. Externe wijzigingen komen niet automatisch binnen.';
    display();
    if (!registered?.()) request();
  };
  const changed = change => {
    if (signal.aborted) return;
    // Closed sessions have no candidate links. Their histories still show current profile names.
    if (!(assessors() ? concernsAssessors(change) : concernsSession(change, sessionId()))) {
      if (details() && (change.kind === 'assessors' || change.assessors === true)) request(0, true, true);
      return;
    }
    const profiles = change.kind === 'roster' || change.assessors === true || !change.sessionIds?.length;
    request(dashboard() ? 3000 : 0, profiles);
  };
  const connection = signalR && new signalR.HubConnectionBuilder()
    .withUrl('/live/assignments?' + new URLSearchParams({ userId }))
    .withAutomaticReconnect({ nextRetryDelayInMilliseconds: ctx => backoff(ctx.previousRetryCount) })
    .configureLogging(signalR.LogLevel.None)
    .build();
  const presence = connection && presencePage && watchPresence(connection, presencePage, sessionId, signal);

  function retryLater() {
    if (signal.aborted || retry) return;
    lost();
    retry = setTimeout(start, backoff(attempt++));
  }
  async function start() {
    clearTimeout(retry);
    retry = null;
    if (signal.aborted || starting || connection?.state !== 'Disconnected') return;
    starting = true;
    try { await connection.start(); attempt = 0; }
    catch { retryLater(); }
    finally { starting = false; }
  }
  function resume() {
    if (document.hidden) return;
    if (connection?.state === 'Connected' && navigator.onLine) {
      connected = true;
      presence?.resume();
    }
    start();
    request();
  }
  document.addEventListener('visibilitychange', resume, { signal });
  window.addEventListener('pageshow', resume, { signal });
  window.addEventListener('online', resume, { signal });
  window.addEventListener('focus', resume, { signal });
  window.addEventListener('offline', lost, { signal });
  if (connection) {
    connection.on('Ready', ready);
    connection.on('Changed', changed);
    connection.onreconnecting(lost);
    connection.onclose(retryLater);
    start();
  } else lost();

  return {
    request,
    rosterApplied,
    resetView,
    dispose() {
      events.abort();
      clearTimeout(retry);
      clearTimeout(readRetry);
      queue.dispose();
      connection?.off('Ready', ready);
      connection?.off('Changed', changed);
      return connection?.stop();
    },
  };
}

// Preserve position and restore focus by stable row key across table renders.
export function preserveView(root, render) {
  const active = document.activeElement;
  const row = active.closest('tr');
  const index = row?.sectionRowIndex;
  const scroller = root.querySelector('.session-scroll');
  const [x, y] = [window.scrollX, window.scrollY];
  const left = scroller?.scrollLeft;
  render();
  if (scroller) {
    const next = root.querySelector('.session-scroll');
    if (next) next.scrollLeft = left;
  }
  if (!active.isConnected) {
    const key = row?.dataset.participationId || row?.dataset.sessionId || row?.dataset.assessorId;
    const replacement = key && [...root.querySelectorAll('tr')].find(item =>
      (item.dataset.participationId || item.dataset.sessionId || item.dataset.assessorId) === key);
    let target = key ? replacement?.querySelector(active.tagName)
      : active.id ? document.getElementById(active.id)
      : [...root.querySelectorAll('[data-action]')].find(button => button.dataset.action === active.dataset.action);
    if (row?.dataset.participationId && (!target || target.disabled)) {
      const rows = root.querySelectorAll('.participant-table tbody tr');
      const next = rows[Math.min(index, rows.length - 1)];
      target = next?.querySelector(`${active.tagName}:enabled`) ?? next?.querySelector('button') ?? root.querySelector('#participant-issues');
    }
    if (row?.dataset.sessionId && active.tagName === 'A') {
      target = Array.from(replacement?.querySelectorAll('a') ?? []).find(link => link.dataset.reason === active.dataset.reason)
        ?? replacement?.querySelector('.session-row-link') ?? document.querySelector('#session-search');
    }
    target?.focus({ preventScroll: true });
  }
  window.scrollTo(x, y);
}
