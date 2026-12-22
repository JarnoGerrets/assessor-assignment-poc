import { assignmentDialog } from './assignment-dialog.js';
import { countAssignments, distribute } from './distribute.js';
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

export function openBulkAssignment({ client, context, session, participations, snapshot, onResult,
  trigger = document.activeElement, intended = new Map() }) {
  if (document.querySelector('dialog[open]')) return;
  const scope = context.capture();
  const controller = new AbortController();
  const signal = AbortSignal.any([controller.signal, scope.signal]);
  const count = participations.length;
  const { dialog, form, fields, status, cancel, confirm } = assignmentDialog({
    title: 'Beoordelaars toewijzen', titleId: 'bulk-assignment-title', session,
    confirmText: count === 1 ? '1 deelnemer toewijzen' : `${count} deelnemers toewijzen`,
  });
  dialog.classList.add('bulk-dialog');
  const summary = node('div', undefined, 'bulk-scope');
  summary.append(node('strong', count === 1 ? '1 deelnemer zonder beoordelaar' : `${count} deelnemers zonder beoordelaar`),
    node('p', snapshot.complete ? snapshot.retained === 1 ? '1 bestaande toewijzing blijft behouden.' :
      `${snapshot.retained} bestaande toewijzingen blijven behouden.` : 'Het aantal bestaande toewijzingen is onbekend.', 'hint'));
  const controls = node('fieldset', undefined, 'bulk-controls');
  const legend = node('legend', 'Selecteer beoordelaars');
  const assessorList = node('div', undefined, 'bulk-scroll bulk-assessors');
  const assessorTable = tableWithHeaders(['Beoordelaar', 'Bestaand', 'Nieuw', 'Totaal']);
  const assessorBody = assessorTable.createTBody();
  assessorList.append(assessorTable);
  const balance = node('input');
  balance.type = 'checkbox';
  balance.checked = snapshot.complete;
  balance.disabled = !snapshot.complete;
  const balanceLabel = node('label', undefined, 'bulk-balance');
  balanceLabel.append(balance, 'Houd rekening met bestaande toewijzingen');
  controls.append(legend, assessorList, balanceLabel);

  const progress = node('p', undefined, 'bulk-progress');
  progress.setAttribute('role', 'status');
  const details = node('details', undefined, 'bulk-details');
  const tools = node('div', undefined, 'bulk-tools');
  const search = node('input');
  search.type = 'search';
  search.placeholder = 'Studentnummer of naam';
  search.setAttribute('aria-label', 'Zoek in individuele verdeling');
  const reset = node('button', 'Opnieuw evenredig verdelen');
  reset.type = 'button';
  tools.append(search, reset);
  const list = node('div', undefined, 'bulk-scroll bulk-participants');
  list.tabIndex = 0;
  list.setAttribute('role', 'region');
  list.setAttribute('aria-label', 'Individuele verdeling');
  const participantTable = tableWithHeaders(['Studentnummer', 'Studentnaam', 'Voorgestelde beoordelaar']);
  const participantBody = participantTable.createTBody();
  list.append(participantTable);
  details.append(node('summary', 'Individuele verdeling bekijken en aanpassen'), tools, list);
  fields.append(summary, controls, status, details);
  confirm.parentElement.prepend(progress);
  controls.hidden = details.hidden = true;
  status.textContent = 'Beoordelaars laden…';

  const selected = new Set(), manual = new Map(), counters = new Map();
  let candidates, assessors, eligibility, proposal = new Map(), busy = false, submitted = false;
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
    for (const [id, { row, current, added, total }] of counters) {
      const existing = snapshot.existing.get(id) ?? 0;
      const newlyAssigned = counts.get(id) ?? 0;
      current.textContent = snapshot.complete ? existing : '—';
      added.textContent = selected.has(id) ? newlyAssigned : '—';
      total.textContent = snapshot.complete && selected.has(id) ? existing + newlyAssigned : '—';
      row.classList.toggle('is-selected', selected.has(id));
    }
    progress.textContent = `${proposal.size} van ${count} deelnemers verdeeld`;
    reset.disabled = !manual.size;
    confirm.disabled = submitted || !assignmentItems(participations, proposal, candidates, selected, session.sessionId);
  }

  function renderParticipants() {
    participantBody.replaceChildren();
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
      choice.value = proposal.get(id) ?? '';
      choice.title = choice.selectedOptions[0].text;
      choice.disabled = choice.options.length <= 1;
      choice.onchange = () => {
        choice.title = choice.selectedOptions[0].text;
        manual.set(id, choice.value);
        proposal.set(id, choice.value);
        updateCounts();
      };
      cell.append(choice);
    }
    if (!participantBody.rows.length) {
      const cell = participantBody.insertRow().insertCell();
      cell.colSpan = 3;
      cell.textContent = 'Geen deelnemers gevonden.';
    }
  }

  function recalculate() {
    proposal = distribute(eligibility, selected, balance.checked ? snapshot.existing : undefined, manual);
    updateCounts();
    if (details.open) renderParticipants();
  }
  search.oninput = renderParticipants;
  details.ontoggle = () => { if (details.open && candidates) renderParticipants(); };
  balance.onchange = recalculate;
  reset.onclick = () => {
    if (!window.confirm('Handmatige keuzes wissen en opnieuw evenredig verdelen?')) return;
    manual.clear();
    recalculate();
    details.querySelector('summary').focus();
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
      counters.set(id, { row, current: row.insertCell(), added: row.insertCell(), total: row.insertCell() });
      check.onchange = () => {
        if (check.checked) selected.add(id);
        else {
          const affected = [...manual].filter(([, assessor]) => assessor === id);
          if (affected.length && !window.confirm('Deze keuze verwijdert handmatige toewijzingen. Doorgaan?')) {
            check.checked = true;
            return;
          }
          for (const [participationId] of affected) manual.delete(participationId);
          selected.delete(id);
        }
        recalculate();
      };
    }
    controls.hidden = !assessors.size;
    details.hidden = false;
    const blocked = [...candidates.values()].filter(entry => !entry.ids.size).length;
    status.textContent = blocked ? `Voor ${blocked} van de ${count} deelnemers is geen beoordelaar beschikbaar.` : '';
    if ([...intended].some(([id, assessor]) => !eligibility.get(id)?.has(assessor))) {
      status.textContent += `${status.textContent ? ' ' : ''} Een eerdere keuze is niet meer beschikbaar. Controleer de nieuwe verdeling.`;
      details.open = true;
    }
    recalculate();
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
