import { sessionTime } from './moments.js';

export const failureLabels = Object.freeze({
  revisionConflict: 'De deelname is gewijzigd. Controleer de actuele gegevens en bevestig opnieuw.',
  assessorNotQualified: 'Deze beoordelaar is niet meer bevoegd voor deze toets.',
  assessorNotCertified: 'Deze beoordelaar is niet meer gecertificeerd.',
  participationNotEnrolled: 'De student is niet meer ingetekend.',
  assignmentAlreadyExists: 'Er bestaat al een actieve toewijzing.',
  resourceNotFound: 'De deelname is niet beschikbaar.',
  missingSourceData: 'Benodigde brongegevens ontbreken.',
  sessionCancelled: 'Dit toetsmoment is geannuleerd.', sessionCompleted: 'Dit toetsmoment is afgerond.',
  assessorNotFound: 'Deze beoordelaar is niet beschikbaar.',
});
export function resultMessage(result) {
  const row = result.results?.[0];
  if (!row) throw new Error('Ongeldig verwerkingsantwoord.');
  const transfers = { pendingPublication: 'Overdracht wacht op publicatie.', awaitingFeedback: 'Overdracht wacht op terugmelding.',
    notApplicable: 'Geen overdracht van toepassing.', confirmed: 'Externe verwerking bevestigd.', failed: 'Externe verwerking mislukt.', unnotApplicable: 'Geen overdracht van toepassing.', confirmed: 'Externe verwerking nog niet bevestigd.' };
  return `${row.status === 'processed' ? 'Toewijzing lokaal geregistreerd.' : row.status === 'unchanged' ? 'Toewijzing ongewijzigd.' : failureLabels[row.errorCode] || 'Toewijzing niet verwerkt.'} ${row.message || ''} ${row.transfer ? transfers[row.transfer.status] || 'Overdrachtstatus onbekend.' : ''}`.trim();
}

/** Modal lifetime is subordinate to the captured user/session context. */
export function openAssignment({ client, context, session, participation, onResult }) {
  if (document.querySelector('dialog[open]')) return;
  const scope = context.capture();
  const trigger = document.activeElement;
  const dialog = document.createElement('dialog'); dialog.className = 'assignment-dialog';
  dialog.setAttribute('aria-labelledby', 'assignment-title');
  const add = (tag, text) => { const el = document.createElement(tag); el.textContent = text; dialog.append(el); return el; };
  add('h2', 'Beoordelaar toewijzen').id = 'assignment-title';
  add('p', `${session.assessment.code} – ${session.assessment.name}`);
  add('p', `${session.type === 'scheduled' ? 'Gepland' : 'Inlevering'} · ${sessionTime(session)}`);
  add('p', `${participation.student.displayName} · ${participation.student.studentNumber}`);
  const label = add('label', 'Beschikbare bevoegde beoordelaars'); label.htmlFor = 'assignment-assessor';
  const select = add('select', ''); select.id = label.htmlFor; select.disabled = true;
  select.append(new Option('Kies een beoordelaar', ''));
  const status = add('p', 'Beoordelaars laden…'); status.setAttribute('role', 'status');
  const cancel = add('button', 'Annuleren'); cancel.type = 'button';
  const confirm = add('button', 'Bevestigen'); confirm.type = 'button'; confirm.className = 'primary'; confirm.disabled = true;
  let busy = false, closed = false, candidates;
  const close = () => { if (!closed) dialog.close(); };
  dialog.addEventListener('cancel', event => { if (busy) event.preventDefault(); });
  dialog.addEventListener('close', () => {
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
    status.textContent = response.items.length ? 'Kies een beoordelaar en bevestig de toewijzing.' : 'Geen bevoegde beoordelaars beschikbaar.';
  }).catch(error => { if (!closed && !scope.signal.aborted) status.textContent = `Beoordelaars laden mislukt. ${error.message}`; });
  confirm.onclick = async () => {
    if (busy || confirm.disabled || !candidates?.items.some(item => item.assessorId === select.value)) return;
    busy = true; confirm.disabled = true; cancel.disabled = true; select.disabled = true;
    status.textContent = 'Toewijzing registreren…';
    let result = null, message;
    try {
      result = await client.assign([{ participationId: participation.participationId, assessorId: select.value, expectedRevision: candidates.currentRevision }]);
      scope.assertCurrent(); message = resultMessage(result);
    } catch (error) {
      if (scope.signal.aborted) return;
      message = `Uitkomst niet bevestigd. ${error.message} De actuele gegevens zijn opnieuw opgehaald; controleer deze voordat u opnieuw toewijst.`;
    }
    try {
      const refreshed = await onResult(result, message); scope.assertCurrent(); close();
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
