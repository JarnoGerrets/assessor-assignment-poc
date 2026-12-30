import { preserveView } from './live.js';
import { renderResults } from './results.js';
import { openAssignment } from './assign.js';
import { openBulkAssignment } from './bulk-assignment.js';
import { attemptLabel, studentLabel } from './assignment-dialog.js';
import { assignmentScope, unknownWorkload } from './bulk-proposal.js';
import { changeAvailability, openAssignmentChange, openParticipationChange } from './change.js';
import { backButton, disclosure, emptyState, errorState, loadingState } from './components.js';
import { filterParticipations } from './client.js';
import { participantRoute, sessionTime } from './moments.js';
import { loadDetails } from './details.js';
import { assignmentProgress, enrollmentStatus, statusLabel, transferProblem, transferStatus, validityStatus } from './assignment-status.js';
import { demoDateLabel } from './demo-date.js';

const actionLabels = { assign: 'Toewijzen', replace: 'Beoordelaar wijzigen', terminate: 'Beëindigen' };
const node = (tag, text, className) => {
  const result = document.createElement(tag);
  if (text !== undefined) result.textContent = text;
  if (className) result.className = className;
  return result;
};
const isEnrolled = row => row.enrollmentStatus === 'enrolled';
// A temporarily missing profile must not silently drop a selected active relationship.
const selectable = row => !!row && (isEnrolled(row) || !!row.activeAssignment?.assignmentId);
const rowControls = '.participant-action-cell, a, button, input, label, select, textarea, summary, [contenteditable], [tabindex], [role="button"], [role="link"], [role="checkbox"]';

/** Shared selection boundary: IDs always refer to participations, including separate attempts. */
export function createParticipantSelection(items, selected = new Set()) {
  const byId = new Map(items.map(row => [row.participationId, row]));
  for (const id of selected) if (!selectable(byId.get(id))) selected.delete(id);
  return {
    selected,
    toggle(id, checked) {
      if (checked && selectable(byId.get(id))) selected.add(id);
      else selected.delete(id);
    },
    visible(rows, checked) { for (const row of rows.filter(isEnrolled)) this.toggle(row.participationId, checked); },
    clear() { selected.clear(); },
    hidden(rows) { const visible = new Set(rows.map(row => row.participationId)); return [...selected].filter(id => !visible.has(id)).length; },
    rows() { return [...selected].map(id => byId.get(id)); },
  };
}

export function actionAvailability(rows, action) {
  if (!rows.length) return 'Selecteer eerst deelnemers.';
  if (rows.some(row => !row)) return 'De selectie bevat een onbekende deelname.';
  if (action === 'details') return rows.length === 1 ? '' : 'Selecteer precies één deelname voor details.';
  if (action === 'replace') return changeAvailability(rows, 'change');
  if (action === 'terminate') return changeAvailability(rows, action);
  if (rows.some(row => row.enrollmentStatus !== 'enrolled')) return 'Toewijzen kan alleen bij ingetekende studenten.';
  if (action === 'assign' && rows.some(row => row.activeAssignment)) return 'Kies voor toewijzen alleen deelnemers zonder beoordelaar.';
  if (rows.some(row => !row.availableActions?.includes(action))) return 'Toewijzen is voor deze selectie niet beschikbaar.';
  return '';
}

function sessionSummary(session, items, remainingAction, demoReferenceDate) {
  const meta = node('section', undefined, 'panel participant-meta');
  meta.dataset.sessionId = session.sessionId;
  const identity = node('div');
  identity.append(node('h2', `${session.assessment?.code ?? 'Toetscode onbekend'} – ${session.assessment?.name ?? 'Naam onbekend'}`),
    node('p', `${sessionTime(session)} · ${session.domain?.name ?? 'Domein onbekend'}`, 'hint'));
  if (demoReferenceDate) identity.append(node('p', demoDateLabel(demoReferenceDate), 'hint'));
  const progress = node('div', undefined, 'participant-meta-progress');
  progress.append(assignmentProgress(session));
  if (remainingAction) progress.append(remainingAction);
  meta.append(identity, progress);
  if (session.sourceInformation !== 'complete' || items.some(row => !row.student || row.assignmentValidity === 'unavailable')) {
    meta.append(node('p', 'Broninformatie onvolledig. Een deel van de gegevens ontbreekt.', 'hint participant-source'));
  }
  return meta;
}

function exampleResults(scope) {
  const examples = disclosure('S08-testvoorbeelden', 'results', { className: 'result-examples' });
  const label = node('label', 'Kies een resultaat'); label.htmlFor = 'result-example';
  const choice = node('select'); choice.id = label.htmlFor;
  for (const [value, text] of [['assignment-result', 'Individueel geslaagd'], ['assignment-stale-result', 'Individueel mislukt'], ['bulk-result', 'Gemengde bulkuitkomst'], ['awaiting', 'Externe bevestiging afwachten'], ['transfer-failed', 'Externe overdracht mislukt'], ['redacted-result', 'Afgeschermde deelname']]) choice.append(new Option(text, value));
  const show = node('button', 'Bekijk resultaat'); show.type = 'button';
  const notice = node('p'); notice.setAttribute('role', 'status');
  show.onclick = async () => {
    show.disabled = true;
    try { const result = await scope.client.request(`/api/example-results?name=${choice.value}`); scope.assertCurrent(); await scope.onResult(result); }
    catch (error) { if (!scope.signal.aborted) { notice.textContent = error.message; show.disabled = false; } }
  };
  examples.content.append(label, choice, show, notice);
  return examples.details;
}

export function reconcileSelection(previous, current, selected) {
  const prior = new Map(previous.map(row => [row.participationId, row]));
  const next = new Map(current.map(row => [row.participationId, row]));
  const removed = [];
  for (const id of selected) {
    const before = prior.get(id), after = next.get(id);
    if (!selectable(after) || (before && isEnrolled(before) && !isEnrolled(after)) ||
        (before && !before.activeAssignment && after.activeAssignment)) {
      selected.delete(id);
      removed.push(id);
    }
  }
  return removed;
}

export async function loadParticipants({ client, context, signal, requestRefresh, rosterApplied, rosterDetails = false, exampleTools = false, initialFilters = {}, initialSelection, interrupted }) {
  // One owner for this route, including the return from details and results.
  // Only session facts and filter values cross roster renders.
  let currentScreen;
  let navigation = 0;
  let returning;
  const state = { filters: initialFilters };
  const sessionId = context.sessionId;
  const scope = { ...context.capture(), client, context, onResult: async (result, message, command, participationId) => {
    scope.assertCurrent();
    const returnToOrigin = participationId ? () => showDetails(participationId) : returnToParticipants;
    if (!result) {
      const notice = node('p', message, 'panel');
      notice.setAttribute('role', 'status');
      const refresh = async () => {
        let destination;
        try {
          destination = await returnToOrigin([], undefined, command?.bulk ? command : undefined);
        } catch (error) {
          if (scope.signal.aborted) return;
          destination = errorState(error, event => {
            event.currentTarget.disabled = true;
            refresh();
          });
          replace(destination);
        }
        if (!destination) return;
        destination.prepend(notice);
        destination.tabIndex = -1;
        destination.focus();
        return destination;
      };
      return refresh();
    }
    const screen = renderResults({ result, command, context, session: state.session, onReturn: returnToOrigin,
      // The read-only contract gallery is independent of the adapter's current assignments.
      client: !command && client.mode === 'examples' ? null : client,
      returnLabel: participationId ? 'Terug naar deelname' : undefined,
      onHandoff: participationId ? null : returnToParticipants,
      recoverMultiple: command?.bulk,
      onRecover: async (ids, trigger) => {
        scope.assertCurrent();
        const current = await client.getParticipations(sessionId);
        scope.assertCurrent();
        validate(current);
        const byId = new Map(current.items.map(row => [row.participationId, row]));
        if (command?.bulk && ids.length > 1) {
          const rows = ids.map(id => byId.get(id));
          const reason = actionAvailability(rows, 'assign');
          if (reason) throw new Error(reason);
          const snapshot = assignmentScope(current.session, current.items, scope.user);
          if (!snapshot.complete) throw new Error(unknownWorkload);
          const selected = new Set(ids);
          openBulkAssignment({ client, context, session: current.session, participations: rows, trigger,
            snapshot, onResult: scope.onResult,
            intended: new Map(command.items.filter(item => selected.has(item.participationId)).map(item => [item.participationId, item.assessorId])) });
          return;
        }
        const row = byId.get(ids[0]);
        if (command && command.kind !== 'assign') {
          const previous = command.items.find(item => item.participationId === ids[0]);
          if (!row?.activeAssignment || row.activeAssignment.assignmentId !== previous?.expectedActiveAssignmentId) {
            throw new Error('De huidige toewijzing is gewijzigd. Ga terug om de actuele toewijzing te beoordelen.');
          }
          const reason = changeAvailability([row], command.kind);
          if (reason) throw new Error(reason);
          openParticipationChange({ client, context, session: current.session, participation: row, kind: command.kind,
            onResult: (result, message, change) => scope.onResult(result, message, change, participationId), trigger });
          return;
        }
        const reason = actionAvailability(row ? [row] : [], 'assign');
        if (reason) throw new Error(reason);
        openAssignment({ client, context, session: current.session, participation: row, onResult: scope.onResult, trigger });
      } });
    return show(screen);
  } };
  function replace(screen, refresh = false) {
    scope.assertCurrent();
    // A live update to the same details may finish while the user is returning.
    if (!refresh) navigation++;
    currentScreen?.dispose?.();
    currentScreen?.replaceWith(screen);
    currentScreen = screen;
  }
  function replaceDetails(previous, replacement) {
    if (returning?.screen === previous) {
      returning.invalidated = true;
      replacement.dispose?.();
      return false;
    }
    if (scope.signal.aborted || currentScreen !== previous || !previous.isConnected) {
      replacement.dispose?.();
      return false;
    }
    replace(replacement, true);
    return true;
  }
  function show(screen, focus = screen) {
    replace(screen);
    screen.tabIndex = -1;
    focus.tabIndex = -1;
    focus.focus();
    return screen;
  }
  async function returnToParticipants(ids, focusId, pendingCommand) {
    const screen = currentScreen;
    const refresh = screen.refreshLive;
    const pending = returning = { screen, invalidated: false };
    // Keep the originating details/result screen and its error target until
    // navigation succeeds. Hints during the read belong to the incoming list.
    screen.returningToParticipants = true;
    const reading = readParticipants(ids, focusId, pendingCommand, pending);
    screen.refreshLive = options => {
      pending.invalidated = true;
      pending.consumePending = options?.consumePending;
      // A retry is satisfied only when the replacement roster actually arrives.
      return reading.then(Boolean, () => false);
    };
    try { return await reading; }
    finally {
      if (returning === pending) returning = null;
      delete screen.returningToParticipants;
      screen.refreshLive = refresh;
      // The S08 initial transfer check may have fallen inside a failed return.
      const resumeResults = currentScreen === screen && refresh && screen.matches('.processing-results');
      if ((pending.invalidated || resumeResults) && !scope.signal.aborted) requestRefresh?.();
    }
  }
  async function readParticipants(ids, focusId, pendingCommand, pending) {
    const request = navigation;
    let response = await client.getParticipations(sessionId, {}, { signal });
    scope.assertCurrent();
    if (request !== navigation) return;
    validate(response);
    // At most one catch-up before navigating. The live queue handles later changes.
    if (pending?.invalidated) {
      pending.consumePending?.();
      pending.invalidated = false;
      let current;
      try {
        current = await client.getParticipations(sessionId, {}, { signal });
        scope.assertCurrent();
        if (request !== navigation) return;
        validate(current);
      } catch (error) {
        // The original screen still needs the hint consumed by this failed read.
        pending.invalidated = true;
        throw error;
      }
      const selection = new Set(ids ?? context.selections);
      if (selection.size) reconcileSelection(response.items, current.items, selection);
      ids = selection;
      response = current;
    }
    const fresh = renderParticipants({ scope, state, response, sessionId, exampleTools, validate, showDetails,
      initialSelection: ids, interrupted: pendingCommand });
    if (currentScreen) show(fresh);
    else replace(fresh);
    if (pending) rosterApplied?.();
    if (focusId) {
      const row = [...fresh.querySelectorAll('tbody tr')].find(row => row.dataset.participationId === focusId);
      (row?.querySelector('button') ?? fresh.querySelector('#participant-issues')).focus();
    }
    return fresh;
  }
  async function showDetails(participationId) {
    const pending = show(loadingState('Deelname laden…'));
    pending.dataset.openingDetails = '';
    let invalidated = false;
    pending.refreshLive = () => { invalidated = true; };
    window.scrollTo(0, 0);
    let screen;
    try {
      screen = await loadDetails({ client, context, sessionId, participationId, rosterDetails,
        onReplace: replaceDetails,
        onBack: () => returnToParticipants(undefined, participationId),
        onRetry: () => showDetails(participationId),
        onResult: (result, message, command) => scope.onResult(result, message, command, participationId),
      });
      if (scope.signal.aborted || currentScreen !== pending) {
        screen.dispose?.();
        return;
      }
      show(screen, screen.querySelector('#participation-title'));
      if (invalidated) await screen.refreshLive?.();
      return currentScreen;
    } catch (error) {
      if (scope.signal.aborted || currentScreen !== (screen ?? pending)) return;
      return show(errorState(error, () => showDetails(participationId)));
    }
  }
  function validate({ session, items, totalCount }) {
    if (session?.sessionId !== sessionId || (rosterDetails && session.domain?.domainId !== scope.user.domain.domainId) ||
        !Array.isArray(items) || totalCount !== items.length ||
        new Set(items.map(row => row.participationId?.toLowerCase())).size !== items.length ||
        items.some(row => !row.participationId || row.sessionId !== sessionId)) throw new Error('De deelnemerslijst heeft een ongeldig formaat.');
  }
  return readParticipants(initialSelection, undefined, interrupted);
}

function renderParticipants({ scope, state, response, sessionId, exampleTools, validate, showDetails, initialSelection, interrupted }) {
  const { client, context } = scope;
  const initialFilters = state.filters;
  let { session, items, demoReferenceDate } = response;
  let snapshot = assignmentScope(session, items, scope.user);
  function openBulk(participations, trigger, intended, scopeKind, recoveryRevisions) {
    scope.assertCurrent();
    openBulkAssignment({ client, context, session, participations, snapshot, onResult: scope.onResult, trigger, intended, scopeKind, recoveryRevisions });
  }
  function summary() {
    let remainingAction;
    if (snapshot.remaining.length) {
      remainingAction = node('button', snapshot.retained ? 'Resterende deelnemers toewijzen' : 'Alle deelnemers toewijzen', 'primary');
      remainingAction.type = 'button';
      remainingAction.id = 'assign-remaining';
      remainingAction.onclick = () => openBulk(snapshot.remaining, remainingAction, undefined, snapshot.retained ? 'remaining' : 'all');
    }
    return sessionSummary(session, items, remainingAction, demoReferenceDate);
  }
  function interruptedPanel() {
    const panel = node('div', undefined, 'panel bulk-interrupted');
    const requested = new Map(interrupted.items.map(item => [item.participationId, item]));
    const outstanding = items.filter(row => {
      const request = requested.get(row.participationId);
      return request && request.expectedRevision === row.revision && !actionAvailability([row], 'assign');
    });
    const recorded = items.filter(row => requested.get(row.participationId)?.assessorId &&
      requested.get(row.participationId).assessorId === row.activeAssignment?.assessor?.assessorId).length;
    const changed = requested.size - outstanding.length - recorded;
    panel.append(node('p', `${recorded} volgens opdracht toegewezen · ${outstanding.length} open${changed ? ` · ${changed} gewijzigd of niet beschikbaar` : ''}`));
    if (outstanding.length && !snapshot.complete) panel.append(node('p', unknownWorkload));
    if (outstanding.length && snapshot.complete) {
      const review = node('button', 'Openstaande deelnames opnieuw beoordelen');
      review.type = 'button';
      review.onclick = () => openBulk(outstanding, review,
        new Map(outstanding.map(row => [row.participationId, requested.get(row.participationId).assessorId])),
        'selection', new Map(outstanding.map(row => [row.participationId, row.revision])));
      panel.append(review);
    }
    return panel;
  }
  const container = node('section', undefined, 'participants');
  container.append(backButton('Terug naar toetsmomenten', '#toetsmomenten'), summary());
  if (interrupted) container.append(interruptedPanel());

  if (initialSelection) context.selections.clear();
  let selection = createParticipantSelection(items, context.selections);
  const notice = node('p', '', 'notice warning');
  notice.setAttribute('role', 'status');
  notice.hidden = true;
  let removedIds = [];
  function selectionNotice(ids) {
    removedIds = ids;
    notice.hidden = !ids.length;
    if (notice.hidden) { notice.textContent = ''; return; }
    const subject = ids.length === 1
      ? (items.find(row => row.participationId === ids[0])?.student?.displayName || 'Een deelnemer') + ' is'
      : ids.length + ' deelnemers zijn';
    const message = subject +
      ' uit de selectie gehaald vanwege een gewijzigde inschrijving of toewijzing. Controleer de resterende selectie.';
    if (notice.textContent !== message) notice.textContent = message;
  }
  container.append(notice);
  if (initialSelection) for (const id of initialSelection) selection.toggle(id, true);
  const form = node('form', undefined, 'session-filters'); form.setAttribute('aria-label', 'Deelnemers zoeken en filteren');
  const field = (label, input, id) => { input.id = id; const wrap = node('div', undefined, 'session-field');
    const title = node('label', label); title.htmlFor = id; wrap.append(title, input); form.append(wrap); return input; };
  const search = field('Zoeken', node('input'), 'participant-search'); search.type = 'search'; search.placeholder = 'Studentnummer, naam of beoordelaar';
  const status = field('Status', node('select'), 'participant-status');
  for (const [value, label] of [['', 'Alle statussen'], ['notAssigned', 'Zonder toewijzing'], ['assigned', 'Toegewezen'], ['withdrawn', 'Uitgetekend']]) status.append(new Option(label, value));
  const assessor = field('Beoordelaar', node('select'), 'participant-assessor'); assessor.append(new Option('Alle beoordelaars', ''));
  function updateAssessors(previous = assessor.value) {
    const assessors = new Map(items.filter(row => row.activeAssignment?.assessor?.assessorId)
      .map(row => [row.activeAssignment.assessor.assessorId, row.activeAssignment.assessor.displayName]));
    assessor.replaceChildren(new Option('Alle beoordelaars', ''));
    for (const [id, name] of [...assessors].sort((a, b) => a[1].localeCompare(b[1], 'nl'))) assessor.append(new Option(name, id));
    if (previous && !assessors.has(previous)) assessor.append(new Option('Niet meer toegewezen', previous));
    assessor.value = previous;
  }
  updateAssessors(initialFilters.assessorId || '');
  const issues = node('input'); issues.type = 'checkbox'; issues.id = 'participant-issues';
  issues.checked = initialFilters.transferIssues === true;
  const issueLabel = node('label', 'Alleen overdrachtsproblemen', 'participant-issues');
  issueLabel.prepend(issues);
  form.append(issueLabel);
  const reset = node('button', 'Wissen'); reset.type = 'reset'; form.append(reset); container.append(form);
  const toolbar = node('div', undefined, 'participant-toolbar');
  const count = node('p'); count.setAttribute('role', 'status');
  const clear = node('button', 'Selectie wissen', 'clear-selection'); clear.type = 'button';
  clear.onclick = () => { scope.assertCurrent(); selectionNotice([]); selection.clear(); render(); search.focus(); };
  const buttons = node('div', undefined, 'participant-actions');
  buttons.setAttribute('role', 'group'); buttons.setAttribute('aria-label', 'Acties voor geselecteerde deelnemers');
  const explanation = node('p', '', 'hint participant-action-hint'); explanation.id = 'participant-action-hint';
  explanation.setAttribute('role', 'status');
  const results = node('section', undefined, 'panel participant-table');
  toolbar.classList.add('participant-selection');
  toolbar.append(count, clear, buttons, explanation); container.append(toolbar, results);
  if (exampleTools && client.mode === 'examples' && session.assessment?.code === 'HTTP-SYS') container.append(exampleResults(scope));
  search.value = initialFilters.q || ''; status.value = initialFilters.assignmentFilter || '';
  function render() {
    scope.assertCurrent();
    state.session = session;
    state.filters = { q: search.value, assignmentFilter: status.value, assessorId: assessor.value, transferIssues: issues.checked };
    const rows = filterParticipations(items, state.filters);
    const hidden = selection.hidden(rows);
    const selectedCount = selection.selected.size;
    count.textContent = selectedCount ? `${selectedCount} geselecteerd${hidden ? ` · ${hidden} buiten het huidige filter` : ''}`
      : 'Selecteer deelnemers om een actie uit te voeren.';
    clear.hidden = clear.disabled = !selectedCount;
    buttons.hidden = !selectedCount;
    buttons.replaceChildren();
    const selected = selection.rows();
    const reasons = new Set();
    for (const [action, label] of Object.entries(actionLabels)) {
      const button = node('button', label, action === 'assign' ? 'primary' : ''); button.type = 'button'; button.dataset.action = action;
      const reason = actionAvailability(selected, action) ||
        (action === 'assign' && selected.length > 1 && !snapshot.complete ? unknownWorkload : '');
      if (reason) {
        reasons.add(reason); button.disabled = true;
        button.setAttribute('aria-describedby', explanation.id);
      }
      button.onclick = () => {
        scope.assertCurrent();
        if (action === 'assign') {
          if (selected.length > 1) openBulk(selected, button);
          else openAssignment({ client, context, session, participation: selected[0], onResult: scope.onResult, trigger: button });
        } else {
          const kind = action === 'replace' ? 'change' : action;
          openAssignmentChange({ client, context, session, participations: selected, kind, onResult: scope.onResult, trigger: button });
        }
      };
      buttons.append(button);
    }
    explanation.textContent = selected.length ? [...reasons].join(' ') : '';
    const total = node('p', `${rows.length} van ${items.length} deelnemers`, 'session-footer');
    total.setAttribute('role', 'status');
    if (!rows.length) {
      let empty;
      if (issues.checked && !items.some(transferProblem)) {
        empty = emptyState('Geen overdrachtsproblemen', 'Er zijn voor dit toetsmoment geen overdrachtsproblemen bekend.');
        const showAll = node('button', 'Alle deelnemers tonen');
        showAll.type = 'button';
        showAll.onclick = () => form.reset();
        empty.append(showAll);
      } else if (items.length) {
        empty = emptyState('Geen deelnemers gevonden', 'Pas de zoekopdracht of filters aan, of kies Wissen.');
      } else {
        empty = emptyState('Geen deelnemers', 'Voor dit toetsmoment zijn geen deelnemers ontvangen.');
      }
      empty.className = 'participant-empty';
      results.replaceChildren(empty, total);
      return;
    }
    const scroll = node('div', undefined, 'session-scroll'); scroll.tabIndex = 0; scroll.setAttribute('role', 'region'); scroll.setAttribute('aria-label', 'Deelnemers; horizontaal scrollbaar');
    const table = node('table'); table.append(node('caption', 'Deelnemers en actuele toewijzingen', 'sr'));
    const head = node('thead'); const headers = node('tr');
    const all = node('input'); all.type = 'checkbox'; all.id = 'participant-select-all'; all.setAttribute('aria-label', 'Selecteer alle zichtbare ingetekende deelnemers');
    const eligible = rows.filter(isEnrolled);
    const checked = eligible.filter(row => selection.selected.has(row.participationId)).length;
    all.disabled = !eligible.length; all.checked = !!eligible.length && checked === eligible.length; all.indeterminate = checked > 0 && checked < eligible.length;
    all.onchange = () => { scope.assertCurrent(); selectionNotice([]); selection.visible(rows, all.checked); render(); document.querySelector('#participant-select-all')?.focus(); };
    const selectHead = node('th'); selectHead.scope = 'col'; selectHead.append(all); headers.append(selectHead);
    for (const label of ['Studentnummer', 'Naam', 'Poging', 'Huidige beoordelaar', 'Inschrijving', 'Toewijzing', 'Geldigheid', 'Actie']) { const th = node('th', label); th.scope = 'col'; headers.append(th); }
    head.append(headers); const body = node('tbody');
    for (const row of rows) {
      const { participationId } = row;
      const canSelect = selectable(row);
      const tr = node('tr'); tr.dataset.participationId = participationId;
      const cell = (value, className) => { const td = node('td', undefined, className); td.append(value); tr.append(td); };
      const checkbox = node('input'); checkbox.type = 'checkbox'; checkbox.checked = selection.selected.has(participationId); checkbox.disabled = !canSelect;
      tr.classList.toggle('is-selectable', canSelect);
      tr.classList.toggle('is-selected', checkbox.checked);
      const identity = row.student ? studentLabel(row.student, row.isResit) : 'deelnemer met ontbrekende brongegevens';
      checkbox.setAttribute('aria-label', `Selecteer ${identity}`);
      function updateSelection(isSelected) {
        scope.assertCurrent();
        selectionNotice([]);
        selection.toggle(participationId, isSelected);
        const scrollLeft = scroll.scrollLeft;
        render();
        results.querySelector('.session-scroll').scrollLeft = scrollLeft;
        [...results.querySelectorAll('tbody tr')].find(element => element.dataset.participationId === participationId)
          ?.querySelector('input').focus({ preventScroll: true });
      }
      checkbox.onchange = () => updateSelection(checkbox.checked);
      if (canSelect) {
        tr.onclick = event => {
          if (!tr.contains(event.target.closest(rowControls))) updateSelection(!selection.selected.has(participationId));
        };
      }
      const name = node('div', row.student?.displayName ?? 'Brongegevens ontbreken');
      if (!row.student && row.activeAssignment) {
        name.append(node('small', 'Beëindigen niet mogelijk zonder studentprofiel.', 'participant-transfer'));
      }
      const problem = transferProblem(row);
      if (problem) {
        const label = transferStatus(problem);
        label.classList.add('participant-transfer');
        label.prepend(node('span', 'Externe overdracht: ', 'sr'));
        name.append(label);
      }
      cell(checkbox); cell(row.student?.studentNumber ?? 'Onbekend'); cell(name);
      cell(row.student ? attemptLabel(row.isResit) || '—' : '—');
      cell(row.activeAssignment ? row.activeAssignment.assessor?.displayName ?? 'Beoordelaar onbekend' : 'Geen');
      cell(enrollmentStatus(row.enrollmentStatus));
      cell(statusLabel(row.activeAssignment ? 'Toegewezen' : 'Zonder toewijzing'));
      cell(validityStatus(row.assignmentValidity));
      const details = node('button', 'Details'); details.type = 'button';
      details.onclick = () => showDetails(participationId);
      cell(details, 'participant-action-cell'); body.append(tr);
    }
    table.append(head, body); scroll.append(table);
    results.replaceChildren(scroll, total);
  }
  form.onsubmit = event => { event.preventDefault(); render(); };
  search.oninput = render; status.onchange = render; assessor.onchange = render;
  function applyIssueFilter() {
    scope.assertCurrent();
    history.replaceState(history.state, '', participantRoute(sessionId, issues.checked));
    render();
  }
  issues.onchange = applyIssueFilter;
  form.onreset = event => {
    event.preventDefault();
    search.value = ''; status.value = ''; assessor.value = ''; issues.checked = false;
    applyIssueFilter(); search.focus();
  };
  const roster = container;
  const lifetime = new AbortController();
  roster.dispose = () => lifetime.abort();
  roster.refreshLive = async () => {
    if (lifetime.signal.aborted) return;
    const pending = client.getParticipations(sessionId, {}, { signal: lifetime.signal });
    document.querySelector('dialog[open]')?.awaitRoster?.(pending);
    const data = await pending;
    scope.assertCurrent();
    if (!roster.isConnected) return;
    validate(data);
    const dialog = document.querySelector('dialog[open]');
    if (dialog?.dataset.submitted) return;
    // Ignore asOf. An unchanged roster can still have new candidates.
    const serialize = (session, items) => JSON.stringify([session, items], (_, value) =>
      typeof value === 'bigint' ? value.toString() : value);
    if (demoReferenceDate === data.demoReferenceDate && serialize(session, items) === serialize(data.session, data.items)) {
      await dialog?.refreshLive?.(data);
      return;
    }
    preserveView(roster, () => {
      const removed = reconcileSelection(items, data.items, context.selections);
      ({ session, items, demoReferenceDate } = data);
      // The previous notice may still be visible when a profile is withdrawn.
      selectionNotice(removed.length ? removed : removedIds);
      selection = createParticipantSelection(items, context.selections);
      snapshot = assignmentScope(session, items, scope.user);
      roster.querySelector('.participant-meta').replaceWith(summary());
      if (interrupted) roster.querySelector('.bulk-interrupted').replaceWith(interruptedPanel());
      updateAssessors();
      render();
    });
    await dialog?.refreshLive?.(data);
  };
  render(); return container;
}
