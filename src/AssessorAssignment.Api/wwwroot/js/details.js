import { changeAvailability, openParticipationChange } from './change.js';
import { errorState } from './components.js';
import { sessionTime } from './moments.js';
import { transferLabels } from './results.js';

const dateTime = new Intl.DateTimeFormat('nl-NL', { dateStyle: 'medium', timeStyle: 'medium', timeZone: 'Europe/Amsterdam' });
const actions = { replace: 'Vervangen', correct: 'Corrigeren', terminate: 'Beëindigen' };
const auditActions = { created: 'Toegewezen', replaced: 'Vervangen', corrected: 'Gecorrigeerd', terminated: 'Beëindigd' };
const validityLabels = { valid: 'Geldig', invalid: 'Ongeldig', unavailable: 'Geldigheid onbekend' };
const transferStyles = { confirmed: 'fullyAssigned', failed: 'notAssigned', unconfirmed: 'unavailable',
  pendingPublication: 'partiallyAssigned', awaitingFeedback: 'partiallyAssigned' };

function node(tag, text, className) {
  const element = document.createElement(tag);
  if (text !== undefined) element.textContent = text;
  if (className) element.className = className;
  return element;
}

function timestamp(value) {
  const date = new Date(value);
  if (!value || Number.isNaN(date.valueOf())) return 'Tijdstip onbekend';
  const time = node('time', dateTime.format(date));
  time.dateTime = value;
  return time;
}

function timeline(title, headings, rows) {
  const scroll = node('div', undefined, 'session-scroll');
  scroll.tabIndex = 0;
  scroll.setAttribute('role', 'region');
  scroll.setAttribute('aria-label', title);
  const table = node('table');
  table.append(node('caption', title, 'sr'));
  const header = table.createTHead().insertRow();
  for (const label of headings) {
    const th = node('th', label);
    th.scope = 'col';
    header.append(th);
  }
  const body = table.createTBody();
  for (const values of rows) {
    const row = body.insertRow();
    for (const value of values) row.insertCell().append(value);
  }
  scroll.append(table);
  return scroll;
}

function renderHistory(history) {
  const assignments = node('details', undefined, 'panel details-history');
  assignments.append(node('summary', 'Toewijzingshistorie'));
  assignments.append(history.assignments.length ? timeline('Toewijzingshistorie', ['Beoordelaar', 'Begonnen', 'Geëindigd', 'Reden'], history.assignments.map(assignment => [
    assignment.assessor.displayName, timestamp(assignment.startedAt),
    assignment.endedAt ? timestamp(assignment.endedAt) : node('span', 'Actief', 'session-status fullyAssigned'),
    assignment.endReason ?? '—',
  ])) : node('p', 'Voor deze deelname zijn nog geen beoordelaars toegewezen.', 'hint'));

  const audit = node('details', undefined, 'panel details-audit');
  audit.append(node('summary', 'Wijzigingsoverzicht'));
  audit.append(history.audit.length ? timeline('Wijzigingsoverzicht', ['Actie', 'Uitgevoerd door', 'Tijdstip', 'Reden'], history.audit.map(entry => [
    auditActions[entry.action] ?? 'Onbekende actie', entry.actor.displayName, timestamp(entry.occurredAt), entry.reason ?? '—',
  ])) : node('p', 'Er zijn nog geen wijzigingen vastgelegd.', 'hint'));

  return [assignments, audit];
}

function historyContent(history, participation, onRetry) {
  const { participationId, revision } = participation;
  if (history?.participationId === participationId && history.revision !== revision) {
    return [errorState(new Error('De toewijzing is intussen gewijzigd. Laad de gegevens opnieuw.'), onRetry)];
  }
  if (history?.participationId === participationId && Array.isArray(history.assignments) && Array.isArray(history.audit) &&
      history.assignments.every(row => row?.participationId === participationId)) {
    const assignmentIds = new Set(history.assignments.map(row => row.assignmentId));
    if (history.audit.every(entry => assignmentIds.has(entry?.assignmentId))) return renderHistory(history);
  }
  return [errorState(new Error('De toewijzingshistorie en het wijzigingsoverzicht zijn niet beschikbaar.'), onRetry)];
}

export async function loadDetails({ client, context, sessionId, participationId, onBack, onRetry, onResult }) {
  const scope = context.capture();
  const detail = await client.getParticipation(participationId).catch(() => null);
  scope.assertCurrent();

  const screen = node('section', undefined, 'participation-details');
  screen.setAttribute('aria-labelledby', 'participation-title');
  const back = node('button', 'Terug naar deelnemers', 'details-back');
  back.type = 'button';
  const backError = node('p', undefined, 'error');
  backError.setAttribute('role', 'alert');
  backError.hidden = true;
  back.onclick = async () => {
    back.disabled = true;
    backError.hidden = true;
    try { await onBack(); }
    catch {
      if (scope.signal.aborted) return;
      backError.textContent = 'De deelnemerslijst kon niet worden geladen. Probeer het opnieuw.';
      backError.hidden = false;
      back.disabled = false;
      back.focus();
    }
  };
  screen.append(back, backError);

  const { session, participation } = detail ?? {};
  if (session?.sessionId !== sessionId || session.domain?.domainId !== scope.user?.domain?.domainId ||
      participation?.sessionId !== sessionId || participation.participationId !== participationId) {
    const heading = node('h2', 'Deelname');
    heading.id = 'participation-title';
    screen.append(heading, errorState(new Error('De deelnamegegevens zijn niet beschikbaar.'), onRetry));
    return screen;
  }

  const { student, activeAssignment: active, transfer } = participation;
  const identity = node('div', undefined, 'details-identity');
  const person = node('div');
  const assessment = node('div');
  const title = node('h2', student?.displayName ?? 'Studentgegevens ontbreken');
  title.id = 'participation-title';
  const enrollment = { enrolled: 'Ingetekend', withdrawn: 'Uitgetekend' };
  const subtitle = [student?.studentNumber, participation.isResit ? 'Herkansing' : 'Eerste poging',
    enrollment[participation.enrollmentStatus] ?? 'Inschrijving onbekend'];
  person.append(title, node('p', subtitle.filter(Boolean).join(' · '), 'hint'));
  assessment.append(node('p', `${session.assessment?.code ?? 'Toetscode onbekend'} – ${session.assessment?.name ?? 'Naam onbekend'}`, 'details-assessment'),
    node('p', sessionTime(session), 'hint'));
  identity.append(person, assessment);
  screen.append(identity);

  const current = node('section', undefined, 'panel details-current');
  const assignment = node('div');
  assignment.append(node('h3', 'Huidige beoordelaar'),
    node('p', active ? active.assessor?.displayName ?? 'Beoordelaar onbekend' : 'Geen beoordelaar toegewezen', 'details-assessor'));
  if (active) {
    const since = node('p', 'Sinds ', 'hint');
    since.append(timestamp(active.startedAt));
    assignment.append(since);
  }
  if (active || participation.assignmentValidity === 'unavailable') {
    const validity = validityLabels[participation.assignmentValidity] ?? validityLabels.unavailable;
    assignment.append(node('p', validity, 'hint'));
  }
  const transmission = node('div');
  transmission.append(node('h3', 'Overdracht'), node('span', transferLabels[transfer?.status] ?? 'Overdrachtstatus onbekend',
    `session-status ${transferStyles[transfer?.status] ?? ''}`));
  current.append(assignment, transmission);

  const controls = node('div', undefined, 'participant-actions details-actions');
  for (const [kind, label] of Object.entries(actions)) {
    if (changeAvailability([participation], kind)) continue;
    const button = node('button', label);
    button.type = 'button';
    button.onclick = () => {
      scope.assertCurrent();
      openParticipationChange({ client, context, session, participation, kind, onResult, trigger: button });
    };
    controls.append(button);
  }
  if (controls.childElementCount) current.append(controls);
  screen.append(current);

  const pending = node('p', 'Toewijzingshistorie en wijzigingsoverzicht laden…', 'hint');
  pending.setAttribute('role', 'status');
  screen.append(pending);
  client.getParticipationHistory(participationId)
    .then(history => {
      scope.assertCurrent();
      pending.replaceWith(...historyContent(history, participation, onRetry));
    })
    .catch(() => {
      if (!scope.signal.aborted) pending.replaceWith(...historyContent(null, participation, onRetry));
    });
  return screen;
}
