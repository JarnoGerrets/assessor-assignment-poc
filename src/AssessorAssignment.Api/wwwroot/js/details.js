import { transferView } from './transfer-view.js';
import { attemptLabel } from './assignment-dialog.js';
import { preserveView } from './live.js';
import { changeAvailability, openParticipationChange } from './change.js';
import { backButton, detailFact, disclosure, errorState } from './components.js';
import { sessionTime } from './moments.js';
import { enrollmentStatus, statusLabel, validityStatus } from './assignment-status.js';

const dateTime = new Intl.DateTimeFormat('nl-NL', { dateStyle: 'medium', timeStyle: 'medium', timeZone: 'Europe/Amsterdam' });
const actions = { change: 'Beoordelaar wijzigen', terminate: 'Beëindigen' };
const auditActions = { created: 'Toegewezen', replaced: 'Vervangen', corrected: 'Gecorrigeerd', terminated: 'Beëindigd' };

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
  const assignments = disclosure('Toewijzingshistorie', 'history', { className: 'details-history' });
  assignments.content.append(history.assignments.length ? timeline('Toewijzingshistorie', ['Beoordelaar', 'Begonnen', 'Geëindigd', 'Reden'], history.assignments.map(assignment => [
    assignment.assessor.displayName, timestamp(assignment.startedAt),
    assignment.endedAt ? timestamp(assignment.endedAt) : statusLabel('Actief'),
    assignment.endReason ?? '—',
  ])) : node('p', 'Voor deze deelname zijn nog geen beoordelaars toegewezen.', 'hint'));

  const audit = disclosure('Wijzigingsoverzicht', 'audit', { className: 'details-audit' });
  audit.content.append(history.audit.length ? timeline('Wijzigingsoverzicht', ['Actie', 'Uitgevoerd door', 'Tijdstip', 'Reden'], history.audit.map(entry => [
    auditActions[entry.action] ?? 'Onbekende actie', entry.actor.displayName, timestamp(entry.occurredAt), entry.reason ?? '—',
  ])) : node('p', 'Er zijn nog geen wijzigingen vastgelegd.', 'hint'));

  return [assignments.details, audit.details];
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

export async function loadDetails(options) {
  const { client, context, sessionId, participationId, rosterDetails } = options;
  const scope = context.capture();
  // Phase 3 exposes the current relationship through S03. Keep the example history flow independent.
  const roster = rosterDetails ? await client.getParticipations(sessionId) : null;
  const detail = roster ? { session: roster.session, participation: roster.items.find(row => row.participationId === participationId) }
    : await client.getParticipation(participationId).catch(() => null);
  scope.assertCurrent();

  return renderDetails(options, detail);
}

function renderDetails(options, detail, expanded = []) {
  const { client, context, sessionId, participationId, onBack, onRetry, onResult } = options;
  const scope = context.capture();
  const screen = node('section', undefined, 'participation-details');
  screen.setAttribute('aria-labelledby', 'participation-title');
  const back = backButton('Terug naar deelnemers');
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

  const { student, activeAssignment: active } = participation;
  const attempts = new Map([[participationId, participation.isResit]]);
  const transfers = transferView({ screen, rows: [participation], attempts, session, client, scope, onRoster(next) {
    if (!screen.isConnected) return;
    const updated = next.items.find(row => row.participationId === participationId);
    // Keep the focused control, disclosures and dialog when only feedback changes.
    const facts = ({ assessment, type, startsAt, deadline, status }, row) =>
      JSON.stringify([assessment, type, startsAt, deadline, status, row], (key, value) =>
        key === 'transfer' ? undefined : key === 'availableActions' ? value.filter(action => action !== 'retryTransfer') :
          typeof value === 'bigint' ? value.toString() : value);
    if (facts(session, participation) === facts(next.session, updated)) return;
    const open = [...screen.querySelectorAll('details')].map(section => section.open);
    const replacement = renderDetails(options, { session: next.session, participation: updated }, open);
    screen.dispose();
    preserveView(screen, () => screen.replaceWith(replacement));
    options.onReplace(replacement);
  } });
  const identity = node('div', undefined, 'details-identity');
  const person = node('div');
  const assessment = node('div');
  const title = node('h2', student?.displayName ?? 'Studentgegevens ontbreken');
  title.id = 'participation-title';
  const subtitle = student ? [student.studentNumber, attemptLabel(participation.isResit)] : [];
  const studentMeta = node('p', subtitle.filter(Boolean).join(' · '), 'hint details-student-meta');
  studentMeta.append(enrollmentStatus(participation.enrollmentStatus));
  person.append(title, studentMeta);
  assessment.append(node('p', `${session.assessment?.code ?? 'Toetscode onbekend'} – ${session.assessment?.name ?? 'Naam onbekend'}`, 'details-assessment'),
    node('p', sessionTime(session), 'hint'));
  identity.append(person, assessment);
  screen.append(identity);

  const current = node('section', undefined, 'panel details-current');
  const facts = node('dl', undefined, 'assignment-facts details-facts');
  const assessor = active ? active.assessor?.displayName ?? 'Beoordelaar onbekend' : 'Geen beoordelaar toegewezen';
  facts.append(detailFact('Huidige beoordelaar', node('strong', assessor, 'details-assessor')),
    detailFact('Toegewezen sinds', active ? timestamp(active.startedAt) : 'Niet van toepassing'),
    detailFact('Geldigheid', validityStatus(participation.assignmentValidity)),
    detailFact('Externe overdracht', transfers.cell(participation)));
  current.append(facts);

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
  const footer = node('div', undefined, 'details-footer');
  if (controls.childElementCount) footer.append(controls);
  footer.append(transfers.panel);
  current.append(footer);
  screen.append(current);

  const pending = node('p', 'Toewijzingshistorie en wijzigingsoverzicht laden…', 'hint');
  pending.setAttribute('role', 'status');
  screen.append(pending);
  client.getParticipationHistory(participationId, { signal: transfers.signal })
    .then(history => {
      scope.assertCurrent();
      const sections = historyContent(history, participation, onRetry);
      sections.forEach((section, index) => { if (expanded[index]) section.open = true; });
      pending.replaceWith(...sections);
    })
    .catch(() => {
      if (!scope.signal.aborted) pending.replaceWith(...historyContent(null, participation, onRetry));
    });
  return screen;
}
