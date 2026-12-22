import { assignmentDialog } from './assignment-dialog.js';
import { disclosure, lineIcon } from './components.js';
import { countAssignments, distribute, keepQuantities, proposalTransfers } from './distribute.js';
import { failureLabels } from './results.js';

const node = (tag, text, className) => {
  const element = document.createElement(tag);
  if (text) element.textContent = text;
  if (className) element.className = className;
  return element;
};

const validRevision = value => (Number.isSafeInteger(value) && value >= 0) ||
  (typeof value === 'bigint' && value >= 0n && value <= 9223372036854775807n);
const openParticipation = row => row.enrollmentStatus === 'enrolled' && row.activeAssignment === null &&
  row.assignmentValidity === 'notAssigned' && row.availableActions?.includes('assign');

export function assignmentScope(session, rows, user) {
  const active = rows.filter(row => row.activeAssignment);
  const enrolled = rows.filter(row => row.enrollmentStatus === 'enrolled');
  const complete = session.sourceInformation === 'complete' && !!user?.domain?.domainId &&
    session.domain?.domainId === user.domain.domainId && session.enrolledParticipantCount === enrolled.length &&
    session.validAssignmentCount === enrolled.filter(row => row.assignmentValidity === 'valid').length &&
    rows.every(row => row.sessionId === session.sessionId && row.student &&
      ['enrolled', 'withdrawn'].includes(row.enrollmentStatus) && Array.isArray(row.availableActions) &&
      (row.activeAssignment === null ? row.assignmentValidity === 'notAssigned' :
        row.activeAssignment?.assessor?.assessorId && ['valid', 'invalid'].includes(row.assignmentValidity)));
  return {
    complete,
    remaining: complete ? rows.filter(openParticipation) : [],
    retained: complete ? active.length : null,
    existing: countAssignments(new Map(active.map(row =>
      [row.participationId, row.activeAssignment.assessor?.assessorId]))),
  };
}

export function assignmentItems(rows, proposal, candidates, selected, sessionId) {
  const ids = new Set(rows.map(row => row.participationId?.toLowerCase()));
  if (!ids.size || ids.has(undefined) || ids.has('') || ids.size !== rows.length || proposal.size !== rows.length) return null;
  const items = [];
  for (const row of rows) {
    const { participationId } = row;
    const assessorId = proposal.get(participationId);
    const entry = candidates.get(participationId);
    if (row.sessionId !== sessionId || !openParticipation(row) || !selected.has(assessorId) ||
        !entry?.ids.has(assessorId) || !validRevision(entry.revision)) return null;
    items.push({ participationId, assessorId, expectedRevision: entry.revision });
  }
  return items;
}

async function loadCandidates(client, rows, signal) {
  const candidates = new Map(), assessors = new Map();
  for (let offset = 0; offset < rows.length; offset += 8) {
    signal.throwIfAborted();
    const batch = rows.slice(offset, offset + 8);
    const responses = await Promise.all(batch.map(row => client.getCandidates(row.participationId, 'assign', { signal })));
    for (const [index, response] of responses.entries()) {
      const { participationId } = batch[index];
      if (response.participationId !== participationId || response.purpose !== 'assign' ||
          !Array.isArray(response.items) || response.totalCount !== response.items.length ||
          !validRevision(response.currentRevision) ||
          !response.items.every(item => item.assessorId && item.displayName)) {
        throw new Error('De kandidatenlijst is onvolledig. Ververs de deelnemerslijst.');
      }
      const blocked = response.unavailableReason || response.activeAssignmentId !== null;
      const ids = new Set();
      if (!blocked) for (const item of response.items) {
        assessors.set(item.assessorId, item.displayName);
        ids.add(item.assessorId);
      }
      const reason = blocked ? failureLabels[response.unavailableReason] ||
        'Deze deelname is gewijzigd. Ververs de deelnemerslijst.' : 'Geen bevoegde beoordelaar beschikbaar.';
      candidates.set(participationId, { ids, revision: response.currentRevision, reason });
    }
  }
  return { candidates, assessors };
}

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
  for (const { student } of participations) {
    const item = node('li');
    item.append(node('span', student?.studentNumber ?? 'Onbekend'),
      node('span', student?.displayName ?? 'Studentgegevens ontbreken'));
    list.append(item);
  }
  roster.content.append(list);
  return roster.details;
}

export function openBulkAssignment({ client, context, session, participations, snapshot, onResult,
  trigger = document.activeElement, intended = new Map(), scopeKind = 'selection' }) {
  if (document.querySelector('dialog[open]')) return;
  const scope = context.capture();
  const controller = new AbortController();
  const signal = AbortSignal.any([controller.signal, scope.signal]);
  const count = participations.length;
  const showExisting = !snapshot.complete || snapshot.retained > 0;
  const { dialog, form, content: scrollArea, fields, status, cancel, confirm } = assignmentDialog({
    title: 'Beoordelaars toewijzen', titleId: 'bulk-assignment-title', session, inlineContext: true,
    confirmText: count === 1 ? '1 deelnemer toewijzen' : `${count} deelnemers toewijzen`,
  });
  dialog.classList.add('bulk-dialog');
  scrollArea.tabIndex = 0;
  scrollArea.setAttribute('role', 'region');
  scrollArea.setAttribute('aria-label', 'Deelnemers en verdeling');
  const controls = node('fieldset', undefined, 'bulk-controls');
  const legend = node('legend', 'Selecteer beoordelaars', 'sr');
  const assessorTable = tableWithHeaders(showExisting ? ['Beoordelaar', 'Bestaand', 'Nieuw', 'Totaal'] : ['Beoordelaar', 'Verdeling']);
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

  const counters = new Map(), choices = new Map();
  let selected = new Set(), manual = new Map(), quantities = new Map();
  let candidates, assessors, eligibility, reviewRequired, proposal = new Map(), busy = false, submitted = false;
  const close = () => { if (dialog.open) dialog.close(); };
  dialog.addEventListener('cancel', event => { if (busy) event.preventDefault(); });
  dialog.addEventListener('close', () => {
    controller.abort();
    scope.signal.removeEventListener('abort', close);
    dialog.remove();
    if (!scope.signal.aborted && trigger?.isConnected) trigger.focus();
  }, { once: true });
  scope.signal.addEventListener('abort', close, { once: true });
  cancel.onclick = close;

  function updateCounts() {
    const counts = countAssignments(proposal);
    const valid = !!assignmentItems(participations, proposal, candidates, selected, session.sessionId);
    const transfer = valid && proposalTransfers(proposal, eligibility, selected, snapshot.existing, manual);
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
        counter[step] = transfer && chosen ? transfer(id, step, other => !quantities.has(other)) : null;
        button.disabled = !counter[step];
        const reason = button.disabled ? 'Geen geldige verplaatsing met de huidige keuzes.' : '';
        button.title = reason || button.getAttribute('aria-label');
        button.setAttribute('aria-description', reason);
      }
    }
    const missing = count - proposal.size;
    if (valid) progress.textContent = '';
    else if (!selected.size && assessors.size && !reviewRequired) progress.textContent = 'Selecteer minstens één beoordelaar.';
    else if (missing && count === 1) progress.textContent = 'Deze deelnemer heeft nog geen beoordelaar.';
    else if (missing === 1) progress.textContent = `1 van ${count} deelnemers heeft nog geen beoordelaar.`;
    else if (missing) progress.textContent = `${missing} van ${count} deelnemers hebben nog geen beoordelaar.`;
    else progress.textContent = 'Controleer de gegevens van de voorgestelde verdeling.';
    details.hidden = !selected.size && !reviewRequired;
    if (details.hidden) details.open = false;
    reset.hidden = reset.disabled = !manual.size && !quantities.size;
    confirm.disabled = submitted || !valid;
  }

  function syncChoice(id, choice) {
    choice.value = proposal.get(id) ?? '';
    choice.title = choice.selectedOptions[0].text;
  }

  function showProposal(next) {
    proposal = next;
    updateCounts();
    for (const [id, choice] of choices) syncChoice(id, choice);
  }

  function renderParticipants() {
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
      tr.insertCell().textContent = name;
      const cell = tr.insertCell();
      if (!entry.ids.size) {
        cell.textContent = entry.reason;
        continue;
      }
      const choice = node('select');
      choice.setAttribute('aria-label', `Voorgestelde beoordelaar voor ${name} (${number})`);
      choice.append(new Option('Geen beoordelaar gekozen', ''));
      choice.options[0].disabled = true;
      for (const [assessorId, label] of assessors) {
        if (selected.has(assessorId) && entry.ids.has(assessorId)) choice.append(new Option(label, assessorId));
      }
      syncChoice(id, choice);
      choice.disabled = choice.options.length <= 1;
      choice.onchange = () => {
        const assessor = choice.value;
        if (!selected.has(assessor) || !entry.ids.has(assessor)) {
          syncChoice(id, choice);
          return;
        }
        const nextManual = new Map(manual).set(id, assessor);
        const next = new Map(proposal).set(id, assessor);
        const adjusted = keepQuantities(next, eligibility, selected, snapshot.existing, nextManual, quantities);
        if (!adjusted) {
          syncChoice(id, choice);
          progress.textContent = 'Deze keuze past niet bij de handmatig ingestelde aantallen.';
          return;
        }
        manual = nextManual;
        showProposal(adjusted);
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
    const nextSelected = new Set(selected);
    const nextManual = new Map(manual);
    const nextQuantities = new Map(quantities);
    if (checked) nextSelected.add(id);
    else {
      nextSelected.delete(id);
      nextQuantities.delete(id);
      for (const [participant, assessor] of manual) if (assessor === id) nextManual.delete(participant);
    }
    const automatic = distribute(eligibility, nextSelected, snapshot.existing, nextManual);
    const adjusted = keepQuantities(automatic, eligibility, nextSelected, snapshot.existing, nextManual, nextQuantities);
    if (!adjusted) {
      progress.textContent = 'Deze selectie past niet bij de eerder ingestelde aantallen.';
      return false;
    }
    if (nextManual.size < manual.size && !window.confirm('Deze keuze verwijdert handmatige toewijzingen. Doorgaan?')) return false;
    const removedQuantity = quantities.has(id) && !checked;
    selected = nextSelected;
    manual = nextManual;
    quantities = nextQuantities;
    choices.clear();
    const scrollTop = scrollArea.scrollTop;
    showProposal(adjusted);
    if (details.open) renderParticipants();
    scrollArea.scrollTop = scrollTop;
    if (removedQuantity && !progress.textContent) progress.textContent = `Het ingestelde aantal voor ${assessors.get(id)} is losgelaten.`;
    return true;
  }

  search.oninput = renderParticipants;
  details.ontoggle = () => { if (details.open && candidates) renderParticipants(); };
  reset.onclick = () => {
    if (!window.confirm('Handmatige keuzes wissen en opnieuw evenredig verdelen?')) return;
    manual.clear();
    quantities.clear();
    showProposal(distribute(eligibility, selected, snapshot.existing));
    controls.querySelector('input:checked')?.focus();
  };
  document.body.append(dialog);
  dialog.showModal();
  cancel.focus();

  loadCandidates(client, participations, signal).then(loaded => {
    signal.throwIfAborted();
    candidates = loaded.candidates;
    assessors = new Map([...loaded.assessors].sort(([a, x], [b, y]) =>
      x.localeCompare(y, 'nl') || a.localeCompare(b)));
    eligibility = new Map([...candidates].map(([id, entry]) => [id, entry.ids]));
    for (const [id, assessor] of intended) {
      if (!eligibility.get(id)?.has(assessor)) continue;
      selected.add(assessor);
      manual.set(id, assessor);
    }
    for (const [id, name] of assessors) {
      const row = assessorBody.insertRow();
      const label = node('label');
      const check = node('input');
      check.type = 'checkbox';
      check.checked = selected.has(id);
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
          const moves = counter[step];
          if (!moves || submitted) return;
          const hadFocus = document.activeElement === button;
          quantities.set(id, (countAssignments(proposal).get(id) ?? 0) + step);
          showProposal(new Map([...proposal, ...moves]));
          if (hadFocus && button.disabled) (other.disabled ? check : other).focus({ preventScroll: true });
        };
      }
      row.onclick = event => {
        if (check.disabled || controls.disabled || event.target.closest('label, input, button')) return;
        check.focus({ preventScroll: true });
        check.click();
      };
      check.onchange = () => {
        if (!changeSelection(id, check.checked)) check.checked = selected.has(id);
      };
    }
    controls.hidden = !assessors.size;
    const blocked = [...candidates.values()].filter(entry => !entry.ids.size).length;
    const changed = [...intended].some(([id, assessor]) => !eligibility.get(id)?.has(assessor));
    reviewRequired = !!blocked || changed;
    status.textContent = blocked ? `Voor ${blocked} van de ${count} deelnemers is geen beoordelaar beschikbaar.` : '';
    if (changed) {
      status.textContent += `${status.textContent ? ' ' : ''} Een eerdere keuze is niet meer beschikbaar. Controleer de nieuwe verdeling.`;
      details.open = true;
    }
    showProposal(distribute(eligibility, selected, snapshot.existing, manual));
  }).catch(error => {
    if (!signal.aborted) status.textContent = `Beoordelaars laden mislukt. ${error.message}`;
  });

  form.onsubmit = async event => {
    event.preventDefault();
    if (submitted || confirm.disabled || signal.aborted) return;
    const items = assignmentItems(participations, proposal, candidates, selected, session.sessionId);
    if (!items) return;
    submitted = busy = confirm.disabled = cancel.disabled = true;
    controls.disabled = true;
    details.inert = true;
    status.textContent = 'Toewijzingen registreren…';
    const command = { kind: 'assign', bulk: true, items, assessors: items.map(item => ({ next: assessors.get(item.assessorId) })) };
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
  };
}
