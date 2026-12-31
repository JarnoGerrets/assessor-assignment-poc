import { backButton, detailFact, disclosure } from './components.js';
import { transferView } from './transfer-view.js';
import { statusLabel } from './assignment-status.js';
import { attemptLabel, studentLabel } from './assignment-dialog.js';
export const failureLabels = Object.freeze({
  temporaryWriteConflict: 'De wijziging kon door gelijktijdige verwerking niet worden opgeslagen. Probeer deze deelname opnieuw.',
  revisionConflict: 'De deelname is gewijzigd. Controleer de actuele gegevens en bevestig opnieuw.',
  assessorNotQualified: 'Deze beoordelaar is niet meer bevoegd voor deze toets.',
  assessorNotCertified: 'Deze beoordelaar is niet meer gecertificeerd.',
  participationNotEnrolled: 'De student is niet meer ingetekend.',
  assignmentAlreadyExists: 'Er bestaat al een actieve toewijzing.',
  resourceNotFound: 'De deelname is niet beschikbaar.',
  missingSourceData: 'Benodigde brongegevens ontbreken.',
  sessionCancelled: 'Dit toetsmoment is geannuleerd.',
  sessionCompleted: 'Dit toetsmoment is afgerond.',
  assessorNotFound: 'Deze beoordelaar is niet beschikbaar.',
  noActiveAssignment: 'De deelname heeft geen actieve toewijzing meer.',
  invalidReplacementCandidate: 'Kies een andere beoordelaar.',
  missingTerminationReason: 'Vul een reden in.',
  duplicateParticipation: 'Deze deelname stond al in de opdracht.',
});
const statuses = { processed: 'Geregistreerd', unchanged: 'Ongewijzigd', skipped: 'Overgeslagen', failed: 'Mislukt' };
const successTitles = {
  assign: 'Beoordelaar succesvol toegewezen',
  replace: 'Beoordelaar succesvol vervangen',
  correct: 'Toewijzing succesvol gecorrigeerd',
  terminate: 'Toewijzing succesvol beëindigd',
};

export function createRecoverySelection(result) {
  const completed = new Set(result.results.filter(row => row.status === 'processed' || row.status === 'unchanged')
    .map(row => row.participationId));
  const allowed = new Set(result.results.filter(row => row.status === 'failed' && row.student &&
    row.participationId && !completed.has(row.participationId)).map(row => row.participationId));
  const selected = new Set();
  return { allowed, selected, toggle(id, checked) {
    if (checked && allowed.has(id)) selected.add(id);
    else selected.delete(id);
  } };
}

function matchesCommand(row, command) {
  return Number.isInteger(row.rowIndex) && command?.items[row.rowIndex]?.participationId === row.participationId;
}

export function confirmedAssessors(row, command) {
  if (row.status !== 'processed' || !row.student || !matchesCommand(row, command)) return {};
  return command.assessors?.[row.rowIndex] ?? {};
}

function node(tag, text, className) {
  const element = document.createElement(tag);
  if (text !== undefined) element.textContent = text;
  if (className) element.className = className;
  return element;
}

function individualResult(row, command, resultTransfer) {
  const facts = node('dl', undefined, 'assignment-facts result-facts');
  if (row.student) {
    const attempt = attemptLabel(command?.attempts?.get(row.participationId));
    facts.append(detailFact('Student', [row.student.displayName, attempt].filter(Boolean).join(' · ')));
  }
  const { previous, next } = confirmedAssessors(row, command);
  if (previous) facts.append(detailFact(command.kind === 'terminate' ? 'Beoordelaar' : 'Vorige beoordelaar', previous));
  if (next) facts.append(detailFact(command.kind === 'assign' ? 'Beoordelaar' : 'Nieuwe beoordelaar', next));
  facts.append(detailFact('Externe overdracht', resultTransfer(row)));
  return facts;
}

function rowReason(row) {
  if (row.errorCode === 'missingSourceData') return failureLabels.missingSourceData + ' Laad de pagina opnieuw.';
  if (!row.student) return 'De deelname is niet beschikbaar.';
  if (row.status === 'unchanged') return 'De bestaande toewijzing is behouden.';
  if (row.status === 'processed') return '';
  return failureLabels[row.errorCode] ?? 'Geen aanvullende reden beschikbaar.';
}

function resultTable(rows, command, labelledBy, resultTransfer, checkboxFor) {
  const scroll = node('div', undefined, 'session-scroll result-table');
  scroll.tabIndex = 0;
  scroll.setAttribute('role', 'region');
  scroll.setAttribute('aria-labelledby', labelledBy);
  const table = node('table');
  const head = table.createTHead().insertRow();
  const proposed = command?.bulk && rows.some(row => row.student && matchesCommand(row, command) && row.status !== 'processed');
  const assessors = rows.map(row => proposed && row.student && matchesCommand(row, command) ?
    command.assessors[row.rowIndex] : confirmedAssessors(row, command));
  const previous = assessors.some(row => row.previous);
  const next = assessors.some(row => row.next);
  const registration = rows.some(row => row.status !== 'failed');
  const reasons = rows.some(row => row.status !== 'processed');
  for (const label of [
    ...(checkboxFor ? ['Selecteren'] : []), 'Student',
    ...(previous ? [command.kind === 'terminate' ? 'Beoordelaar' : 'Vorige beoordelaar'] : []),
    ...(next ? [proposed ? 'Bevestigde keuze' : command.kind === 'assign' ? 'Beoordelaar' : 'Nieuwe beoordelaar'] : []),
    ...(registration ? ['Registratie'] : []), ...(reasons ? ['Reden'] : []),
    ...(registration ? ['Externe overdracht'] : []),
  ]) {
    const th = node('th', label);
    th.scope = 'col';
    head.append(th);
  }
  const body = table.createTBody();
  for (const [index, row] of rows.entries()) {
    const tr = body.insertRow();
    tr.dataset.participationId = row.participationId;
    if (row.status === 'failed') tr.dataset.failed = '';
    if (checkboxFor) {
      const cell = tr.insertCell();
      const checkbox = checkboxFor(row);
      if (checkbox) cell.append(checkbox);
    }
    const student = tr.insertCell();
    student.append(node('span', row.student?.displayName ?? 'Afgeschermd'));
    if (row.student) {
      const attempt = attemptLabel(command?.attempts?.get(row.participationId));
      const meta = [row.student.studentNumber, attempt].filter(Boolean).join(' · ');
      if (meta) student.append(node('small', meta));
    }
    if (previous) tr.insertCell().append(assessors[index].previous ?? '—');
    if (next) tr.insertCell().append(assessors[index].next ?? '—');
    if (registration) tr.insertCell().append(statusLabel(statuses[row.status] ?? 'Onbekend', row.status === 'processed' ? 'positive' : 'neutral'));
    if (reasons) tr.insertCell().append(rowReason(row) || '—');
    if (registration) tr.insertCell().append(resultTransfer(row));
  }
  scroll.append(table);
  return scroll;
}

/** Render the acknowledged result, with names from the matching confirmed rows. */
export function renderResults({ result, command, context, session, client, onReturn, onRecover, returnLabel = 'Terug naar deelnemers',
  onHandoff = onReturn, recoverMultiple = false }) {
  const scope = context.capture();
  const { totalSubmitted, processedCount, failedCount, unchangedCount, skippedCount } = result.summary;
  const singleSuccess = totalSubmitted === 1 && processedCount === 1;
  const [first] = result.results;
  const allFailed = failedCount === totalSubmitted;
  const tone = allFailed ? 'failure' : failedCount ? 'warning' : processedCount ? 'success' : 'neutral';
  const title = singleSuccess ? (matchesCommand(first, command) && successTitles[command.kind] || 'Toewijzing verwerkt')
    : allFailed ? 'Verwerking mislukt'
    : failedCount ? 'Een deel kon niet worden verwerkt'
    : processedCount ? processedCount + ' van de ' + totalSubmitted + ' toewijzingen verwerkt'
    : 'Geen nieuwe toewijzingen geregistreerd';
  const root = node('section', undefined, 'processing-results result-' + tone);
  root.setAttribute('aria-labelledby', 'result-title');
  const panel = node('div', undefined, 'panel result-panel');
  const back = backButton(returnLabel);
  root.append(back, panel);
  const header = node('div', undefined, 'result-heading');
  header.setAttribute('role', 'status');
  const iconTone = { success: 'positive', warning: 'warning', failure: 'negative', neutral: 'neutral' }[tone];
  const icon = node('span', { success: '✓', warning: '!', failure: '!', neutral: '–' }[tone], `result-icon tone-${iconTone}`);
  icon.setAttribute('aria-hidden', 'true');
  const heading = node('h2', title);
  heading.id = 'result-title';
  const headingText = node('div');
  headingText.append(node('span', 'Lokale registratie', 'hint'), heading);
  const counts = [
    failedCount && processedCount && processedCount + ' van de ' + totalSubmitted + ' verwerkt',
    failedCount && failedCount + ' mislukt', unchangedCount && unchangedCount + ' ongewijzigd',
    skippedCount && skippedCount + ' overgeslagen',
  ].filter(Boolean);
  if (counts.length) headingText.append(node('p', counts.join(' · ')));
  header.append(icon, headingText);
  panel.append(header);

  const error = node('p', undefined, 'error');
  error.setAttribute('role', 'alert');
  panel.append(error);

  const transfers = transferView({ screen: root, scope, session, client, group: !singleSuccess, focusFallback: back,
    attempts: command?.attempts, rows: result.results.filter(row => row.status === 'processed' && row.student) });
  const selection = createRecoverySelection(result);
  let recover, handoff, recoverActions, recoveryHint, busy = false;
  function update() {
    const count = selection.selected.size;
    if (recover) {
      const available = !!count && (count === 1 || recoverMultiple);
      recover.hidden = !available;
      recover.disabled = busy || !available;
      recover.textContent = count > 1 ? 'Geselecteerde deelnames opnieuw beoordelen' : 'Geselecteerde deelname opnieuw beoordelen';
    }
    if (handoff) {
      handoff.hidden = !count;
      handoff.disabled = busy || !count;
    }
    if (recoverActions) recoverActions.hidden = !count;
    if (recoveryHint) recoveryHint.hidden = !!count;
    back.disabled = busy;
  }
  async function run(action) {
    if (busy) return;
    scope.assertCurrent();
    busy = true;
    update();
    error.textContent = '';
    try { await action(); scope.assertCurrent(); }
    catch (e) { if (!scope.signal.aborted) error.textContent = 'Actuele gegevens ophalen: ' + e.message; }
    finally { if (!scope.signal.aborted) { busy = false; update(); } }
  }
  back.onclick = () => run(() => onReturn([]));
  if (singleSuccess) {
    panel.append(individualResult(first, command, transfers.cell), transfers.panel);
  } else {
    const failures = result.results.filter(row => row.status === 'failed');
    if (failures.length) {
      const failedHeading = node('h3', 'Lokaal mislukte deelnames');
      failedHeading.id = 'result-failures';
      panel.append(failedHeading);
      let checkboxFor;
      if (selection.allowed.size && (onRecover || onHandoff)) {
        checkboxFor = row => {
          if (!selection.allowed.has(row.participationId) || !row.student) return null;
          const checkbox = node('input');
          checkbox.type = 'checkbox';
          const label = studentLabel(row.student, command?.attempts?.get(row.participationId));
          checkbox.setAttribute('aria-label', 'Selecteer mislukte deelname ' + label);
          checkbox.onchange = () => { scope.assertCurrent(); selection.toggle(row.participationId, checkbox.checked); update(); };
          return checkbox;
        };
      }
      panel.append(resultTable(failures, command, failedHeading.id, transfers.cell, checkboxFor));
      if (checkboxFor) {
        recoveryHint = node('p', 'Selecteer een mislukte deelname om de herstelacties te zien.', 'hint result-recovery-hint');
        recoverActions = node('div', undefined, 'result-actions');
        if (onRecover) {
          recover = node('button', 'Geselecteerde deelname opnieuw beoordelen');
          recover.type = 'button';
          recover.onclick = () => run(() => onRecover([...selection.selected], recover));
          recoverActions.append(recover);
        }
        if (onHandoff) {
          handoff = node('button', 'Selectie meenemen naar deelnemers');
          handoff.type = 'button';
          handoff.onclick = () => run(() => onHandoff([...selection.selected]));
          recoverActions.append(handoff);
        }
        panel.append(recoveryHint, recoverActions);
      }
    }
    const remaining = result.results.filter(row => row.status !== 'failed');
    if (remaining.length) {
      const { details, summary, content } = disclosure(failures.length ? 'Overige resultaten' : 'Resultaten per deelnemer',
        'results', { className: 'result-disclosure' });
      summary.id = 'result-remaining';
      content.append(resultTable(remaining, command, summary.id, transfers.cell));
      details.open = !processedCount && !failedCount;
      panel.append(transfers.panel, details);
    }
  }
  update();
  return root;
}
