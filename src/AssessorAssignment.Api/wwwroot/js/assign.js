import { transferKind, transferLabels } from './assignment-status.js';
import { failureLabels, invalidResult } from './assignment-messages.js';
import { assignmentDialog, assignmentPerson, eligibleCandidates, sameCandidates, sameParticipation, studentLabel } from './assignment-dialog.js';
import { startConfirmation } from './assignment-confirmation.js';
import { openParticipation } from './bulk-proposal.js';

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
  const ui = assignmentDialog({
    title: 'Beoordelaar toewijzen', titleId: 'assignment-title', session, confirmText: 'Beoordelaar toewijzen',
  });
  const { fields, status, conflict } = ui;
  const label = document.createElement('label');
  label.htmlFor = 'assignment-assessor';
  label.textContent = 'Beoordelaar';
  const select = document.createElement('select');
  select.id = label.htmlFor;
  select.disabled = true;
  fields.append(assignmentPerson(participation), label, select);
  select.append(new Option('Kies een beoordelaar', ''));
  const targetId = participation.participationId;
  let current = structuredClone(participation), candidates = [], suspended;
  const flow = startConfirmation(ui, {
    scope, session, trigger, onResult, refresh, command, messageFor: resultMessage,
    sending: 'Toewijzing registreren…',
    send({ items }) {
      select.disabled = true;
      return client.assign(items, undefined, [current]);
    },
  });
  select.onchange = () => {
    if (select.value && !select.disabled) status.textContent = '';
    flow.check();
  };
  flow.start();

  function command() {
    const candidate = candidates.find(item => item.assessorId === select.value);
    if (!candidate || !current?.student || !openParticipation(current)) return;
    const { participationId, revision, isResit } = current;
    return { kind: 'assign', items: [{ participationId, assessorId: candidate.assessorId, expectedRevision: revision }],
      attempts: new Map([[participationId, isResit]]), assessors: [{ next: candidate.displayName }] };
  }

  function clearChoice() {
    candidates = [];
    select.replaceChildren(new Option('Kies een beoordelaar', ''));
    select.disabled = true;
  }

  async function refresh(data) {
    const read = flow.beginRead();
    if (!read) return;
    if (data) {
      const row = data.items.find(row => row.participationId === targetId);
      // On temporary redaction keep only the choice ID and comparison fields.
      // A returning row must still pass a new candidate read before restoration.
      if (!row?.student && current?.student && openParticipation(current)) {
        const { participationId, revision, isResit, studentId, enrollmentStatus } = current;
        suspended = { participationId, revision, isResit, studentId, enrollmentStatus, choice: select.value };
      }
      if (row?.student && !sameParticipation(suspended ?? current, row)) {
        clearChoice();
        suspended = null;
        conflict('De toewijzing is intussen gewijzigd.');
      }
      current = structuredClone(row);
      fields.querySelector('.assignment-person').replaceWith(assignmentPerson(row ?? {}));
    }
    select.setAttribute('aria-label', `Beoordelaar voor ${studentLabel(current?.student, current?.isResit)}`);
    if (!current?.student || current.sessionId !== session.sessionId || !openParticipation(current)) {
      clearChoice();
      status.textContent = current?.activeAssignment ? 'Deze deelnemer is inmiddels toegewezen. Controleer de huidige beoordelaar.'
        : 'Deze deelname is niet meer beschikbaar voor toewijzing. Controleer de inschrijving.';
      read.complete();
      return;
    }
    if (select.disabled) status.textContent = 'Beoordelaars laden…';
    try {
      const response = await client.getCandidates(current.participationId, 'assign', { signal: read.signal });
      if (!read.current()) return;
      const available = eligibleCandidates(current, response, 'assign');
      const previous = suspended?.choice ?? select.value;
      suspended = null;
      if (!sameCandidates(candidates, available)) {
        clearChoice();
        candidates = available;
        for (const candidate of candidates) select.append(new Option(candidate.displayName, candidate.assessorId));
        select.value = candidates.some(item => item.assessorId === previous) ? previous : '';
      }
      select.disabled = !available.length;
      status.textContent = previous && !select.value ? 'Deze beoordelaar is niet meer bevoegd of beschikbaar. Kies opnieuw.'
        : available.length ? '' : 'Geen bevoegde beoordelaars beschikbaar.';
    } catch (error) {
      if (!read.current()) return;
      clearChoice();
      suspended = null;
      status.textContent = [502, 503, 504].includes(error.status)
        ? 'De beoordelaarsbron is tijdelijk niet beschikbaar.' : 'Beoordelaars laden mislukt. ' + error.message;
    }
    read.complete();
  }
}
