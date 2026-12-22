import { renderResults } from './results.js';
import { openAssignment } from './assign.js';
import { changeAvailability, openAssignmentChange, openParticipationChange } from './change.js';
import { backButton, emptyState, errorState, loadingState } from './components.js';
import { filterParticipations } from './client.js';
import { readinessLabels, sessionTime } from './moments.js';
import { loadDetails } from './details.js';
import { enrollmentStatus, statusLabel, validityStatus } from './assignment-status.js';

const actionLabels = { assign: 'Toewijzen', replace: 'Beoordelaar wijzigen', terminate: 'Beëindigen' };
const progressTones = { notAssigned: 'neutral', partiallyAssigned: 'warning', fullyAssigned: 'positive' };
const node = (tag, text, className) => {
  const result = document.createElement(tag);
  if (text !== undefined) result.textContent = text;
  if (className) result.className = className;
  return result;
};
const isEnrolled = row => row.enrollmentStatus === 'enrolled';
const selectable = row => !!row && (isEnrolled(row) || !changeAvailability([row], 'terminate'));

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
  if (action === 'assign' && (rows.length !== 1 || rows[0].activeAssignment)) return 'Kies voor toewijzen één deelnemer zonder beoordelaar.';
  if (rows.some(row => !row.availableActions?.includes(action))) return 'Toewijzen is voor deze selectie niet beschikbaar.';
  return '';
}

function sessionSummary(session, items) {
  const meta = node('section', undefined, 'panel participant-meta');
  meta.dataset.sessionId = session.sessionId;
  const identity = node('div');
  identity.append(node('h2', `${session.assessment?.code ?? 'Toetscode onbekend'} – ${session.assessment?.name ?? 'Naam onbekend'}`),
    node('p', `${sessionTime(session)} · ${session.domain?.name ?? 'Domein onbekend'}`, 'hint'));
  const progress = node('div', undefined, 'participant-progress');
  const { enrolledParticipantCount: total, validAssignmentCount: assigned, readiness } = session;
  if (session.sourceInformation === 'complete' && Object.hasOwn(progressTones, readiness) &&
      Number.isInteger(total) && total > 0 && Number.isInteger(assigned) && assigned >= 0 && assigned <= total) {
    const text = `${assigned} van ${total} toegewezen`;
    const meter = node('progress'); meter.max = total; meter.value = assigned;
    meter.setAttribute('aria-label', text);
    progress.classList.add(`tone-${progressTones[readiness]}`);
    progress.append(node('p', text), meter);
  } else if (readiness === 'noParticipants') {
    progress.append(statusLabel(readinessLabels.noParticipants));
  } else {
    const label = session.sourceInformation !== 'complete' || readiness === 'unavailable'
      ? readinessLabels.unavailable : 'Voortgang onbekend';
    progress.append(statusLabel(label, 'warning'));
  }
  meta.append(identity, progress);
  if (session.sourceInformation !== 'complete' || items.some(row => !row.student || row.assignmentValidity === 'unavailable')) {
    meta.append(node('p', 'Broninformatie onvolledig. Een deel van de gegevens ontbreekt.', 'hint participant-source'));
  }
  return meta;
}

function exampleResults(scope) {
  const examples = node('details', undefined, 'panel result-examples');
  examples.append(node('summary', 'S08-testvoorbeelden'));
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
  examples.append(label, choice, show, notice);
  return examples;
}

export async function loadParticipants({ client, context, signal, exampleTools = false, initialFilters = {}, initialSelection }) {
  let filters = initialFilters;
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
          destination = await returnToOrigin([]);
        } catch (error) {
          if (scope.signal.aborted) return;
          destination = errorState(error, event => {
            event.currentTarget.disabled = true;
            refresh();
          });
          container.replaceWith(destination); container = destination;
        }
        if (!destination) return;
        destination.prepend(notice);
        destination.tabIndex = -1;
        destination.focus();
        return destination;
      };
      return refresh();
    }
    const screen = renderResults({ result, command, context, onReturn: returnToOrigin,
      returnLabel: participationId ? 'Terug naar deelname' : undefined,
      onHandoff: participationId ? null : returnToParticipants,
      onRecover: async (ids, trigger) => {
        scope.assertCurrent();
        const current = await client.getParticipations(sessionId);
        scope.assertCurrent();
        const row = current.items.find(item => item.participationId === ids[0]);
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
  function show(screen, focus = screen) {
    scope.assertCurrent();
    container.replaceWith(screen);
    container = screen;
    screen.tabIndex = -1;
    focus.tabIndex = -1;
    focus.focus();
    return screen;
  }
  async function returnToParticipants(ids, focusId) {
    const fresh = await loadParticipants({ client, context, signal, exampleTools, initialFilters: filters, initialSelection: ids });
    show(fresh);
    if (focusId) {
      [...fresh.querySelectorAll('tbody tr')].find(row => row.dataset.participationId === focusId)
        ?.querySelector('button').focus();
    }
    return fresh;
  }
  async function showDetails(participationId) {
    show(loadingState('Deelname laden…'));
    window.scrollTo(0, 0);
    try {
      const screen = await loadDetails({ client, context, sessionId, participationId,
        onBack: () => returnToParticipants(undefined, participationId),
        onRetry: () => showDetails(participationId),
        onResult: (result, message, command) => scope.onResult(result, message, command, participationId),
      });
      return show(screen, screen.querySelector('#participation-title'));
    } catch (error) {
      if (scope.signal.aborted) return;
      return show(errorState(error, () => showDetails(participationId)));
    }
  }
  const response = await client.getParticipations(sessionId, {}, { signal });
  scope.assertCurrent();
  const { session, items } = response;
  if (session?.sessionId !== sessionId || !Array.isArray(items) || response.totalCount !== items.length ||
      new Set(items.map(row => row.participationId)).size !== items.length ||
      items.some(row => !row.participationId || row.sessionId !== sessionId)) throw new Error('De deelnemerslijst heeft een ongeldig formaat.');
  let container = node('section', undefined, 'participants');
  container.append(backButton('Terug naar toetsmomenten', '#toetsmomenten'), sessionSummary(session, items));

  if (initialSelection) context.selections.clear();
  const selection = createParticipantSelection(items, context.selections);
  if (!items.length) { container.append(emptyState('Geen deelnemers', 'Voor dit toetsmoment zijn geen deelnemers ontvangen.')); return container; }
  if (initialSelection) for (const id of initialSelection) selection.toggle(id, true);
  const form = node('form', undefined, 'session-filters'); form.setAttribute('aria-label', 'Deelnemers zoeken en filteren');
  const field = (label, input, id) => { input.id = id; const wrap = node('div', undefined, 'session-field');
    const title = node('label', label); title.htmlFor = id; wrap.append(title, input); form.append(wrap); return input; };
  const search = field('Zoeken', node('input'), 'participant-search'); search.type = 'search'; search.placeholder = 'Studentnummer, naam of beoordelaar';
  const status = field('Status', node('select'), 'participant-status');
  for (const [value, label] of [['', 'Alle statussen'], ['notAssigned', 'Zonder toewijzing'], ['assigned', 'Toegewezen'], ['withdrawn', 'Uitgetekend']]) status.append(new Option(label, value));
  const assessor = field('Beoordelaar', node('select'), 'participant-assessor'); assessor.append(new Option('Alle beoordelaars', ''));
  const assessors = new Map(items.filter(row => row.activeAssignment?.assessor).map(row => [row.activeAssignment.assessor.assessorId, row.activeAssignment.assessor.displayName]));
  for (const [id, name] of [...assessors].sort((a, b) => a[1].localeCompare(b[1], 'nl'))) assessor.append(new Option(name, id));
  const reset = node('button', 'Wissen'); reset.type = 'reset'; form.append(reset); container.append(form);
  const toolbar = node('div', undefined, 'participant-toolbar');
  const count = node('p'); count.setAttribute('role', 'status');
  const clear = node('button', 'Selectie wissen', 'clear-selection'); clear.type = 'button';
  clear.onclick = () => { scope.assertCurrent(); selection.clear(); render(); search.focus(); };
  const buttons = node('div', undefined, 'participant-actions');
  buttons.setAttribute('role', 'group'); buttons.setAttribute('aria-label', 'Acties voor geselecteerde deelnemers');
  const explanation = node('p', '', 'hint participant-action-hint'); explanation.id = 'participant-action-hint';
  explanation.setAttribute('role', 'status');
  const results = node('section', undefined, 'panel participant-table');
  toolbar.classList.add('participant-selection');
  toolbar.append(count, clear, buttons, explanation); container.append(toolbar, results);
  if (exampleTools && client.mode === 'examples' && session.assessment?.code === 'HTTP-SYS') container.append(exampleResults(scope));
  search.value = initialFilters.q || ''; status.value = initialFilters.assignmentFilter || ''; assessor.value = initialFilters.assessorId || '';
  function render() {
    scope.assertCurrent();
    filters = { q: search.value, assignmentFilter: status.value, assessorId: assessor.value };
    const rows = filterParticipations(items, filters);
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
      const reason = actionAvailability(selected, action);
      if (reason) {
        reasons.add(reason); button.disabled = true;
        button.setAttribute('aria-describedby', explanation.id);
      }
      button.onclick = () => {
        scope.assertCurrent();
        if (action === 'assign') {
          openAssignment({ client, context, session, participation: selected[0], onResult: scope.onResult, trigger: button });
        } else {
          const kind = action === 'replace' ? 'change' : action;
          openAssignmentChange({ client, context, session, participations: selected, kind, onResult: scope.onResult, trigger: button });
        }
      };
      buttons.append(button);
    }
    explanation.textContent = selected.length ? [...reasons].join(' ') : '';
    if (!rows.length) { results.replaceChildren(emptyState('Geen deelnemers gevonden', 'Pas de zoekopdracht of filters aan, of kies Wissen.')); return; }
    const scroll = node('div', undefined, 'session-scroll'); scroll.tabIndex = 0; scroll.setAttribute('role', 'region'); scroll.setAttribute('aria-label', 'Deelnemers; horizontaal scrollbaar');
    const table = node('table'); table.append(node('caption', 'Deelnemers en actuele toewijzingen', 'sr'));
    const head = node('thead'); const headers = node('tr');
    const all = node('input'); all.type = 'checkbox'; all.id = 'participant-select-all'; all.setAttribute('aria-label', 'Selecteer alle zichtbare ingetekende deelnemers');
    const eligible = rows.filter(isEnrolled);
    const checked = eligible.filter(row => selection.selected.has(row.participationId)).length;
    all.disabled = !eligible.length; all.checked = !!eligible.length && checked === eligible.length; all.indeterminate = checked > 0 && checked < eligible.length;
    all.onchange = () => { scope.assertCurrent(); selection.visible(rows, all.checked); render(); document.querySelector('#participant-select-all')?.focus(); };
    const selectHead = node('th'); selectHead.scope = 'col'; selectHead.append(all); headers.append(selectHead);
    for (const label of ['Studentnummer', 'Naam', 'Herkansing', 'Huidige beoordelaar', 'Inschrijving', 'Toewijzing', 'Geldigheid', 'Actie']) { const th = node('th', label); th.scope = 'col'; headers.append(th); }
    head.append(headers); const body = node('tbody');
    for (const row of rows) {
      const tr = node('tr'); tr.dataset.participationId = row.participationId;
      const cell = value => { const td = node('td'); td.append(typeof value === 'string' ? document.createTextNode(value) : value); tr.append(td); };
      const checkbox = node('input'); checkbox.type = 'checkbox'; checkbox.checked = selection.selected.has(row.participationId); checkbox.disabled = !selectable(row);
      checkbox.setAttribute('aria-label', `Selecteer ${row.student?.displayName ?? 'deelnemer met ontbrekende brongegevens'}`);
      checkbox.onchange = () => { scope.assertCurrent(); selection.toggle(row.participationId, checkbox.checked); render();
        [...results.querySelectorAll('tbody tr')].find(element => element.dataset.participationId === row.participationId)?.querySelector('input').focus(); };
      cell(checkbox); cell(row.student?.studentNumber ?? 'Onbekend'); cell(row.student?.displayName ?? 'Brongegevens ontbreken'); cell(row.isResit ? 'Herkansing' : 'Nee');
      cell(row.activeAssignment ? row.activeAssignment.assessor?.displayName ?? 'Beoordelaar onbekend' : 'Geen');
      cell(enrollmentStatus(row.enrollmentStatus));
      cell(statusLabel(row.activeAssignment ? 'Toegewezen' : 'Zonder toewijzing'));
      cell(validityStatus(row.assignmentValidity));
      const details = node('button', 'Details'); details.type = 'button';
      details.onclick = () => showDetails(row.participationId);
      cell(details); body.append(tr);
    }
    table.append(head, body); scroll.append(table);
    results.replaceChildren(scroll, node('p', `${rows.length} van ${items.length} deelnemers`, 'session-footer'));
  }
  form.onsubmit = event => { event.preventDefault(); render(); };
  search.oninput = render; status.onchange = render; assessor.onchange = render;
  form.onreset = event => { event.preventDefault(); search.value = ''; status.value = ''; assessor.value = ''; render(); search.focus(); };
  render(); return container;
}
