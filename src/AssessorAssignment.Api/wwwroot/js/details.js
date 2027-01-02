import { validateRoster } from './roster-read.js';
import { transferView } from './transfer-view.js';
import { changeAvailability, missingStudentProfile, openParticipationChange } from './change.js';
import { element as node, backButton, detailFact, disclosure, errorState } from './components.js';
import { attemptLabel } from './assignment-dialog.js';
import { sessionTime } from './moments.js';
import { enrollmentStatus, statusLabel, validityStatus } from './assignment-status.js';

const dateTime = new Intl.DateTimeFormat('nl-NL', { dateStyle: 'medium', timeStyle: 'medium', timeZone: 'Europe/Amsterdam' });
const actions = { change: 'Beoordelaar wijzigen', terminate: 'Beëindigen' };
const auditActions = { created: 'Toegewezen', replaced: 'Vervangen', corrected: 'Gecorrigeerd', terminated: 'Beëindigd' };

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

  for (const [key, section] of [['history', assignments], ['audit', audit]]) {
    section.summary.dataset.action = key;
    const table = section.content.querySelector('.session-scroll');
    if (table) table.dataset.action = key + 'Table';
  }
  return [assignments.details, audit.details];
}

function validateHistory(history, participation) {
  const { participationId, revision } = participation;
  if (history?.participationId === participationId && history.revision !== revision) {
    throw new Error('De toewijzing is intussen gewijzigd. Laad de gegevens opnieuw.');
  }
  if (history?.participationId === participationId && Array.isArray(history.assignments) && Array.isArray(history.audit) &&
      history.assignments.every(row => row?.participationId === participationId && row.assignmentId && row.assessor)) {
    const assignmentIds = new Set(history.assignments.map(row => row.assignmentId));
    if (history.audit.every(entry => entry?.actor && assignmentIds.has(entry.assignmentId))) return;
  }
  throw new Error('De toewijzingshistorie en het wijzigingsoverzicht zijn niet beschikbaar.');
}

// Keep only values across renders. Focus outside the details (e.g. in a dialog) stays put.
function captureView(screen) {
  const active = document.activeElement;
  return {
    action: screen.contains(active) ? active.dataset.action ?? 'back' : null,
    x: window.scrollX, y: window.scrollY, height: screen.offsetHeight,
    sections: [...screen.querySelectorAll('details')].map(section => ({
      open: section.open, left: section.querySelector('.session-scroll')?.scrollLeft ?? 0,
    })),
  };
}

function restoreView(screen, view) {
  screen.querySelectorAll('details').forEach((section, index) => {
    const state = view.sections[index];
    if (!state) return;
    section.open = state.open;
    const scroll = section.querySelector('.session-scroll');
    if (scroll) scroll.scrollLeft = state.left;
  });
  if (view.action) {
    const target = screen.querySelector(`[data-action="${view.action}"]`);
    const available = target && !target.disabled && !target.closest('[hidden]');
    (available ? target : screen.querySelector('.back-button')).focus({ preventScroll: true });
  }
  window.scrollTo(view.x, view.y);
}

function serialize(data) {
  return JSON.stringify(data, (_, value) => typeof value === 'bigint' ? value.toString() : value);
}

function detailFacts({ assessment, type, startsAt, deadline, status }, row) {
  if (!row) return null;
  // Display names and numbers can change without invalidating the current transfer.
  const { transfer, availableActions, student, activeAssignment, ...facts } = row;
  const active = activeAssignment && { ...activeAssignment, assessor: activeAssignment.assessor?.assessorId };
  return serialize([assessment, type, startsAt, deadline, status, facts, !!student, student?.studentId,
    active, availableActions?.filter(action => action !== 'retryTransfer')]);
}

export async function loadDetails(options) {
  const { client, context, sessionId, participationId, rosterDetails } = options;
  const scope = context.capture();
  // Phase 3 exposes the current relationship through S03. Keep the example history flow independent.
  const roster = rosterDetails ? await client.getParticipations(sessionId) : null;
  if (rosterDetails) validateRoster(roster, sessionId, scope.user.domain.domainId);
  const detail = roster ? { session: roster.session, participation: roster.items.find(row => row.participationId === participationId) }
    : await client.getParticipation(participationId).catch(error => {
      if (options.recovering) throw error;
      return null;
    });
  scope.assertCurrent();

  return renderDetails(options, detail);
}

function renderDetails(options, detail, previous, history) {
  const { client, context, sessionId, participationId, onBack, onRetry, onResult } = options;
  const scope = context.capture();
  const screen = node('section', undefined, 'participation-details');
  screen.setAttribute('aria-labelledby', 'participation-title');
  const back = backButton('Terug naar deelnemers');
  back.dataset.action = 'back';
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

  const { session } = detail ?? {};
  let participation = detail?.participation;
  if (session?.sessionId !== sessionId || session.domain?.domainId !== scope.user?.domain?.domainId ||
      participation?.sessionId !== sessionId || participation.participationId !== participationId) {
    if (options.recovering && !previous) throw new Error('De deelnamegegevens zijn niet beschikbaar.');
    const heading = node('h2', 'Deelname');
    heading.id = 'participation-title';
    screen.append(heading, errorState(new Error('De deelnamegegevens zijn niet beschikbaar.'), onRetry));
    return screen;
  }

  const active = participation.activeAssignment;
  let lastTransfer = serialize(participation.transfer);
  const attempts = new Map([[participationId, participation.isResit]]);
  const transfers = transferView({ screen, rows: [participation], attempts, session, client, scope, focusFallback: back, onRoster(next, { refreshHistory } = {}) {
    if (!screen.isConnected) return;
    const updated = next.items.find(row => row.participationId === participationId);
    if (detailFacts(session, participation) === detailFacts(next.session, updated)) {
      if (serialize(participation.student) !== serialize(updated.student) ||
          serialize(participation.activeAssignment?.assessor) !== serialize(updated.activeAssignment?.assessor)) {
        participation = updated;
        renderProfile();
      }
      // Former assessors aren't in the roster. A profile hint or catch-up must read their names too.
      const transfer = serialize(updated.transfer);
      if (refreshHistory ?? transfer === lastTransfer) readHistory();
      lastTransfer = transfer;
      return;
    }
    const view = captureView(screen);
    if (!history && previous) view.sections = previous.sections;
    const replacement = renderDetails(options, { session: next.session, participation: updated }, view,
      updated?.student && updated.revision === participation.revision ? history : null);
    if (options.onReplace(screen, replacement)) restoreView(replacement, view);
  } });
  const identity = node('div', undefined, 'details-identity');
  const person = node('div');
  const assessment = node('div');
  const title = node('h2');
  title.id = 'participation-title';
  title.tabIndex = -1;
  title.dataset.action = 'title';
  const studentMeta = node('p', undefined, 'hint details-student-meta');
  const subtitle = document.createTextNode('');
  studentMeta.append(subtitle);
  studentMeta.append(enrollmentStatus(participation.enrollmentStatus));
  person.append(title, studentMeta);
  assessment.append(node('p', `${session.assessment?.code ?? 'Toetscode onbekend'} – ${session.assessment?.name ?? 'Naam onbekend'}`, 'details-assessment'),
    node('p', sessionTime(session), 'hint'));
  identity.append(person, assessment);
  screen.append(identity);

  const current = node('section', undefined, 'panel details-current');
  const facts = node('dl', undefined, 'assignment-facts details-facts');
  const assessor = node('strong', undefined, 'details-assessor');
  function renderProfile() {
    const { student, activeAssignment } = participation;
    title.textContent = student?.displayName ?? 'Studentgegevens ontbreken';
    subtitle.data = student ? [student.studentNumber, attemptLabel(participation.isResit)].filter(Boolean).join(' · ') : '';
    assessor.textContent = activeAssignment ? activeAssignment.assessor?.displayName ?? 'Beoordelaar onbekend' : 'Geen beoordelaar toegewezen';
  }
  renderProfile();
  facts.append(detailFact('Huidige beoordelaar', assessor),
    detailFact('Toegewezen sinds', active ? timestamp(active.startedAt) : 'Niet van toepassing'),
    detailFact('Geldigheid', validityStatus(participation.assignmentValidity)),
    detailFact('Externe overdracht', transfers.cell(participation)));
  current.append(facts);

  const controls = node('div', undefined, 'participant-actions details-actions');
  for (const [kind, label] of Object.entries(actions)) {
    const reason = changeAvailability([participation], kind);
    if (reason) {
      if (reason === missingStudentProfile) controls.append(node('p', reason, 'hint'));
      continue;
    }
    const button = node('button', label);
    button.type = 'button';
    button.dataset.action = kind;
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

  let message, request;
  if (history) screen.append(...renderHistory(history));
  else {
    message = node('p', 'Toewijzingshistorie en wijzigingsoverzicht laden…', 'hint');
    message.setAttribute('role', 'status');
    // Reserve room while a new revision loads. The user can still scroll or move focus.
    if (previous?.sections.length) {
      screen.style.minHeight = previous.height + 'px';
      if (['history', 'historyTable', 'audit', 'auditTable'].includes(previous.action)) {
        message.tabIndex = -1;
        message.dataset.action = previous.action;
      }
    }
    screen.append(message);
  }
  async function readHistory() {
    request?.abort();
    request = new AbortController();
    const signal = AbortSignal.any([transfers.signal, request.signal]);
    const response = await client.getParticipationHistory(participationId, { signal }).catch(() => null);
    if (signal.aborted) return;
    if (history && !message && serialize(history) === serialize(response)) return;
    const view = captureView(screen);
    message?.remove();
    message = null;
    screen.style.minHeight = '';
    try {
      validateHistory(response, participation);
      const sections = renderHistory(response);
      if (!history && previous) view.sections = previous.sections;
      history = response;
      screen.querySelectorAll('details').forEach(section => section.remove());
      screen.append(...sections);
    } catch (error) {
      // A stale or failed read must never overwrite the last validated history for this revision.
      message = errorState(error, onRetry);
      message.querySelector('button').dataset.action = 'retryHistory';
      screen.append(message);
    }
    if (screen.isConnected) restoreView(screen, view);
  }
  screen.refreshHistory = readHistory;
  readHistory();
  return screen;
}
