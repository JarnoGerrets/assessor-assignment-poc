import { restoreAssignmentFocus } from './assignment-dialog.js';
import { observeRosterRead } from './roster-read.js';
import { unconfirmedResult } from './assignment-messages.js';

// A new roster takes precedence over every candidate read, even if the user
// changes the selection or purpose before that roster arrives.
const transitions = {
  roster: ['loading', 'closed'],
  loading: ['roster', 'checking', 'closed'],
  checking: ['roster', 'loading', 'ready', 'closed'],
  ready: ['roster', 'loading', 'checking', 'sending', 'closed'],
  sending: ['finished', 'closed'],
  finished: ['closed'],
  closed: [],
};

export function startConfirmation(ui, { scope, trigger, session, refresh, command, send, onResult, sending, messageFor }) {
  const { dialog, confirm, cancel, accept, status, reviewed, onConfirm } = ui;
  let phase = 'loading';
  let request;
  const active = () => dialog.open && !scope.signal.aborted;
  const editable = () => active() && !['sending', 'finished'].includes(phase);
  function transition(next) {
    if (phase !== next && !transitions[phase].includes(next)) throw new Error(`Invalid transition: ${phase} -> ${next}`);
    dialog.dataset.phase = phase = next;
    confirm.disabled = phase !== 'ready';
  }
  // Build the command again on submit. A button or input event is never proof
  // that the selected rows, candidates and review still form a valid command.
  function check() {
    if (!active() || !['checking', 'ready'].includes(phase)) return;
    const current = reviewed() && command();
    transition(current ? 'ready' : 'checking');
    return current;
  }
  function beginRead() {
    if (!editable() || phase === 'roster') return;
    request?.abort();
    request = new AbortController();
    const { signal } = request;
    transition('loading');
    const current = () => active() && !signal.aborted && phase === 'loading';
    return { signal, current, complete() {
      if (!current()) return;
      transition('checking');
      check();
    } };
  }
  dialog.awaitRoster = pending => {
    if (!editable()) return;
    request?.abort();
    request = new AbortController();
    const { signal } = request;
    transition('roster');
    pending.catch(() => {
      if (signal.aborted || !active()) return;
      status.textContent = 'Deelnemers verversen mislukt. Controleer de actuele gegevens voordat u bevestigt.';
    });
  };
  dialog.refreshLive = data => {
    if (!editable()) return;
    request?.abort();
    transition('loading');
    if (data?.session?.domain?.domainId !== session.domain?.domainId) {
      close();
      return;
    }
    if (data?.session?.sessionId !== session.sessionId || !Array.isArray(data.items) ||
        data.totalCount !== data.items.length ||
        new Set(data.items.map(row => row.participationId)).size !== data.items.length ||
        data.items.some(row => row.sessionId !== session.sessionId)) {
      transition('roster');
      status.textContent = 'Ongeldige deelnemerslijst.';
      return;
    }
    dialog.updateSession(data.session);
    return refresh(data);
  };

  function close() {
    if (phase === 'closed') return;
    const restore = phase !== 'sending' && !scope.signal.aborted;
    transition('closed');
    request?.abort();
    document.removeEventListener('keydown', blockEscape, true);
    scope.signal.removeEventListener('abort', close);
    if (dialog.open) dialog.close();
    dialog.remove();
    if (restore) restoreAssignmentFocus(trigger);
  }
  function blockEscape(event) {
    if (phase === 'sending' && event.key === 'Escape') {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  }
  document.addEventListener('keydown', blockEscape, true);
  scope.signal.addEventListener('abort', close, { once: true });
  dialog.addEventListener('close', close, { once: true });
  dialog.addEventListener('cancel', event => {
    event.preventDefault();
    if (phase !== 'sending') close();
  });
  dialog.addEventListener('keydown', event => {
    if (event.key !== 'Tab') return;
    const controls = [...dialog.querySelectorAll('button, select, input, textarea, summary, [tabindex="0"]')]
      .filter(el => !el.matches(':disabled') && !el.closest('[inert]') && el.getClientRects().length);
    const index = controls.indexOf(document.activeElement);
    if (index < 0 || index === (event.shiftKey ? 0 : controls.length - 1)) {
      event.preventDefault();
      (event.shiftKey ? controls.at(-1) : controls[0])?.focus();
    }
  });
  cancel.onclick = () => { if (phase !== 'sending') close(); };
  accept.onchange = check;
  onConfirm(async () => {
    const current = check();
    if (!current) return;
    transition('sending');
    dialog.dataset.submitted = 'true';
    cancel.disabled = accept.disabled = true;
    status.textContent = sending;
    status.focus();
    let result = null, message;
    try {
      const response = await send(current);
      if (!active()) return;
      message = messageFor?.(response);
      result = response;
    } catch {
      if (!active()) return;
      message = unconfirmedResult;
    }
    try {
      const destination = await onResult(result, message, current);
      if (!active()) return;
      close();
      const action = current.kind === 'assign' && !current.bulk &&
        destination?.querySelector('[data-action="assign"]:not(:disabled)');
      (action || destination)?.focus();
    } catch {
      if (!active()) return;
      transition('finished');
      status.textContent = result ?
        'De verwerking is afgerond. Het resultaat kan niet worden geopend. Open de pagina opnieuw om de actuele gegevens te controleren.' :
        `${message} Verversen mislukt. Herlaad de pagina om de actuele toestand te controleren.`;
      cancel.disabled = false;
      cancel.textContent = 'Sluiten';
      cancel.focus();
    }
  });
  document.body.append(dialog);
  dialog.showModal();
  cancel.focus();
  return { beginRead, check, start() {
    refresh();
    observeRosterRead(dialog, scope.signal);
  } };
}
