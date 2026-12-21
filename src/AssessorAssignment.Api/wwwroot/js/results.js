export const transferLabels = Object.freeze({
  pendingPublication: 'Wacht op publicatie', awaitingFeedback: 'Wacht op terugmelding',
  confirmed: 'Externe verwerking bevestigd', failed: 'Externe verwerking mislukt',
  unconfirmed: 'Externe verwerking onbevestigd', notApplicable: 'Geen overdracht van toepassing',
});
const statuses = { processed: 'Lokaal verwerkt', unchanged: 'Ongewijzigd', skipped: 'Overgeslagen', failed: 'Mislukt' };
export const summaryFields = Object.freeze({ totalSubmitted: 'Ingediend', processedCount: 'Verwerkt',
  unchangedCount: 'Ongewijzigd', skippedCount: 'Overgeslagen', failedCount: 'Mislukt' });
export function createRecoverySelection(result) {
  const allowed = new Set(result.results.filter(row => row.status === 'failed' && row.student && row.participationId).map(row => row.participationId));
  const selected = new Set();
  return { selected, toggle(id, checked) { if (checked && allowed.has(id)) selected.add(id); else selected.delete(id); } };
}
const node = (tag, text, cls) => {
  const el = document.createElement(tag); if (text !== undefined) el.textContent = text;
  if (cls) el.className = cls; return el;
};
/** Read-only operation snapshot; never reconstruct redacted identities from participant data. */
export function renderResults({ result, context, onReturn, onRecover, returnLabel = 'Terug naar deelnemers', onHandoff = onReturn }) {
  const scope = context.capture();
  const root = node('section', undefined, 'processing-results panel');
  root.append(node('h2', 'Verwerkingsresultaat'));
  const announcement = node('p', Object.entries(summaryFields).map(([key, label]) => `${label}: ${result.summary[key]}`).join(' | '));
  announcement.setAttribute('role', 'status'); announcement.setAttribute('aria-live', 'polite'); root.append(announcement);
  root.append(node('p', 'Lokale registratie en externe overdracht worden afzonderlijk getoond. Een registratie betekent niet dat de toets is vrijgegeven.'));
  const selection = createRecoverySelection(result);
  const error = node('p'); error.setAttribute('role', 'alert');
  const controls = node('div', undefined, 'participant-toolbar');
  const back = node('button', returnLabel); back.type = 'button';
  const recover = node('button', 'Geselecteerde deelname opnieuw beoordelen'); recover.type = 'button'; recover.disabled = true;
  const handoff = node('button', 'Selectie meenemen naar deelnemers'); handoff.type = 'button'; handoff.disabled = true;
  let busy = false;
  async function run(action) {
    if (busy) return; scope.assertCurrent(); busy = true; back.disabled = recover.disabled = handoff.disabled = true;
    try { await action(); scope.assertCurrent(); }
    catch (e) { if (!scope.signal.aborted) error.textContent = `Actuele gegevens ophalen: ${e.message}`; }
    finally { if (!scope.signal.aborted) { busy = false; back.disabled = false; update(); } }
  }
  function update() { recover.disabled = selection.selected.size !== 1; handoff.disabled = !selection.selected.size; }
  back.onclick = () => run(() => onReturn([]));
  recover.onclick = () => run(() => onRecover([...selection.selected], recover));
  handoff.onclick = () => run(() => onHandoff([...selection.selected]));
  controls.append(back, recover);
  if (onHandoff) controls.append(handoff);
  root.append(controls, error);
  root.append(node('p', 'Selecteer uitsluitend mislukte regels. Voor herstel worden actuele gegevens en bevoegdheden opgehaald en is opnieuw bevestigen verplicht.'));
  const failures = node('a', `Mislukte regels bekijken (${result.summary.failedCount})`); failures.href = '#';
  failures.onclick = event => { event.preventDefault(); const first = root.querySelector('[data-failed]'); first?.focus(); first?.scrollIntoView({ block: 'center' }); }; root.append(failures);
  const scroll = node('div', undefined, 'session-scroll'); scroll.tabIndex = 0; scroll.setAttribute('aria-label', 'Verwerkingsresultaten'); scroll.setAttribute('role', 'region');
  const table = node('table'); table.append(node('caption', 'Resultaat per ingediende deelname'));
  const head = node('thead'), headers = node('tr');
  for (const label of ['Herstel', 'Studentnummer', 'Naam', 'Beoordelaar', 'Lokale uitkomst', 'Reden', 'Externe overdracht']) {
    const th = node('th', label); th.scope = 'col'; headers.append(th);
  }
  head.append(headers); const body = node('tbody');
  for (const row of result.results) {
    const tr = node('tr'); tr.dataset.participationId = row.participationId;
    if (row.status === 'failed') { tr.dataset.failed = ''; tr.tabIndex = -1; }
    const cell = content => { const td = node('td'); td.append(content); tr.append(td); };
    const checkbox = node('input'); checkbox.type = 'checkbox'; checkbox.disabled = row.status !== 'failed' || !row.student;
    checkbox.setAttribute('aria-label', `Selecteer mislukte deelname ${row.student?.displayName || 'niet beschikbaar'}`);
    checkbox.onchange = () => { scope.assertCurrent(); selection.toggle(row.participationId, checkbox.checked); update(); }; cell(checkbox);
    cell(row.student?.studentNumber || 'Niet beschikbaar'); cell(row.student?.displayName || 'Afgeschermd');
    cell(row.student ? row.assessor?.displayName || 'Niet meegeleverd' : 'Niet beschikbaar');
    cell(statuses[row.status] || 'Onbekend');
    cell(row.student ? row.message || row.errorCode || 'Geen aanvullende reden' : 'De deelname is niet beschikbaar.');
    cell(row.student && row.transfer ? `${transferLabels[row.transfer.status] || 'Overdrachtstatus onbekend'}${row.transfer.errorMessage ? ': ' + row.transfer.errorMessage : ''}` : 'Niet beschikbaar');
    body.append(tr);
  }
  table.append(head, body); scroll.append(table); root.append(scroll); return root;
}
