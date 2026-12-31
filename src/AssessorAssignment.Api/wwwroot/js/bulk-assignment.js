import { failureLabels, proposalLabels } from './assignment-messages.js';
import { assignmentDialog, attemptLabel, restoreAssignmentFocus, studentLabel } from './assignment-dialog.js';
import { element as node, disclosure, lineIcon } from './components.js';
import { assignmentItems, assignmentScope, groupCandidates, reconcileProposal, openParticipation,
  remainingGroup, chooseAssessor, selectAssessor, resetProposal, reviewProposal } from './bulk-proposal.js';

function tableWithHeaders(labels) {
  const table = node('table');
  const head = table.createTHead().insertRow();
  for (const label of labels) {
    const header = node('th', label);
    header.scope = 'col';
    head.append(header);
  }
  return table;
}

function scopeSummary(participations, kind, snapshot) {
  const count = participations.length;
  const noun = count === 1 ? 'deelnemer' : 'deelnemers';
  const qualifier = { selection: ' geselecteerde', remaining: ' resterende', all: '' }[kind];
  let note;
  if (!snapshot.complete) note = 'Bestaande toewijzingen onbekend';
  else if (snapshot.retained === 1) note = '1 bestaande toewijzing blijft behouden';
  else if (snapshot.retained) note = `${snapshot.retained} bestaande toewijzingen blijven behouden`;
  const roster = disclosure(`${count}${qualifier} ${noun}`, 'participants', { className: 'bulk-roster', note });
  const list = node('ul');
  for (const { student, isResit } of participations) {
    const item = node('li');
    item.append(node('span', student?.studentNumber ?? 'Onbekend'),
      node('span', student ? [student.displayName, attemptLabel(isResit)].filter(Boolean).join(' · ') :
        'Studentgegevens ontbreken'));
    list.append(item);
  }
  roster.content.append(list);
  return roster.details;
}

export function openBulkAssignment({ client, context, session, participations, snapshot, onResult,
  trigger = document.activeElement, intended = new Map(), recoveryRevisions, scopeKind = 'selection' }) {
  if (document.querySelector('dialog[open]') || !participations.length ||
      participations.some(row => row.sessionId !== session.sessionId || !openParticipation(row))) return;
  const scope = context.capture();
  const controller = new AbortController();
  const signal = AbortSignal.any([controller.signal, scope.signal]);
  const original = participations.map(row => row.participationId);
  const count = participations.length;
  let showExisting = !snapshot.complete || snapshot.retained > 0;
  const { dialog, onConfirm, content: scrollArea, fields, status, cancel, confirm, conflict, accept, reviewed } = assignmentDialog({
    title: 'Beoordelaars toewijzen', titleId: 'bulk-assignment-title', session, inlineContext: true,
    confirmText: count === 1 ? '1 deelnemer toewijzen' : `${count} deelnemers toewijzen`,
  });
  dialog.classList.add('bulk-dialog');
  scrollArea.tabIndex = 0;
  scrollArea.setAttribute('role', 'region');
  scrollArea.setAttribute('aria-label', 'Deelnemers en verdeling');
  const controls = node('fieldset', undefined, 'bulk-controls');
  const legend = node('legend', 'Selecteer beoordelaars', 'sr');
  const headers = () => showExisting ? ['Beoordelaar', 'Bestaand', 'Nieuw', 'Totaal'] : ['Beoordelaar', 'Verdeling'];
  const assessorTable = tableWithHeaders(headers());
  assessorTable.className = 'bulk-table bulk-assessors';
  const assessorBody = assessorTable.createTBody();
  const reset = node('button', 'Opnieuw evenredig verdelen', 'bulk-reset');
  reset.type = 'button';
  controls.append(legend, assessorTable, reset);

  const progress = node('p', undefined, 'bulk-progress');
  progress.setAttribute('role', 'status');
  const { details, content: distributionContent } =
    disclosure('Verdeling bekijken en aanpassen', 'distribution', { className: 'bulk-details' });
  const tools = node('div', undefined, 'bulk-tools');
  const search = node('input');
  search.type = 'search';
  search.placeholder = 'Studentnummer of naam';
  search.setAttribute('aria-label', 'Zoek in individuele verdeling');
  tools.append(search);
  const participantTable = tableWithHeaders(['Studentnummer', 'Studentnaam', 'Voorgestelde beoordelaar']);
  participantTable.className = 'bulk-table bulk-participants';
  participantTable.setAttribute('aria-label', 'Individuele verdeling');
  const participantBody = participantTable.createTBody();
  distributionContent.append(tools, participantTable);
  fields.append(scopeSummary(participations, scopeKind, snapshot), controls, status, details);
  confirm.parentElement.prepend(progress);
  controls.hidden = details.hidden = true;
  status.textContent = 'Beoordelaars laden…';

  let request, ready = false;
  const counters = new Map(), choices = new Map();
  let state = { snapshot, participations, selected: new Set(), manual: new Map(), quantities: new Map() };
  let assessors, busy = false, submitted = false;
  const close = () => { if (dialog.open) dialog.close(); };
  dialog.addEventListener('cancel', event => { if (busy) event.preventDefault(); });
  dialog.addEventListener('close', () => {
    controller.abort();
    scope.signal.removeEventListener('abort', close);
    dialog.remove();
    if (!scope.signal.aborted) restoreAssignmentFocus(trigger);
  }, { once: true });
  scope.signal.addEventListener('abort', close, { once: true });
  cancel.onclick = close;

  function updateCounts() {
    const { snapshot, selected, manual, quantities, blocked, warnings } = state;
    const count = state.participations.length;
    const reviewRequired = !!blocked || !!warnings.length;
    const { counts, valid, missing, adjustment } = reviewProposal(state, session.sessionId);
    for (const [id, counter] of counters) {
      const { row, current, quantity, unselected, value, total, minus, plus } = counter;
      const existing = snapshot.existing.get(id) ?? 0;
      const newlyAssigned = counts.get(id) ?? 0;
      const chosen = selected.has(id);
      quantity.hidden = !chosen;
      unselected.hidden = chosen;
      value.textContent = newlyAssigned;
      if (showExisting) {
        current.textContent = snapshot.complete ? existing : '—';
        total.textContent = snapshot.complete && chosen ? existing + newlyAssigned : '—';
      }
      row.classList.toggle('is-selected', chosen);
      for (const [button, step] of [[minus, -1], [plus, 1]]) {
        counter[step] = adjustment(id, step);
        button.disabled = !counter[step];
        const reason = button.disabled ? 'Geen geldige verplaatsing met de huidige keuzes.' : '';
        button.title = reason || button.getAttribute('aria-label');
        button.setAttribute('aria-description', reason);
      }
    }
    if (valid) progress.textContent = '';
    else if (!selected.size && assessors.size && !reviewRequired) progress.textContent = 'Selecteer minstens één beoordelaar.';
    else if (missing && count === 1) progress.textContent = 'Deze deelnemer heeft nog geen beoordelaar.';
    else if (missing === 1) progress.textContent = `1 van ${count} deelnemers heeft nog geen beoordelaar.`;
    else if (missing) progress.textContent = `${missing} van ${count} deelnemers hebben nog geen beoordelaar.`;
    else progress.textContent = 'Controleer de gegevens van de voorgestelde verdeling.';
    details.hidden = details.inert || (!selected.size && !reviewRequired);
    if (details.hidden) details.open = false;
    reset.hidden = reset.disabled = !manual.size && !quantities.size;
    confirm.disabled = submitted || !ready || !reviewed() || !valid;
  }

  function syncChoice(id, choice) {
    choice.value = state.proposal.get(id) ?? '';
    choice.title = choice.selectedOptions[0].text;
  }

  function showProposal(next) {
    state = next;
    updateCounts();
    for (const [id, choice] of choices) syncChoice(id, choice);
  }

  function renderParticipants() {
    const { participations, candidates, selected } = state;
    participantBody.replaceChildren();
    choices.clear();
    const query = search.value.trim().toLowerCase();
    for (const row of participations) {
      const number = row.student?.studentNumber ?? 'Onbekend';
      const name = row.student?.displayName ?? 'Studentgegevens ontbreken';
      if (query && ![number, name].some(value => value.toLowerCase().includes(query))) continue;
      const id = row.participationId;
      const entry = candidates.get(id);
      const tr = participantBody.insertRow();
      tr.insertCell().textContent = number;
      tr.insertCell().textContent = row.student ? [name, attemptLabel(row.isResit)].filter(Boolean).join(' · ') : name;
      const cell = tr.insertCell();
      if (!entry.ids.size) {
        cell.textContent = failureLabels[entry.unavailableReason] || 'Geen bevoegde beoordelaar beschikbaar.';
        continue;
      }
      const choice = node('select');
      choice.setAttribute('aria-label', `Voorgestelde beoordelaar voor ${studentLabel(row.student, row.isResit)}`);
      choice.append(new Option('Geen beoordelaar gekozen', ''));
      choice.options[0].disabled = true;
      for (const [assessorId, label] of assessors) {
        if (selected.has(assessorId) && entry.ids.has(assessorId)) choice.append(new Option(label, assessorId));
      }
      syncChoice(id, choice);
      choice.disabled = choice.options.length <= 1;
      choice.onchange = () => {
        const change = chooseAssessor(state, id, choice.value);
        if (change.error) {
          syncChoice(id, choice);
          if (change.error === 'choiceConflict') progress.textContent = proposalLabels[change.error];
          return;
        }
        showProposal(change.next);
      };
      choices.set(id, choice);
      cell.append(choice);
    }
    if (!participantBody.rows.length) {
      const cell = participantBody.insertRow().insertCell();
      cell.colSpan = 3;
      cell.textContent = 'Geen deelnemers gevonden.';
    }
  }

  function changeSelection(id, checked) {
    const change = selectAssessor(state, id, checked);
    if (change.error) {
      progress.textContent = proposalLabels[change.error];
      return false;
    }
    if (change.releasesManual && !window.confirm('Deze keuze verwijdert handmatige toewijzingen. Doorgaan?')) return false;
    choices.clear();
    const scrollTop = scrollArea.scrollTop;
    showProposal(change.next);
    if (details.open) renderParticipants();
    scrollArea.scrollTop = scrollTop;
    if (change.releasesQuantity && !progress.textContent) progress.textContent = `Het ingestelde aantal voor ${assessors.get(id)} is losgelaten.`;
    return true;
  }

  search.oninput = renderParticipants;
  details.ontoggle = () => { if (details.open && state.candidates) renderParticipants(); };
  reset.onclick = () => {
    if (!window.confirm('Handmatige keuzes wissen en opnieuw evenredig verdelen?')) return;
    showProposal(resetProposal(state));
    controls.querySelector('input:checked')?.focus();
  };
  document.body.append(dialog);
  dialog.showModal();
  cancel.focus();

  function renderAssessors() {
    counters.clear();
    assessorBody.replaceChildren();
    assessorTable.tHead.replaceWith(tableWithHeaders(headers()).tHead);
    for (const [id, name] of assessors) {
      const row = assessorBody.insertRow();
      const label = node('label');
      const check = node('input');
      check.type = 'checkbox';
      check.value = id;
      check.checked = state.selected.has(id);
      label.append(check, node('span', name));
      row.insertCell().append(label);
      const current = showExisting ? row.insertCell() : null;
      const added = row.insertCell();
      const total = showExisting ? row.insertCell() : null;
      const quantity = node('span', undefined, 'bulk-quantity');
      const value = node('span', undefined, 'bulk-quantity-value');
      const unselected = node('span', '—');
      const minus = node('button', undefined, 'bulk-decrease');
      const plus = node('button', undefined, 'bulk-increase');
      quantity.append(minus, value, plus);
      added.append(unselected, quantity);
      const counter = { row, current, quantity, unselected, value, total, minus, plus };
      counters.set(id, counter);
      for (const [button, other, step, action, path] of [
        [minus, plus, -1, 'Minder', 'M5 12h14'],
        [plus, minus, 1, 'Meer', 'M5 12h14M12 5v14'],
      ]) {
        button.type = 'button';
        button.setAttribute('aria-label', `${action} nieuwe deelnemers voor ${name}`);
        button.append(lineIcon(path));
        button.onclick = () => {
          const adjust = counter[step];
          if (!adjust || submitted) return;
          const hadFocus = document.activeElement === button;
          showProposal(adjust());
          if (hadFocus && button.disabled) (other.disabled ? check : other).focus({ preventScroll: true });
        };
      }
      row.onclick = event => {
        if (check.disabled || controls.disabled || event.target.closest('label, input, button')) return;
        check.focus({ preventScroll: true });
        check.click();
      };
      check.onchange = () => {
        if (!changeSelection(id, check.checked)) check.checked = state.selected.has(id);
      };
    }
    controls.hidden = !assessors.size;
  }

  accept.onchange = updateCounts;
  // A hint can arrive while the first candidate read is still in flight.
  // Never enable a stale submission while the roster is being re-read.
  dialog.awaitRoster = pending => {
    request?.abort();
    ready = false;
    confirm.disabled = true;
    pending.catch(() => {
      if (!signal.aborted) status.textContent = 'Deelnemers verversen mislukt. Controleer de actuele gegevens voordat u bevestigt.';
    });
  };
  dialog.refreshLive = refresh;
  refresh();

  // An incomplete roster can prevent reloading candidates. Redact the old
  // summary and distribution immediately, keeping manual choices for recovery.
  function redactMissingProfiles(items, next) {
    const current = new Map(items.map(row => [row.participationId, row]));
    const visible = state.participations.map(({ participationId }) => current.get(participationId) ?? { participationId });
    if (visible.every(row => row.student)) return;
    const previous = fields.firstElementChild;
    const summary = scopeSummary(visible, scopeKind, next);
    summary.open = previous.open;
    if ([previous, controls, details].some(part => part.contains(document.activeElement))) cancel.focus();
    // A delayed candidate response must not let an old proposal redraw hidden names.
    controls.disabled = details.inert = true;
    state = { ...state, participations: state.participations.map((row, i) => visible[i].student ? row : { ...row, student: null }) };
    previous.replaceWith(summary);
    details.open = false;
    details.hidden = true;
    participantBody.replaceChildren();
    choices.clear();
  }

  async function refresh(data) {
    if (submitted || signal.aborted) return;
    request?.abort();
    request = new AbortController();
    const readSignal = AbortSignal.any([signal, request.signal]);
    ready = false;
    confirm.disabled = true;
    try {
      const nextSession = data?.session ?? session;
      if (nextSession.sessionId !== session.sessionId || (data && data.totalCount !== data.items.length))
        throw new Error('Ongeldige deelnemerslijst.');
      const next = data ? assignmentScope(nextSession, data.items, scope.user) : state.snapshot;
      if (data) redactMissingProfiles(data.items, next);
      if (!next.complete) throw new Error(proposalLabels.unknownWorkload);
      const rows = remainingGroup(original, next, recoveryRevisions);
      const group = await client.getSessionCandidates(session.sessionId, 'assign', { signal: readSignal });
      if (readSignal.aborted || submitted) return;
      const loaded = groupCandidates(group, rows, next);
      if (loaded.error) throw new Error(proposalLabels[loaded.error]);
      dialog.updateSession(nextSession);
      applySnapshot(next, rows, loaded);
    } catch (error) {
      if (readSignal.aborted || submitted) return;
      controls.disabled = details.inert = true;
      status.textContent = 'Beoordelaars laden mislukt. ' + error.message;
      if (data && (!error.status || error.status >= 500)) throw error;
    }
  }

  function applySnapshot(next, rows, loaded) {
    state = reconcileProposal(state, next, rows, loaded, intended);
    const { warnings, blocked } = state;
    const focused = document.activeElement;
    const focusedChoice = [...choices].find(([, element]) => element === focused)?.[0];
    const focusedAssessor = focused.closest('tr')?.querySelector('input')?.value;
    const scrollTop = scrollArea.scrollTop;
    const summaryFocused = fields.firstElementChild.contains(focused);
    const expanded = fields.firstElementChild.open;
    const count = rows.length;
    showExisting = !!next.retained;
    fields.firstElementChild.replaceWith(scopeSummary(rows, scopeKind, next));
    fields.firstElementChild.open = expanded;
    confirm.textContent = count === 1 ? '1 deelnemer toewijzen' : count + ' deelnemers toewijzen';
    assessors = new Map([...loaded.assessors].sort(([a, x], [b, y]) =>
      x.localeCompare(y, 'nl') || a.localeCompare(b)));
    if (warnings.length) conflict(warnings.map(code => proposalLabels[code]).join(' '));
    status.textContent = !count ? 'Geen open deelnames meer in deze groep.' :
      blocked ? 'Voor ' + blocked + ' van de ' + count + ' deelnemers is geen beoordelaar beschikbaar.' : '';
    controls.disabled = details.inert = false;
    ready = true;
    choices.clear();
    renderAssessors();
    updateCounts();
    if (details.open) renderParticipants();
    else participantBody.replaceChildren();
    const counter = counters.get(focusedAssessor);
    const target = choices.get(focusedChoice) ?? (counter && (
      focused.classList.contains('bulk-increase') ? counter.plus :
      focused.classList.contains('bulk-decrease') ? counter.minus : counter.row.querySelector('input')));
    if (summaryFocused) fields.firstElementChild.querySelector('summary').focus({ preventScroll: true });
    else target?.focus({ preventScroll: true });
    if (!warnings.length) scrollArea.scrollTop = scrollTop;
  }

  onConfirm(async () => {
    if (!dialog.open || signal.aborted || submitted || !ready || !reviewed() || confirm.disabled) return;
    const { participations, proposal, candidates, selected } = state;
    const items = assignmentItems(participations, proposal, candidates, selected, session.sessionId);
    if (!items) return;
    dialog.dataset.submitted = 'true';
    submitted = busy = confirm.disabled = cancel.disabled = true;
    controls.disabled = accept.disabled = true;
    details.inert = true;
    status.textContent = 'Toewijzingen registreren…';
    const attempts = new Map(participations.map(row => [row.participationId, row.isResit]));
    const command = { kind: 'assign', bulk: true, items, attempts,
      assessors: items.map(item => ({ next: assessors.get(item.assessorId) })) };
    let result, message;
    try {
      result = await client.assign(items);
      scope.assertCurrent();
    } catch (error) {
      if (signal.aborted) return;
      message = `Uitkomst niet bevestigd. ${error.message} Controleer de actuele toewijzingen voordat u verdergaat.`;
    }
    try {
      const refreshed = await onResult(result, message, command);
      scope.assertCurrent();
      close();
      refreshed?.focus();
    } catch {
      if (signal.aborted) return;
      status.textContent = 'Verversen mislukt. Herlaad de pagina om de actuele toewijzingen te controleren.';
      cancel.disabled = false;
      cancel.textContent = 'Sluiten';
      busy = false;
    }
  });
}
