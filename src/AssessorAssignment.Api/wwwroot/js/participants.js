import { renderResults } from './results.js';
import { openAssignment } from './assign.js';
import { changeAvailability, openAssignmentChange, openParticipationChange } from './change.js';
import { emptyState, errorState } from './components.js';
import { filterParticipations } from './client.js';
import { readinessLabels, sessionTime } from './moments.js';

export const actionLabels = Object.freeze({ assign: 'Beoordelaar toewijzen', replace: 'Beoordelaar vervangen of corrigeren',
  terminate: 'Toewijzing beëindigen', details: 'Toewijzingsdetails raadplegen' });
const validityLabels = { valid: 'Geldig', invalid: 'Ongeldig', notAssigned: 'Niet toegewezen', unavailable: 'Geldigheid onbekend' };
const node = (tag, text, className) => {
  const result = document.createElement(tag);
  if (text !== undefined) result.textContent = text;
  if (className) result.className = className;
  return result;
};
const selectable = row => !!row && (row.enrollmentStatus === 'enrolled' || !changeAvailability([row], 'terminate'));

/** Shared selection boundary: IDs always refer to participations, including separate attempts. */
export function createParticipantSelection(items, selected = new Set()) {
  const byId = new Map(items.map(row => [row.participationId, row]));
  return {
    selected,
    toggle(id, checked) {
      if (checked && selectable(byId.get(id))) selected.add(id);
      else selected.delete(id);
    },
    visible(rows, checked) { for (const row of rows) this.toggle(row.participationId, checked); },
    clear() { selected.clear(); },
    hidden(rows) { const visible = new Set(rows.map(row => row.participationId)); return [...selected].filter(id => !visible.has(id)).length; },
    rows() { return [...selected].map(id => byId.get(id)); },
  };
}

export function actionAvailability(rows, action) {
  if (!rows.length) return 'Selecteer eerst deelnemers.';
  if (rows.some(row => !row)) return 'De selectie bevat een onbekende deelname.';
  if (action === 'details') return rows.length === 1 ? '' : 'Selecteer precies één deelname voor details.';
  if (action === 'replace') return changeAvailability(rows, 'correct') && changeAvailability(rows, 'replace');
  if (action === 'terminate') return changeAvailability(rows, action);
  if (rows.some(row => row.enrollmentStatus !== 'enrolled')) return 'Uitgetekende deelnemers kunnen niet worden geselecteerd voor deze actie.';
  if (action === 'assign' && rows.some(row => row.activeAssignment)) return 'Toewijzen vereist uitsluitend deelnemers zonder actieve toewijzing.';
  if (rows.some(row => !row.availableActions?.includes(action))) return 'Deze actie is volgens de beschikbare brongegevens niet toegestaan voor iedere geselecteerde deelname.';
  return '';
}

function prepareAction(container, feedback, session, rows, action, scope, trigger) {
  scope.assertCurrent();
  if (actionAvailability(rows, action)) return;
  if (action === 'assign' && rows.length === 1) {
    openAssignment({ client: scope.client, context: scope.context, session, participation: rows[0],
      onResult: scope.onResult });
    return;
  }
  if (action === 'replace' || action === 'terminate') {
    const kind = action === 'replace' && changeAvailability(rows, 'replace') ? 'correct' : action;
    openAssignmentChange({ client: scope.client, context: scope.context, session, participations: rows, kind,
      onResult: scope.onResult, trigger });
    return;
  }
  feedback.textContent = `${actionLabels[action]} is in voorbereiding. Er is niets gewijzigd.`;
  container.dispatchEvent(new CustomEvent('participant-action', { bubbles: true, detail: {
    action, sessionId: session.sessionId, participations: structuredClone(rows),
  } }));
}

export async function loadParticipants({ client, context, signal, initialFilters = {}, initialSelection }) {
  let filters = initialFilters;
  const scope = { ...context.capture(), client, context, onResult: async (result, message, command) => {
    scope.assertCurrent();
    const returnToParticipants = async ids => {
      const fresh = await loadParticipants({ client, context, signal, initialFilters: filters, initialSelection: ids });
      scope.assertCurrent();
      container.replaceWith(fresh); container = fresh;
      fresh.tabIndex = -1; fresh.focus(); return fresh;
    };
    if (!result) {
      const notice = node('p', message, 'panel');
      notice.setAttribute('role', 'status');
      const refresh = async () => {
        let destination;
        try {
          destination = await returnToParticipants([]);
        } catch (error) {
          if (scope.signal.aborted) return;
          destination = errorState(error, event => {
            event.currentTarget.disabled = true;
            refresh();
          });
          container.replaceWith(destination); container = destination;
        }
        destination.prepend(notice);
        destination.tabIndex = -1;
        destination.focus();
        return destination;
      };
      return refresh();
    }
    const screen = renderResults({ result, context, onReturn: returnToParticipants,
      onRecover: async (ids, trigger) => {
        scope.assertCurrent();
        const current = await client.getParticipations(sessionId);
        scope.assertCurrent();
        const row = current.items.find(item => item.participationId === ids[0]);
        if (command) {
          const previous = command.items.find(item => item.participationId === ids[0]);
          if (!row?.activeAssignment || row.activeAssignment.assignmentId !== previous?.expectedActiveAssignmentId) {
            throw new Error('De huidige toewijzing is gewijzigd. Ga terug naar deelnemers om de actuele toewijzing te beoordelen.');
          }
          const reason = changeAvailability([row], command.kind);
          if (reason) throw new Error(reason);
          openParticipationChange({ client, context, session: current.session, participation: row, kind: command.kind,
            onResult: scope.onResult, trigger });
          return;
        }
        const reason = actionAvailability(row ? [row] : [], 'assign');
        if (reason) throw new Error(reason);
        openAssignment({ client, context, session: current.session, participation: row, onResult: scope.onResult });
      } });
    container.replaceWith(screen); container = screen;
    screen.tabIndex = -1; screen.focus(); return screen;
  } };
  const sessionId = context.sessionId;
  const response = await client.getParticipations(sessionId, {}, { signal });
  scope.assertCurrent();
  const { session, items } = response;
  if (session?.sessionId !== sessionId || !Array.isArray(items) || response.totalCount !== items.length ||
      new Set(items.map(row => row.participationId)).size !== items.length ||
      items.some(row => !row.participationId || row.sessionId !== sessionId)) throw new Error('De deelnemerslijst heeft een ongeldig formaat.');
  let container = node('section', undefined, 'participants');
  const meta = node('section', undefined, 'panel participant-meta'); meta.dataset.sessionId = sessionId;
  const back = node('a', 'Terug naar toetsmomenten', 'session-open'); back.href = '#toetsmomenten';
  meta.append(back);
  const facts = node('dl');
  for (const [label, value] of [
    ['Toetsmoment', `${session.assessment?.code ?? 'Toetscode onbekend'} – ${session.assessment?.name ?? 'Naam onbekend'}`],
    ['Type', ({ scheduled: 'Gepland', submission: 'Inlevering' })[session.type] ?? 'Onbekend'],
    ['Datum / tijd', sessionTime(session)], ['Domein', session.domain?.name ?? 'Onbekend'],
    ['Ingetekenden', session.enrolledParticipantCount], ['Geldig toegewezen', session.validAssignmentCount],
    ['Ontbrekende toewijzingen', session.missingAssignmentCount], ['Toewijzingsstatus', readinessLabels[session.readiness] ?? readinessLabels.unavailable],
  ]) { const fact = node('div'); fact.append(node('dt', label), node('dd', value == null ? 'Onbekend' : String(value))); facts.append(fact); }
  meta.append(facts);
  if (session.sourceInformation !== 'complete' || items.some(row => !row.student || row.assignmentValidity === 'unavailable')) {
    meta.append(node('p', 'Broninformatie onvolledig. Onbekende gegevens zijn niet aangevuld.', 'hint'));
  }
  container.append(meta);
  if (client.mode === 'examples') {
    const examples = node('div', undefined, 'participant-toolbar');
    const label = node('label', 'S08-voorbeelden'); label.htmlFor = 'result-example';
    const choice = node('select'); choice.id = label.htmlFor;
    for (const [value, text] of [['assignment-result', 'Individueel geslaagd'], ['assignment-stale-result', 'Individueel mislukt'], ['bulk-result', 'Gemengde bulkuitkomst'], ['awaiting', 'Externe bevestiging afwachten'], ['transfer-failed', 'Externe overdracht mislukt'], ['redacted-result', 'Afgeschermde deelname']]) choice.append(new Option(text, value));
    const show = node('button', 'Voorbeeldresultaat bekijken'); show.type = 'button';
    const notice = node('p'); notice.setAttribute('role', 'status');
    show.onclick = async () => {
      show.disabled = true;
      try { const result = await client.request(`/api/example-results?name=${choice.value}`); scope.assertCurrent(); await scope.onResult(result); }
      catch (error) { if (!scope.signal.aborted) { notice.textContent = error.message; show.disabled = false; } }
    };
    examples.append(label, choice, show, notice); meta.append(examples);
  }

  if (initialSelection) context.selections.clear();
  if (!items.length) { container.append(emptyState('Geen deelnemers', 'Voor dit toetsmoment zijn geen deelnemers ontvangen.')); return container; }
  const selection = createParticipantSelection(items, context.selections);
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
  const clear = node('button', 'Selectie wissen'); clear.type = 'button'; clear.onclick = () => { scope.assertCurrent(); selection.clear(); render(); };
  const buttons = node('div', undefined, 'participant-actions');
  const feedback = node('p', '', 'hint'); feedback.setAttribute('role', 'status');
  const results = node('section', undefined, 'panel');
  toolbar.append(count, clear, buttons); container.append(toolbar, feedback, results);
  search.value = initialFilters.q || ''; status.value = initialFilters.assignmentFilter || ''; assessor.value = initialFilters.assessorId || '';
  function render() {
    scope.assertCurrent();
    feedback.textContent = '';
    filters = { q: search.value, assignmentFilter: status.value, assessorId: assessor.value };
    const rows = filterParticipations(items, filters);
    const hidden = selection.hidden(rows);
    count.textContent = `${selection.selected.size} geselecteerd${hidden ? ` · ${hidden} geselecteerde deelnemer(s) buiten het huidige filter` : ''}`;
    clear.disabled = !selection.selected.size;
    buttons.replaceChildren();
    for (const [action, label] of Object.entries(actionLabels)) {
      const wrapper = node('div'); const button = node('button', label, action === 'assign' ? 'primary' : ''); button.type = 'button'; button.dataset.action = action;
      const reason = action === 'assign' && selection.rows().length > 1 ? 'Selecteer precies een deelnemer; bulktoewijzing volgt later.' : actionAvailability(selection.rows(), action); button.disabled = !!reason;
      const explanation = node('small', reason); explanation.id = `action-reason-${action}`;
      button.setAttribute('aria-describedby', explanation.id);
      button.onclick = () => prepareAction(container, feedback, session, selection.rows(), action, scope, button);
      wrapper.append(button, explanation); buttons.append(wrapper);
    }
    if (!rows.length) { results.replaceChildren(emptyState('Geen deelnemers gevonden', 'Pas de zoekopdracht of filters aan, of kies Wissen.')); return; }
    const scroll = node('div', undefined, 'session-scroll'); scroll.tabIndex = 0; scroll.setAttribute('role', 'region'); scroll.setAttribute('aria-label', 'Deelnemers; horizontaal scrollbaar');
    const table = node('table'); table.append(node('caption', 'Deelnemers en actuele toewijzingen', 'sr'));
    const head = node('thead'); const headers = node('tr');
    const all = node('input'); all.type = 'checkbox'; all.id = 'participant-select-all'; all.setAttribute('aria-label', 'Selecteer alle selecteerbare deelnemers in de huidige weergave');
    const eligible = rows.filter(selectable);
    const checked = eligible.filter(row => selection.selected.has(row.participationId)).length;
    all.disabled = !eligible.length; all.checked = !!eligible.length && checked === eligible.length; all.indeterminate = checked > 0 && checked < eligible.length;
    all.onchange = () => { scope.assertCurrent(); selection.visible(rows, all.checked); render(); document.querySelector('#participant-select-all')?.focus(); };
    const selectHead = node('th'); selectHead.scope = 'col'; selectHead.append(all); headers.append(selectHead);
    for (const label of ['Studentnummer', 'Naam', 'Herkansing', 'Huidige beoordelaar', 'Status / geldigheid', 'Actie']) { const th = node('th', label); th.scope = 'col'; headers.append(th); }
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
      const state = node('div'); state.append(node('span', row.enrollmentStatus === 'withdrawn' ? 'Uitgetekend' : row.activeAssignment ? 'Toegewezen' : 'Zonder toewijzing', `session-status ${row.enrollmentStatus === 'withdrawn' ? '' : row.activeAssignment ? 'partiallyAssigned' : 'notAssigned'}`), node('small', validityLabels[row.assignmentValidity] ?? 'Geldigheid onbekend'));
      cell(state);
      const details = node('button', 'Details'); details.type = 'button'; details.onclick = () => prepareAction(container, feedback, session, [row], 'details', scope); cell(details); body.append(tr);
    }
    table.append(head, body); scroll.append(table);
    results.replaceChildren(scroll, node('p', `${rows.length} van ${items.length} deelnemers · Tijden: Europe/Amsterdam`, 'session-footer'));
  }
  form.onsubmit = event => { event.preventDefault(); render(); };
  search.oninput = render; status.onchange = render; assessor.onchange = render;
  form.onreset = event => { event.preventDefault(); search.value = ''; status.value = ''; assessor.value = ''; render(); search.focus(); };
  render(); return container;
}
