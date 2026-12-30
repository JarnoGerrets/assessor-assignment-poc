import { transferKind } from './assignment-status.js';

export const explanations = {
  publicationFailed: 'De verzending is mislukt. Het systeem probeert het automatisch opnieuw.',
  failed: 'De registratie is lokaal opgeslagen. De toetsapplicatie heeft de verwerking afgewezen.',
  unconfirmed: 'De toetsapplicatie heeft nog geen bevestiging gestuurd. De registratie kan al verwerkt zijn.',
  superseded: 'De deelname is later gewijzigd. Deze overdracht is niet meer actueel.',
  unavailable: 'De actuele overdracht kon niet worden gecontroleerd.',
};

// Keep the command snapshot immutable, including on termination (no active assignment).
export function trackTransfer(row) {
  const { participationId, transfer } = row;
  const revision = row.currentRevision ?? row.revision;
  const item = { participationId, revision, eventId: transfer?.eventId, student: row.student,
    redacted: !row.student, selected: false, outcome: '', kind: 'unavailable' };
  observe(item, transfer);
  return item;
}

export function observe(item, transfer, revision = transfer?.revision) {
  const matches = !!transfer && transfer.participationId === item.participationId && transfer.revision === revision;
  if (item.current?.lastUpdatedAt !== transfer?.lastUpdatedAt || item.current?.status !== transfer?.status)
    item.selected = false;
  const newer = matches && revision > item.revision;
  const same = matches && revision != null && revision === item.revision && transfer.eventId === item.eventId &&
    (item.eventId || (revision === 0 && transfer.status === 'notApplicable'));
  item.current = same ? transfer : null;
  item.kind = newer ? 'superseded' : transferKind(item.current);
  item.allowed = !!same && transfer.retryAllowed === true && !!item.eventId;
  if (!item.allowed) item.selected = false;
}

export function observeRoster(items, roster) {
  const byId = new Map(roster.items.map(row => [row.participationId, row]));
  for (const item of items) {
    const row = byId.get(item.participationId);
    // Retry labels describe a current choice. Never reveal a previously redacted result.
    if (!item.redacted) item.student = row?.student;
    observe(item, row?.transfer, row?.revision);
  }
}

const denied = error => [401, 403, 404].includes(error.status);
const inaccessible = 'Deze deelname is niet meer beschikbaar.';
const changed = 'Niet opnieuw aangeboden. De status is intussen gewijzigd.';

async function retryOne(item, client, signal) {
  const before = item.current;
  let submitted = false;
  try {
    // Re-check even the last participant in a long queue just before sending.
    const current = await client.getTransfer(item.participationId, { signal });
    signal.throwIfAborted();
    observe(item, current);
    if (!item.allowed || current.lastUpdatedAt !== before.lastUpdatedAt || current.status !== before.status) return changed;
    submitted = true;
    const pending = await client.retryTransfer(current, signal);
    signal.throwIfAborted();
    observe(item, pending);
    if (item.kind !== 'pendingPublication') throw new Error();
    return 'Opnieuw aangeboden.';
  } catch (error) {
    signal.throwIfAborted();
    observe(item, null);
    if (denied(error)) return inaccessible;
    if (!submitted) return 'Niet aangeboden. De controle is mislukt.';
    const conflict = error.status === 409 && error.problem?.error?.code;
    // A lost response is not permission to repeat the POST. Reconcile once.
    try {
      const current = await client.getTransfer(item.participationId, { signal });
      signal.throwIfAborted();
      observe(item, current);
      if (conflict === 'revisionConflict' || conflict === 'transferRetryNotAllowed') return changed;
      return error.status >= 500 ? 'De dienst was tijdelijk niet beschikbaar. De status is opnieuw opgehaald.' :
        'Geen antwoord op het herstelverzoek. De status is opnieuw opgehaald.';
    } catch (readError) {
      signal.throwIfAborted();
      return denied(readError) ? inaccessible : 'Uitkomst onbekend. Controleer de status opnieuw.';
    }
  }
}

export async function retrySelected(selection, client, signal, progress) {
  const queue = [...new Set(selection.filter(item => item.allowed))].values();
  let completed = 0;
  async function worker() {
    for (const item of queue) {
      signal.throwIfAborted();
      item.outcome = await retryOne(item, client, signal);
      signal.throwIfAborted();
      item.selected = false;
      progress(item, ++completed);
    }
  }
  await Promise.all(Array.from({ length: Math.min(4, selection.length) }, worker));
}
