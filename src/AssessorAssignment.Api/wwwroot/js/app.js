import { connectLive } from './live.js';
import { loadMoments } from './moments.js';
import { loadDashboard } from './dashboard.js';
import { loadParticipants } from './participants.js';
import { readRoster } from './roster-read.js';
import { loadAssessors } from './assessors.js';
import { createContext } from './context.js';
import { initialDemoUser, rememberDemoUser } from './demo-identity.js';
import { createClient, createExampleAdapter, createHttpAdapter } from './client.js';
import { closeDialogs, emptyState, errorState, loadingState, pageHeading } from './components.js';

const pages = {
  dashboard: { title: 'Dashboard', path: '<path d="m3 10 9-7 9 7v11h-6v-7H9v7H3z"/>' },
  toetsmomenten: { title: 'Toetsmomenten', path: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v4m10-4v4M3 10h18"/>' },
  beoordelaars: { title: 'Beoordelaars', path: '<circle cx="12" cy="7" r="4"/><path d="M4 21v-3a8 8 0 0 1 16 0v3z"/>' },
};

export function parseRoute(hash) {
  const [page, id, filter, extra] = hash.slice(1).split('/');
  const sessionId = page === 'toetsmomenten' && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id || '')
    ? id.toLowerCase() : null;
  return {
    page: Object.hasOwn(pages, page) ? page : 'dashboard',
    sessionId,
    transferIssues: !!sessionId && filter === 'overdrachtsproblemen' && extra === undefined,
  };
}

async function shellPage(scope) {
  if (scope.page === 'dashboard') return loadDashboard(scope);
  if (scope.page === 'toetsmomenten') {
    if (!scope.context.sessionId) return loadMoments(scope);
    const { transferIssues } = parseRoute(location.hash);
    return loadParticipants({ ...scope, initialFilters: { transferIssues } });
  }
  return loadAssessors(scope);
}

export function startApp({ adapter, loadPage = shellPage } = {}) {
  const route = () => {
    // Replace the bookmark in place, without dispatching another hashchange.
    if (location.hash === '#toewijzingen') history.replaceState(history.state, '', '#toetsmomenten');
    return parseRoute(location.hash);
  };
  const initial = route();
  const context = createContext(initial.page, initial.sessionId);
  const parameters = new URLSearchParams(location.search);
  const mode = parameters.get('adapter');
  const client = createClient({ context, adapter: adapter ?? (mode === 'examples' ? createExampleAdapter({ feedback: parameters.get('feedback') }) : createHttpAdapter()) });
  const page = document.querySelector('#page');
  const main = document.querySelector('#main');
  const selector = document.querySelector('#user');
  const announce = document.querySelector('#announce');
  const notice = document.querySelector('#live-warning');
  let live, currentUser, loading;
  const unsubscribe = context.subscribe(() => {
    const newConnection = context.user && client.mode === 'http' && !adapter && currentUser !== context.user;
    // On direct entry, read once after joining the domain. HTTP still works if SignalR is offline.
    let release;
    const registration = newConnection ? new Promise(resolve => {
      const { signal } = context.capture();
      release = () => {
        clearTimeout(timeout);
        signal.removeEventListener('abort', release);
        release = null;
        resolve();
      };
      const timeout = setTimeout(release, 800);
      signal.addEventListener('abort', release, { once: true });
    }) : null;
    if (!newConnection) live?.resetView();
    loading = refresh(registration);
    if (!newConnection) return;
    currentUser = context.user;
    live?.dispose();
    notice.hidden = true;
    notice.textContent = '';
    live = connectLive({
      userId: currentUser.userId,
      assessors: () => context.page === 'beoordelaars',
      details: () => page.lastElementChild?.matches('.participation-details, [data-opening-details]'),
      // Start HTTP immediately on connection failure. Ready will catch up after recovery.
      disconnected: () => release?.(),
      registered() {
        if (!release) return false;
        release();
        return true;
      },
      sessionId: () => context.sessionId,
      dashboard: () => context.page === 'dashboard',
      delay: () => page.lastElementChild?.returningToParticipants ? 160 : page.lastElementChild?.liveDelay ?? 160,
      // Large result sets also have a screen lifetime within the same session route.
      view: () => {
        const screen = page.lastElementChild;
        return screen?.liveDelay && !screen.returningToParticipants ? (screen.liveToken ??= Symbol()) : context.capture().signal;
      },
      presencePage: page,
      report(message) {
        notice.textContent = message;
        notice.hidden = !message;
      },
      async read(retry, options) {
        const scope = context.capture();
        await loading;
        scope.assertCurrent();
        const screen = page.lastElementChild;
        const dialog = document.querySelector('dialog[open]');
        if (dialog?.dataset.submitted) return false;
        if (options.historyOnly && screen?.refreshHistory) {
          screen.refreshHistory();
          return;
        }
        if (options.historyOnly && !screen?.hasAttribute('data-opening-details')) return;
        if (screen?.refreshLive) {
          if (context.page === 'beoordelaars') await screen.refreshLive(retry);
          else return screen.refreshLive(options);
        } else if (dialog?.refreshLive) {
          // Recovery from S08. Never rewrite historical row results.
          const pending = client.getParticipations(context.sessionId);
          const data = await readRoster(scope.signal, pending);
          if (data) await document.querySelector('dialog[open]')?.refreshLive?.(data);
        } else if (initialFailure) {
          loading = refresh();
          await loading;
          if (initialFailure) throw initialFailure;
        }
      },
    });
  });
  let initialFailure;
  let users = [];
  let discoveryVersion = 0;
  let disposed = false;

  document.querySelector('#example-mode').hidden = client.mode !== 'examples';
  for (const link of document.querySelectorAll('[data-page]')) {
    // Only static icon paths from the supplied demo enter this markup.
    link.querySelector('svg')?.remove();
    link.insertAdjacentHTML('afterbegin', `<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${pages[link.dataset.page].path}</svg>`);
  }

  const pageTitle = () => context.sessionId ? 'Toewijzingen' : pages[context.page].title;

  function frame() {
    const title = pageTitle();
    document.title = `${title} | Windesheim Beoordelaarstoewijzing`;
    document.querySelector('#headtitle').textContent = title;
    for (const link of document.querySelectorAll('[data-page]')) {
      if (link.dataset.page === context.page) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    }
    const headings = pageHeading(title, context.user);
    if (context.page === 'dashboard' && context.user) {
      for (const heading of headings) heading.classList.add('sr');
    }
    return headings;
  }

  async function refresh(registration = null) {
    initialFailure = null;
    const renderScope = context.capture();
    closeDialogs();
    page.lastElementChild?.dispose?.();
    announce.textContent = '';
    page.replaceChildren(...frame());
    if (!context.user) return;
    page.setAttribute('aria-busy', 'true');
    page.append(loadingState());
    try {
      if (registration) {
        await registration;
        renderScope.assertCurrent();
      }
      const content = await context.load(scope => loadPage({ ...scope, client, context, requestRefresh: live?.request,
        rosterApplied: live?.rosterApplied,
        rosterDetails: !adapter && client.mode === 'http', exampleTools: parameters.get('tools') === 's08' }));
      if (disposed) return;
      renderScope.assertCurrent();
      page.replaceChildren(...frame(), content);
      page.setAttribute('aria-busy', 'false');
      announce.textContent = `${pageTitle()} geladen voor ${context.user.displayName}, ${context.user.domain.name}.`;
    } catch (error) {
      if (disposed || renderScope.signal.aborted || error.name === 'AbortError') return;
      initialFailure = error;
      const unavailable = context.sessionId && [403, 404].includes(error.status);
      const message = unavailable ? new Error('Dit toetsmoment is niet beschikbaar voor de geselecteerde gebruiker.') : error;
      page.replaceChildren(...frame(), errorState(message, () => refresh()));
      if (context.sessionId) {
        const back = document.createElement('a');
        back.href = '#toetsmomenten'; back.textContent = 'Terug naar toetsmomenten';
        back.className = 'session-open'; page.append(back);
      }
      page.setAttribute('aria-busy', 'false');
    }
  }

  async function discoverUsers() {
    const attempt = ++discoveryVersion;
    page.replaceChildren(...frame(), loadingState('Gebruikers laden…'));
    page.setAttribute('aria-busy', 'true');
    selector.disabled = true;
    selector.replaceChildren(new Option('Gebruikers laden…', ''));
    try {
      const response = await client.getUsers();
      if (disposed || attempt !== discoveryVersion) return;
      if (!Array.isArray(response.items) || response.totalCount !== response.items.length ||
          response.items.some(user => !user.userId || !user.displayName || !user.domain?.name)) {
        throw new Error('De gebruikerslijst heeft een ongeldig formaat.');
      }
      users = response.items;
      page.setAttribute('aria-busy', 'false');
      if (!users.length) {
        selector.replaceChildren(new Option('Geen gebruikers beschikbaar', ''));
        page.replaceChildren(...frame(), emptyState('Geen gebruikers beschikbaar', 'Er zijn geen fictieve gebruikers ontvangen.'));
        return;
      }
      selector.replaceChildren(...users.map(user => new Option(`${user.displayName} · ${user.domain.name}`, user.userId)));
      selector.disabled = false;
      activateUser(initialDemoUser(users));
    } catch (error) {
      if (disposed || attempt !== discoveryVersion) return;
      // Navigation invalidates pending discovery too. Restart it for the new page.
      if (error.name === 'AbortError') { discoverUsers(); return; }
      selector.replaceChildren(new Option('Gebruikers niet beschikbaar', ''));
      page.replaceChildren(...frame(), errorState(error, discoverUsers));
      page.setAttribute('aria-busy', 'false');
    }
  }

  function activateUser(user) {
    selector.value = user.userId;
    rememberDemoUser(user.userId);
    context.switchUser(user);
  }

  function onUserChange() {
    const user = users.find(user => user.userId === selector.value);
    if (user) {
      // Remove the previous user's session boundary before activating the next context.
      origin = null;
      if (context.page === 'toetsmomenten') history.replaceState(null, '', '#toetsmomenten');
      activateUser(user);
    }
  }

  let origin;
  function rememberMoment(event) {
    const link = event.target.closest('.session-overview a');
    if (!link || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    origin = { id: link.closest('tr').dataset.sessionId, reason: link.dataset.reason, y: window.scrollY };
  }
  async function onHashChange() {
    const next = route();
    const back = next.page === 'toetsmomenten' && !next.sessionId && origin?.id === context.sessionId;
    const previous = origin;
    if (next.page !== 'toetsmomenten') origin = null;
    context.navigate(next.page, next.sessionId);
    main.focus({ preventScroll: true });
    window.scrollTo(0, 0);
    if (!context.user) discoverUsers();
    if (back) {
      const { signal } = context.capture();
      await loading;
      if (signal.aborted) return;
      const row = [...page.querySelectorAll('.session-overview tr')].find(row => row.dataset.sessionId === previous.id);
      const target = Array.from(row?.querySelectorAll('a') ?? []).find(link => link.dataset.reason === previous.reason);
      (target ?? row?.querySelector('.session-row-link') ?? page.querySelector('#session-search'))?.focus({ preventScroll: true });
      window.scrollTo(0, previous.y);
    }
  }

  page.addEventListener('click', rememberMoment);
  selector.addEventListener('change', onUserChange);
  window.addEventListener('hashchange', onHashChange);
  discoverUsers();
  return {
    context, client,
    dispose() {
      disposed = true;
      discoveryVersion++;
      unsubscribe();
      live?.dispose();
      closeDialogs();
      page.lastElementChild?.dispose?.();
      page.replaceChildren();
      selector.removeEventListener('change', onUserChange);
      page.removeEventListener('click', rememberMoment);
      window.removeEventListener('hashchange', onHashChange);
      context.navigate(context.page); // Abort outstanding requests.
    },
  };
}
