export function cancelled() {
  return new DOMException('De pagina- of gebruikerscontext is gewijzigd.', 'AbortError');
}

/** Page scope for selections and requests. Rendered screens belong to their host. */
export function createContext(page = 'dashboard', sessionId = null) {
  let user = null;
  let sessionFilters = { q: '', readiness: '' };
  let controller = new AbortController();
  let version = 0;
  const selections = new Set();
  const listeners = new Set();

  function transition(nextUser, nextPage) {
    controller.abort();
    controller = new AbortController();
    version++;
    user = nextUser;
    page = nextPage;
    selections.clear();
    for (const listener of listeners) listener();
  }

  return {
    get user() { return user; },
    get page() { return page; },
    get sessionId() { return sessionId; },
    get sessionFilters() { return sessionFilters; },
    selections,
    switchUser(nextUser) {
      // Initial discovery activates the requested deep link in one transition.
      if (user) sessionId = null;
      sessionFilters = { q: '', readiness: '' };
      transition(nextUser, page);
    },
    navigate(nextPage, nextSessionId = null) { sessionId = nextSessionId; transition(user, nextPage); },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    capture() {
      const capturedVersion = version;
      const signal = controller.signal;
      return Object.freeze({
        user, page, signal,
        assertCurrent() {
          if (signal.aborted || capturedVersion !== version) throw cancelled();
        },
      });
    },
    async load(loader) {
      const scope = this.capture();
      try {
        const result = await loader(scope);
        scope.assertCurrent();
        return result;
      } catch (error) {
        // Even a transport that ignores abort cannot surface old successes/errors.
        scope.assertCurrent();
        throw error;
      }
    },
  };
}
