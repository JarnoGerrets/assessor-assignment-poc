import { failureLabels, transferLabels } from './results.js';
import { assignmentDialog, assignmentPerson } from './assignment-dialog.js';

export function resultMessage(result) {
  const row = result.results?.[0];
  if (!row) throw new Error('Ongeldig verwerkingsantwoord.');
  const transfers = transferLabels;
  return `${row.status === 'processed' ? 'Toewijzing lokaal geregistreerd.' : row.status === 'unchanged' ? 'Toewijzing ongewijzigd.' : failureLabels[row.errorCode] || 'Toewijzing niet verwerkt.'} ${row.message || ''} ${row.transfer ? transfers[row.transfer.status]?.toLowerCase() || 'Overdrachtstatus onbekend.' : ''}`.trim();
}

/** Modal lifetime is subordinate to the captured user/session context. */
export function openAssignment({ client, context, session, participation, onResult, trigger = document.activeElement }) {
  if (document.querySelector('dialog[open]')) return;
  const scope = context.capture();
  const { dialog, form, fields, status, cancel, confirm } = assignmentDialog({
    title: 'Beoordelaar toewijzen', titleId: 'assignment-title', session, confirmText: 'Beoordelaar toewijzen',
  });
  const label = document.createElement('label');
  label.htmlFor = 'assignment-assessor';
  label.textContent = 'Beoordelaar';
  const select = document.createElement('select');
  select.id = label.htmlFor;
  select.disabled = true;
  fields.append(assignmentPerson(participation), label, select);
  select.append(new Option('Kies een beoordelaar', ''));
  status.textContent = 'Beoordelaars laden…';
  let busy = false, closed = false, candidates;
  const close = () => { if (!closed) dialog.close(); };
  const blockBusyEscape = event => { if (busy && event.key === 'Escape') { event.preventDefault(); event.stopImmediatePropagation(); } };
  document.addEventListener('keydown', blockBusyEscape, true);
  dialog.addEventListener('cancel', event => { if (busy) event.preventDefault(); });
  dialog.addEventListener('close', () => {
    document.removeEventListener('keydown', blockBusyEscape, true);
    closed = true; scope.signal.removeEventListener('abort', close); dialog.remove();
    if (!scope.signal.aborted && trigger?.isConnected) trigger.focus();
  }, { once: true });
  scope.signal.addEventListener('abort', close, { once: true });
  dialog.addEventListener('keydown', event => {
    if (event.key === 'Escape' && busy) { event.preventDefault(); event.stopPropagation(); return; }
    if (event.key !== 'Tab') return;
    const controls = [...dialog.querySelectorAll('button:not(:disabled), select:not(:disabled)')];
    const index = controls.indexOf(document.activeElement);
    if (event.shiftKey && index <= 0) { event.preventDefault(); controls.at(-1)?.focus(); }
    else if (!event.shiftKey && (index < 0 || index === controls.length - 1)) { event.preventDefault(); controls[0]?.focus(); }
  });
  cancel.onclick = close;
  select.onchange = () => { confirm.disabled = busy || !candidates?.items.some(item => item.assessorId === select.value); };
  document.body.append(dialog); dialog.showModal(); cancel.focus();
  client.getCandidates(participation.participationId).then(response => {
    scope.assertCurrent(); if (closed) return;
    if (response.participationId !== participation.participationId || response.purpose !== 'assign' || !Array.isArray(response.items)) throw new Error('Ongeldige kandidatenlijst.');
    candidates = response;
    if (response.unavailableReason || response.activeAssignmentId) {
      status.textContent = failureLabels[response.unavailableReason] || 'Toewijzen is niet beschikbaar. Ververs de deelnemerslijst.'; return;
    }
    for (const candidate of response.items) select.append(new Option(candidate.displayName, candidate.assessorId));
    select.disabled = !response.items.length;
    status.textContent = response.items.length ? '' : 'Geen bevoegde beoordelaars beschikbaar.';
  }).catch(error => { if (!closed && !scope.signal.aborted) status.textContent = `Beoordelaars laden mislukt. ${error.message}`; });
  form.onsubmit = async event => {
    event.preventDefault();
    const candidate = candidates?.items.find(item => item.assessorId === select.value);
    if (busy || confirm.disabled || !candidate) return;
    busy = true; confirm.disabled = true; cancel.disabled = true; select.disabled = true;
    status.textContent = 'Toewijzing registreren…';
    const items = [{ participationId: participation.participationId, assessorId: candidate.assessorId, expectedRevision: candidates.currentRevision }];
    let result = null, message;
    try {
      const response = await client.assign(items);
      scope.assertCurrent();
      message = resultMessage(response);
      result = response;
    } catch (error) {
      if (scope.signal.aborted) return;
      message = `Uitkomst niet bevestigd. ${error.message} De actuele gegevens zijn opnieuw opgehaald; controleer deze voordat u opnieuw toewijst.`;
    }
    try {
      const refreshed = await onResult(result, message, { kind: 'assign', items, assessors: [{ next: candidate.displayName }] });
      scope.assertCurrent(); close();
      const action = refreshed?.querySelector('[data-action="assign"]:not(:disabled)');
      (action || refreshed)?.focus();
    } catch (error) {
      if (scope.signal.aborted) return;
      status.textContent = `${message} Verversen mislukt. Herlaad de pagina om de actuele toestand te controleren.`;
      cancel.disabled = false; cancel.textContent = 'Sluiten'; busy = false;
      // Confirmation stays locked until a successful authoritative page reload.
    }
  };
}
