import { element, lineIcon, participantsIconPath } from './components.js';

const list = new Intl.ListFormat('nl', { type: 'conjunction' });
export function presenceText(names) {
  if (!names.length) return '';
  return list.format(names) + (names.length === 1 ? ' heeft' : ' hebben') + ' dit toetsmoment ook geopend.';
}

// This channel only updates a status label. It never schedules a business read.
export function presenceState(invoke, display) {
  let session = null, online = false, visit = 0, version = 0, failed = false;
  const unknown = 'Aanwezigheid tijdelijk onbekend.';
  async function send() {
    const current = ++visit;
    version = 0;
    failed = false;
    display(session && !online ? unknown : '');
    if (!online) return;
    let accepted;
    try { accepted = await invoke(session, current); }
    catch { accepted = false; }
    if (visit === current && session && !accepted) {
      failed = true;
      display(unknown);
    }
  }
  return {
    select(id) {
      if (id === session) return;
      session = id;
      return send();
    },
    ready() {
      online = true;
      if (session) return send();
    },
    resume() {
      if (online && !failed) return;
      // The socket may have survived an offline event and still hold the previous visit.
      online = true;
      return send();
    },
    lost() {
      ++visit;
      online = false;
      display(session ? unknown : '');
    },
    changed(update) {
      if (!online || !session || update.visit !== visit || update.version <= version) return;
      version = update.version;
      display(presenceText(update.names));
    },
  };
}

function label(parent) {
  let status = parent.querySelector(':scope > .session-presence');
  if (!status) {
    status = element('div', null, 'session-presence');
    status.setAttribute('role', 'status');
    status.setAttribute('aria-atomic', 'true');
    status.append(lineIcon(participantsIconPath), element('span'));
    parent.prepend(status);
  }
  return status;
}

export function watchPresence(connection, page, sessionId, signal) {
  let targets = [], message = '';
  function display(text) {
    message = text;
    for (const status of targets) {
      if (status.lastChild.textContent !== text) status.lastChild.textContent = text;
      status.hidden = !text;
    }
  }
  const state = presenceState((id, visit) => connection.invoke('SetSession', id, visit), display);
  function sync() {
    const screen = page.lastElementChild;
    const roster = screen?.matches('.participants, .participation-details');
    const dialog = document.querySelector('dialog.assignment-dialog[open]');
    // A transfer retry in S08 is still a historical result. S04–S07 recovery edits are live.
    const editing = dialog && (roster || !dialog.querySelector('#transfer-title'));
    const id = sessionId();
    targets = [];
    if (id && roster) targets.push(label(screen));
    if (id && editing) targets.push(label(dialog.querySelector('.assignment-dialog-heading')));
    state.select(id && (roster || editing || screen?.hasAttribute('data-opening-details')) ? id : null);
    display(message);
  }

  // S03, S06 and S08 share a hash. Only observe top-level screen and dialog replacement.
  const observer = new MutationObserver(sync);
  observer.observe(page, { childList: true });
  observer.observe(document.body, { childList: true });
  connection.on('PresenceChanged', state.changed);
  signal.addEventListener('abort', () => {
    observer.disconnect();
    connection.off('PresenceChanged', state.changed);
    state.lost();
    targets = [];
  }, { once: true });
  sync();
  return state;
}
