import { preserveView } from './live.js';
import { openAssignment } from './assign.js';
import { openBulkAssignment } from './bulk-assignment.js';
import { assignmentScope } from './bulk-proposal.js';
import { proposalLabels } from './assignment-messages.js';
import { changeAvailability, openAssignmentChange } from './change.js';
import { element as node, backButton, disclosure } from './components.js';
import { participantRoute, sessionTime } from './moments.js';
import { assignmentProgress } from './assignment-status.js';
import { demoDateLabel } from './demo-date.js';
import { createParticipantSelection, selectionFacts } from './participant-selection.js';
import { renderParticipantTable } from './participant-table.js';

const actionLabels = { assign: 'Toewijzen', replace: 'Beoordelaar wijzigen', terminate: 'Beëindigen' };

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
    if (scope.signal.aborted) return;
    show.disabled = true;
    try { const result = await scope.client.request(`/api/example-results?name=${choice.value}`); scope.assertCurrent(); await scope.onResult(result); }
    catch (error) { if (!scope.signal.aborted) { notice.textContent = error.message; show.disabled = false; } }
  };
  examples.content.append(label, choice, show, notice);
  return examples.details;
}

export function renderParticipants({ scope, state, response, sessionId, exampleTools, showDetails, initialSelection, interrupted }) {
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
    if (outstanding.length && !snapshot.complete) panel.append(node('p', proposalLabels.unknownWorkload));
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

  const selection = createParticipantSelection(items, context.selections, initialSelection, state.selection);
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
  selectionNotice([...new Set([...(state.removed ?? []), ...selection.removed])]);
  state.removed = undefined;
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
    const { rows, hidden, header } = selection.view(state.filters);
    const selectedCount = selection.selected.size;
    count.textContent = selectedCount ? `${selectedCount} geselecteerd${hidden ? ` · ${hidden} buiten het huidige filter` : ''}`
      : 'Selecteer deelnemers om een actie uit te voeren.';
    clear.hidden = clear.disabled = !selectedCount;
    buttons.hidden = !selectedCount;
    buttons.replaceChildren();
    const selected = selection.rows();
    state.selection = selectionFacts(selected);
    const reasons = new Set();
    for (const [action, label] of Object.entries(actionLabels)) {
      const button = node('button', label, action === 'assign' ? 'primary' : ''); button.type = 'button'; button.dataset.action = action;
      const reason = actionAvailability(selected, action) ||
        (action === 'assign' && selected.length > 1 && !snapshot.complete ? proposalLabels.unknownWorkload : '');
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
    renderParticipantTable(results, {
      rows, header, items, selected: selection.selected, transferIssues: issues.checked,
      resetFilters: () => form.reset(),
      showDetails(id) { scope.assertCurrent(); return showDetails(id); },
      toggleVisible(checked) {
        scope.assertCurrent();
        selectionNotice([]);
        selection.visible(rows, checked);
        render();
      },
      toggle(id, checked) {
        scope.assertCurrent();
        selectionNotice([]);
        selection.toggle(id, checked);
        render();
      },
    });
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
  function update(data) {
    // Ignore asOf when checking whether the table needs a redraw.
    const serialize = (session, items) => JSON.stringify([session, items], (_, value) =>
      typeof value === 'bigint' ? value.toString() : value);
    if (demoReferenceDate === data.demoReferenceDate && serialize(session, items) === serialize(data.session, data.items)) {
      return;
    }
    preserveView(container, () => {
      const removed = selection.refresh(data.items);
      ({ session, items, demoReferenceDate } = data);
      selectionNotice(removed.length ? removed : removedIds);
      snapshot = assignmentScope(session, items, scope.user);
      container.querySelector('.participant-meta').replaceWith(summary());
      if (interrupted) container.querySelector('.bulk-interrupted').replaceWith(interruptedPanel());
      updateAssessors();
      render();
    });
  }
  render();
  return { screen: container, update };
}
