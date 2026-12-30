import { transferKind, transferLabels } from './assignment-status.js';
import { failureLabels, invalidResult, proposalLabels } from './assignment-messages.js';
import { assignmentDialog, assignmentPerson, sameCandidates, studentLabel } from './assignment-dialog.js';

export function resultMessage(result) {
  const row = result.results?.[0];
  if (!row) throw new Error(invalidResult);
  if (row.status !== 'processed') return row.status === 'unchanged' ? 'Toewijzing ongewijzigd.' :
    failureLabels[row.errorCode] || 'Toewijzing niet verwerkt.';
  return `Toewijzing lokaal geregistreerd. ${transferLabels[transferKind(row.transfer)].toLowerCase()}.`;
}

/** Modal lifetime is subordinate to the captured user/session context. */
export function openAssignment({ client, context, session, participation, onResult, trigger = document.activeElement }) {
  if (document.querySelector('dialog[open]')) return;
  const scope = context.capture();
  const { dialog, form, fields, status, cancel, confirm, conflict, accept, reviewed } = assignmentDialog({
    title: 'Beoordelaar toewijzen', titleId: 'assignment-title', session, confirmText: 'Beoordelaar toewijzen',
  });
  const label = document.createElement('label');
  label.htmlFor = 'assignment-assessor';
  label.textContent = 'Beoordelaar';
  const select = document.createElement('select');
  select.id = label.htmlFor;
  select.disabled = true;
  let displayed = participation;
  const labelAssessor = () => select.setAttribute('aria-label', `Beoordelaar voor ${studentLabel(displayed.student, displayed.isResit)}`);
  labelAssessor();
  fields.append(assignmentPerson(displayed), label, select);
  select.append(new Option('Kies een beoordelaar', ''));
  status.textContent = 'Beoordelaars laden…';
  let busy = false, closed = false, candidates, request;
  const close = () => { if (!closed) dialog.close(); };
  const blockBusyEscape = event => { if (busy && event.key === 'Escape') { event.preventDefault(); event.stopImmediatePropagation(); } };
  document.addEventListener('keydown', blockBusyEscape, true);
  dialog.addEventListener('cancel', event => { if (busy) event.preventDefault(); });
  dialog.addEventListener('close', () => {
    document.removeEventListener('keydown', blockBusyEscape, true);
    request?.abort();
    closed = true; scope.signal.removeEventListener('abort', close); dialog.remove();
    if (!busy && !scope.signal.aborted) (trigger?.isConnected ? trigger : document.querySelector('[data-action="assign"]'))?.focus();
  }, { once: true });
  scope.signal.addEventListener('abort', close, { once: true });
  dialog.addEventListener('keydown', event => {
    if (event.key === 'Escape' && busy) { event.preventDefault(); event.stopPropagation(); return; }
    if (event.key !== 'Tab') return;
    const controls = [...dialog.querySelectorAll('button:not(:disabled), select:not(:disabled), label:not([hidden]) input')];
    const index = controls.indexOf(document.activeElement);
    if (event.shiftKey && index <= 0) { event.preventDefault(); controls.at(-1)?.focus(); }
    else if (!event.shiftKey && (index < 0 || index === controls.length - 1)) { event.preventDefault(); controls[0]?.focus(); }
  });
  cancel.onclick = close;
  accept.onchange = select.onchange = () => {
    if (select.value && !select.disabled) status.textContent = '';
    confirm.disabled = busy || !reviewed() || !candidates?.items.some(item => item.assessorId === select.value);
  };
  document.body.append(dialog); dialog.showModal(); cancel.focus();
  async function loadCandidates() {
    request?.abort();
    request = new AbortController();
    const { signal } = request;
    try {
      const response = await client.getCandidates(participation.participationId, 'assign', { signal });
      scope.assertCurrent();
      if (closed || signal.aborted || busy) return;
      const previous = select.value;
      if (response.participationId !== participation.participationId || response.purpose !== 'assign' ||
          !Array.isArray(response.items)) throw new Error(proposalLabels.invalidCandidates);
      if (!response.unavailableReason && !response.activeAssignment && !select.disabled &&
          response.currentRevision === candidates?.currentRevision && sameCandidates(candidates?.items, response.items)) return;
      select.replaceChildren(new Option('Kies een beoordelaar', ''));
      select.disabled = confirm.disabled = true;
      if (response.currentRevision !== (candidates?.currentRevision ?? participation.revision))
        conflict('De toewijzing is intussen gewijzigd.');
      candidates = response;
      if (response.unavailableReason || response.activeAssignmentId) {
        status.textContent = failureLabels[response.unavailableReason] || 'Toewijzen is niet beschikbaar. Controleer de deelnemerslijst.';
        return;
      }
      for (const candidate of response.items) select.append(new Option(candidate.displayName, candidate.assessorId));
      select.disabled = !response.items.length;
      select.value = previous;
      status.textContent = previous && !select.value ? 'Deze beoordelaar is niet meer bevoegd of beschikbaar. Kies opnieuw.'
        : response.items.length ? '' : 'Geen bevoegde beoordelaars beschikbaar.';
      select.onchange();
    } catch (error) {
      if (signal.aborted || closed || scope.signal.aborted || busy) return;
      candidates = null;
      select.disabled = confirm.disabled = true;
      status.textContent = [502, 503, 504].includes(error.status)
        ? 'De beoordelaarsbron is tijdelijk niet beschikbaar.' : 'Beoordelaars laden mislukt. ' + error.message;
    }
  }
  dialog.refreshLive = async data => {
    if (busy || closed) return;
    dialog.updateSession(data.session);
    const current = data.items.find(row => row.participationId === participation.participationId);
    if (current) {
      displayed = current;
      fields.querySelector('.assignment-person').replaceWith(assignmentPerson(displayed));
      labelAssessor();
    }
    if (!current?.availableActions.includes('assign') || current.activeAssignment) {
      request?.abort();
      candidates = null;
      select.disabled = confirm.disabled = true;
      status.textContent = current?.activeAssignment ? 'Deze deelnemer is inmiddels toegewezen. Controleer de huidige beoordelaar.'
        : 'Deze deelname is niet meer beschikbaar voor toewijzing. Controleer de inschrijving.';
      return;
    }
    await loadCandidates();
  };
  loadCandidates();
  form.onsubmit = async event => {
    event.preventDefault();
    if (!dialog.open || scope.signal.aborted) return;
    const candidate = candidates?.items.find(item => item.assessorId === select.value);
    if (busy || confirm.disabled || !candidate) return;
    dialog.dataset.submitted = 'true';
    busy = true; confirm.disabled = true; cancel.disabled = true; select.disabled = true;
    status.textContent = 'Toewijzing registreren…';
    const items = [{ participationId: participation.participationId, assessorId: candidate.assessorId, expectedRevision: candidates.currentRevision }];
    const attempts = new Map([[participation.participationId, displayed.isResit]]);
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
      const refreshed = await onResult(result, message, { kind: 'assign', items, attempts, assessors: [{ next: candidate.displayName }] });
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
