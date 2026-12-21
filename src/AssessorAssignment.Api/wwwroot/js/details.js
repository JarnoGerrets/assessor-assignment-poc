import { changeAvailability, openParticipationChange } from './change.js';
import { errorState } from './components.js';
import { sessionTime } from './moments.js';
import { transferLabels } from './results.js';

const dateTime = new Intl.DateTimeFormat('nl-NL', { dateStyle: 'medium', timeStyle: 'medium', timeZone: 'Europe/Amsterdam' });
const actions = { replace: 'Vervangen', correct: 'Corrigeren', terminate: 'Beëindigen' };
const auditActions = { created: 'Toegewezen', replaced: 'Vervangen', corrected: 'Gecorrigeerd', terminated: 'Beëindigd' };
const transferStyles = { confirmed: 'fullyAssigned', failed: 'notAssigned', unconfirmed: 'unavailable',
  pendingPublication: 'partiallyAssigned', awaitingFeedback: 'partiallyAssigned' };

function node(tag, text, className) {
  const element = document.createElement(tag);
  if (text !== undefined) element.textContent = text;
  if (className) element.className = className;
  return element;
}

function timestamp(value) {
  const time = node('time', dateTime.format(new Date(value)));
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
  const assignments = node('section', undefined, 'panel details-history');
  assignments.append(node('h3', 'Toewijzingen'));
  assignments.append(history.assignments.length ? timeline('Toewijzingen', ['Beoordelaar', 'Begonnen', 'Geëindigd', 'Reden'], history.assignments.map(assignment => [
    assignment.assessor.displayName, timestamp(assignment.startedAt),
    assignment.endedAt ? timestamp(assignment.endedAt) : node('span', 'Actief', 'session-status fullyAssigned'),
    assignment.endReason ?? '—',
  ])) : node('p', 'Voor deze deelname zijn nog geen beoordelaars toegewezen.', 'hint'));

  const audit = node('details', undefined, 'panel details-audit');
  audit.append(node('summary', 'Wijzigingslogboek'));
  audit.append(history.audit.length ? timeline('Wijzigingslogboek', ['Actie', 'Uitgevoerd door', 'Tijdstip', 'Reden'], history.audit.map(entry => [
    auditActions[entry.action] ?? 'Onbekende actie', entry.actor.displayName, timestamp(entry.occurredAt), entry.reason ?? '—',
  ])) : node('p', 'Er zijn nog geen wijzigingen vastgelegd.', 'hint'));

  return [assignments, audit];
}

export async function loadDetails({ client, context, sessionId, participationId, onBack, onRetry, onResult }) {
  const scope = context.capture();
  const [detailRead, historyRead] = await Promise.allSettled([
    client.getParticipation(participationId),
    client.getParticipationHistory(participationId),
  ]);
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

  const { session, participation } = detailRead.value ?? {};
  if (session?.sessionId !== sessionId || participation?.sessionId !== sessionId || participation?.participationId !== participationId) {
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
  const subtitle = [student?.studentNumber, participation.isResit ? 'Herkansing' : 'Eerste poging'];
  if (participation.enrollmentStatus === 'withdrawn') subtitle.push('Uitgetekend');
  person.append(title, node('p', subtitle.filter(Boolean).join(' · '), 'hint'));
  assessment.append(node('p', `${session.assessment.code} – ${session.assessment.name}`, 'details-assessment'),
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
    if (participation.assignmentValidity === 'invalid') assignment.append(node('p', 'Deze toewijzing is ongeldig.', 'hint'));
    if (participation.assignmentValidity === 'unavailable') assignment.append(node('p', 'De geldigheid is onbekend.', 'hint'));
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

  const history = historyRead.value;
  if (history?.participationId !== participationId || history?.revision !== participation.revision ||
      !Array.isArray(history?.assignments) || history.assignments.some(row => row.participationId !== participationId) ||
      !Array.isArray(history?.audit)) {
    const message = history?.participationId === participationId && history.revision !== participation.revision
      ? 'De toewijzing is intussen gewijzigd. Laad de gegevens opnieuw.'
      : 'De toewijzingsgeschiedenis en het wijzigingslogboek zijn niet beschikbaar.';
    screen.append(errorState(new Error(message), onRetry));
  } else {
    screen.append(...renderHistory(history));
  }
  return screen;
}
