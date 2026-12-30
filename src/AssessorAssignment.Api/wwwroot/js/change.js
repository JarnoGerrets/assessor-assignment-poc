import { element } from './components.js';
import { failureLabels, proposalLabels } from './assignment-messages.js';
import { assignmentDialog, assignmentPerson, sameCandidates, studentLabel } from './assignment-dialog.js';

const labels = {
  replace: 'Beoordelaar vervangen',
  correct: 'Toewijzing corrigeren',
  terminate: 'Toewijzing beëindigen',
};
const changeTypes = {
  replace: ['Vervanging', 'De toewijzing klopte, maar de situatie is veranderd.'],
  correct: ['Correctie', 'De oorspronkelijke toewijzing was onjuist.'],
};

export const missingStudentProfile = 'Beëindigen kan niet zolang het studentprofiel ontbreekt. Laad de pagina opnieuw om de gegevens te controleren.';

export function changeAvailability(rows, kind) {
  if (kind === 'change') {
    const reasons = Object.keys(changeTypes).map(type => changeAvailability(rows, type));
    if (reasons.some(reason => !reason)) return '';
    return reasons[0] === reasons[1] ? reasons[0] : 'Beoordelaar wijzigen is voor deze selectie niet beschikbaar.';
  }
  if (!Object.hasOwn(labels, kind)) return 'Onbekende actie.';
  if (!rows.length) return 'Selecteer eerst deelnemers.';
  if (kind === 'terminate' && rows.some(row => row.activeAssignment && !row.student)) return missingStudentProfile;
  if (rows.some(row => !row.activeAssignment?.assignmentId)) return 'Kies voor wijzigen of beëindigen deelnemers met een beoordelaar.';
  if (kind !== 'terminate' && rows.some(row => row.enrollmentStatus !== 'enrolled')) return 'Vervangen of corrigeren kan alleen bij ingetekende studenten.';
  if (rows.some(row => !row.availableActions?.includes(kind))) {
    return `${labels[kind]} is voor deze selectie niet beschikbaar.`;
  }
  return '';
}

function eligibleCandidates(participation, snapshot, kind) {
  if (snapshot?.participationId !== participation.participationId || snapshot.purpose !== kind ||
      !Array.isArray(snapshot.items) || snapshot.totalCount !== snapshot.items.length) {
    throw new Error(proposalLabels.invalidCandidates);
  }
  if (snapshot.activeAssignmentId !== participation.activeAssignment.assignmentId || snapshot.currentRevision !== participation.revision) {
    throw new Error('De deelname of huidige toewijzing is gewijzigd. Open de deelnemerslijst of details opnieuw om de actuele gegevens te bekijken.');
  }
  if (snapshot.unavailableReason) {
    throw new Error(failureLabels[snapshot.unavailableReason] ?? 'Er zijn geen kandidaten beschikbaar voor deze deelname.');
  }
  return snapshot.items.filter(candidate => candidate.assessorId !== participation.activeAssignment.assessor?.assessorId);
}

export async function loadChangeCandidates(client, selection, purpose, signal) {
  const [first] = selection;
  if (selection.length === 1) {
    try {
      const snapshot = await client.getCandidates(first.participationId, purpose, { signal });
      return eligibleCandidates(first, snapshot, purpose);
    } catch (error) {
      throw new Error(`${studentLabel(first.student, first.isResit)}. ${error.message}`);
    }
  }

  const group = await client.getSessionCandidates(first.sessionId, purpose, { signal });
  if (!Array.isArray(group?.items) || group.totalCount !== group.items.length) throw new Error(proposalLabels.invalidCandidates);
  const byId = new Map(group.items.map(snapshot => [snapshot?.participationId, snapshot]));
  if (byId.size !== group.items.length || byId.has(undefined)) throw new Error(proposalLabels.invalidCandidates);

  // Only the explicit selection participates in the intersection, regardless of response order.
  const lists = selection.map(row => {
    try {
      return eligibleCandidates(row, byId.get(row.participationId), purpose);
    } catch (error) {
      throw new Error(`${studentLabel(row.student, row.isResit)}. ${error.message}`);
    }
  });
  return lists[0].filter(candidate => lists.every(list => list.some(item => item.assessorId === candidate.assessorId)));
}

/** Details supplies its own result handler/return destination and exactly one participation. */
export function openParticipationChange({ participation, ...options }) {
  return openAssignmentChange({ ...options, participations: [participation] });
}

/** Opens S05 or S07 for the explicit rows provided by the caller. */
export function openAssignmentChange({ client, context, session, participations, kind, onResult, trigger = document.activeElement }) {
  if (document.querySelector('dialog[open]')) return;
  const rows = structuredClone(participations);
  if (changeAvailability(rows, kind) || new Set(rows.map(row => row.participationId)).size !== rows.length ||
      rows.some(row => !row.participationId || row.sessionId !== session.sessionId)) return;
  const scope = context.capture();
  const terminating = kind === 'terminate';
  const title = terminating ? labels.terminate : 'Beoordelaar wijzigen';
  const { dialog, form, fields: content, status, cancel, confirm, conflict, accept, reviewed } = assignmentDialog({
    title, titleId: 'change-title', session, confirmText: title, destructive: terminating,
  });
  dialog.classList.add('change-dialog');
  const add = (tag, text, parent) => {
    const child = element(tag, text);
    parent.append(child);
    return child;
  };
  const controls = add('fieldset', '', content);
  controls.className = 'change-controls';
  add('legend', 'Wijziging beoordelen', controls).className = 'sr';
  const consequence = terminating ? add('p', '', controls) : null;
  if (consequence) consequence.className = 'assignment-consequence tone-warning';
  const field = (tag, id, label, parent) => {
    add('label', label, parent).htmlFor = id;
    const input = add(tag, '', parent);
    input.id = id;
    return input;
  };
  const selection = rows.length > 1 ? add('fieldset', '', controls) : controls;
  let all, count;
  if (rows.length > 1) {
    add('legend', 'Deelnemers', selection);
    const toolbar = add('div', '', selection);
    toolbar.className = 'assignment-selection';
    const label = add('label', '', toolbar);
    all = add('input', '', label);
    all.type = 'checkbox';
    all.checked = true;
    label.append(' Iedereen in deze selectie');
    count = add('span', '', toolbar);
    count.setAttribute('role', 'status');
  }
  const list = add('ul', '', selection);
  list.className = 'change-participations';
  list.setAttribute('role', 'list');
  if (all) list.classList.add('assignment-group');
  const excluded = new Set();
  const checked = new Set(rows.map(row => row.participationId));
  for (const row of rows) {
    const item = add('li', '', list);
    item.dataset.participationId = row.participationId;
    if (!all) {
      item.append(assignmentPerson(row));
      continue;
    }
    const label = add('label', '', item);
    const checkbox = add('input', '', label);
    checkbox.type = 'checkbox';
    checkbox.checked = true;
    label.append(assignmentPerson(row));
    checkbox.onchange = () => {
      if (checkbox.checked) checked.add(row.participationId);
      else checked.delete(row.participationId);
      updateSelection();
    };
  }
  if (all) all.onchange = () => {
    checked.clear();
    if (all.checked) for (const row of rows) if (!excluded.has(row.participationId)) checked.add(row.participationId);
    for (const checkbox of list.querySelectorAll('input')) checkbox.checked = !checkbox.disabled && all.checked;
    updateSelection();
  };
  const typeChoices = [];
  let assessor;
  if (!terminating) {
    const types = add('fieldset', '', controls);
    types.className = 'change-types';
    add('legend', 'Waarom wordt de beoordelaar gewijzigd?', types);
    for (const [type, [title, description]] of Object.entries(changeTypes)) {
      const label = add('label', '', types);
      const choice = add('input', '', label);
      choice.type = 'radio';
      choice.name = 'change-kind';
      choice.value = type;
      const text = add('span', '', label);
      add('strong', title, text);
      add('small', description, text);
      choice.onchange = loadCandidates;
      typeChoices.push(choice);
    }
  }
  const fields = add('div', '', controls);
  fields.className = 'change-fields';
  fields.hidden = !terminating;
  if (!terminating) {
    assessor = field('select', 'change-assessor', 'Nieuwe beoordelaar', fields);
    assessor.required = true;
    assessor.onchange = () => {
      if (assessor.value) status.textContent = '';
      updateConfirm();
    };
  }
  const reason = field('textarea', 'change-reason', 'Toelichting', fields);
  reason.rows = 2;
  reason.required = true;
  accept.onchange = reason.oninput = updateConfirm;
  let busy = false, submitted = false, completed = false;
  let candidateRequest, candidates = [];
  const selected = () => rows.filter(row => checked.has(row.participationId));
  const operation = () => typeChoices.find(choice => choice.checked)?.value;
  const close = () => {
    if (dialog.open) dialog.close();
    release();
  };
  const assertCurrent = () => {
    scope.assertCurrent();
    if (!dialog.open) throw new DOMException('Het dialoogvenster is gesloten.', 'AbortError');
  };
  const blockBusyEscape = event => {
    if (busy && dialog.open && event.key === 'Escape') {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  };
  document.addEventListener('keydown', blockBusyEscape, true);
  scope.signal.addEventListener('abort', close, { once: true });
  dialog.addEventListener('cancel', event => {
    event.preventDefault();
    if (!busy) close();
  });
  dialog.addEventListener('close', release, { once: true });
  function release() {
    if (!dialog.isConnected) return;
    candidateRequest?.abort();
    document.removeEventListener('keydown', blockBusyEscape, true);
    scope.signal.removeEventListener('abort', close);
    dialog.remove();
    if (!completed && !scope.signal.aborted) {
      const current = trigger?.isConnected ? trigger : [...document.querySelectorAll('.participant-actions button')]
        .find(button => button.dataset.action === trigger?.dataset.action);
      const fallback = document.querySelector('.participation-details .back-button, .participants .clear-selection');
      (current && !current.disabled ? current : fallback)?.focus();
    }
  }
  dialog.addEventListener('keydown', event => {
    if (event.key !== 'Tab') return;
    const focusable = [...dialog.querySelectorAll('button, select, input, textarea')].filter(el => !el.matches(':disabled') && !el.closest('[hidden]'));
    const index = focusable.indexOf(document.activeElement);
    if (index < 0 || (event.shiftKey ? index === 0 : index === focusable.length - 1)) {
      event.preventDefault();
      (event.shiftKey ? focusable.at(-1) : focusable[0])?.focus();
    }
  });
  cancel.onclick = close;

  function updateConfirm() {
    if (!terminating) confirm.textContent = labels[operation()] ?? title;
    confirm.disabled = submitted || !reviewed() || !checked.size || !reason.value.trim() ||
      (!terminating && !candidates.some(candidate => candidate.assessorId === assessor.value));
  }

  function updateSelection(live = false) {
    if (all) {
      all.checked = checked.size > 0 && checked.size === rows.length - excluded.size;
      all.indeterminate = !!checked.size && !all.checked;
      count.textContent = `${checked.size} van ${rows.length} geselecteerd`;
    }
    if (terminating) {
      consequence.textContent = checked.size === 1
        ? 'Na beëindiging heeft deze deelnemer geen beoordelaar meer.'
        : 'Na beëindiging hebben de geselecteerde deelnemers geen beoordelaar meer.';
      status.textContent = checked.size ? '' : 'Selecteer minstens één deelname.';
      updateConfirm();
    } else {
      for (const choice of typeChoices) {
        choice.disabled = !!changeAvailability(selected(), choice.value);
        if (choice.disabled && !live) choice.checked = false;
      }
      return loadCandidates(live);
    }
  }

  dialog.refreshLive = async data => {
    if (submitted || !dialog.open) return;
    dialog.updateSession(data.session);
    const current = new Map(data.items.map(row => [row.participationId, row]));
    const affected = [];
    // The form cannot submit new revision/assignment tokens until the user reviews them.
    const action = operation() || kind;
    for (const [index, before] of rows.entries()) {
      const id = before.participationId;
      const after = current.get(id);
      const item = list.children[index];
      const invalid = !after || !!changeAvailability([after], action);
      if (terminating && excluded.has(id) && !before.student && !invalid) {
        affected.push('Het studentprofiel is weer beschikbaar. Controleer de selectie.');
      } else if ((checked.has(id) || (!all && !invalid) || (before.student && !after?.student)) && (invalid || before.revision !== after.revision ||
          before.activeAssignment?.assignmentId !== after.activeAssignment?.assignmentId)) {
        const name = after?.student?.displayName ?? 'Deelnemer';
        affected.push(terminating && after?.activeAssignment && !after.student ? missingStudentProfile :
          name + (invalid ? ' valt buiten deze actie.' : ' heeft een gewijzigde toewijzing.'));
      }
      if (invalid) {
        checked.delete(id);
        excluded.add(id);
      } else {
        excluded.delete(id);
        if (!all) checked.add(id);
      }
      if (all) {
        const input = item.querySelector('input');
        input.checked = checked.has(id);
        input.disabled = invalid;
      }
      rows[index] = after ?? { participationId: id };
      item.querySelector('.assignment-person').replaceWith(assignmentPerson(after ?? {}));
    }
    if (affected.length) conflict(affected.length === 1 ? affected[0] :
      affected.length + ' deelnames zijn gewijzigd. Controleer de selectie.');
    await updateSelection(true);
  };

  async function loadCandidates(live = false) {
    candidateRequest?.abort();
    candidateRequest = new AbortController();
    const { signal } = candidateRequest;
    const selection = selected();
    const purpose = operation();
    const preserve = live === true && purpose && !changeAvailability(selection, purpose);
    if (!preserve) {
      candidates = [];
      assessor.replaceChildren(new Option('Kies een beoordelaar', ''));
      assessor.disabled = true;
    }
    fields.hidden = reason.disabled = !purpose;
    updateConfirm();
    if (!purpose) {
      status.textContent = checked.size ? changeAvailability(selection, kind) : 'Selecteer minstens één deelname.';
      return;
    }
    const unavailable = changeAvailability(selection, purpose);
    if (unavailable) {
      status.textContent = unavailable;
      return;
    }
    if (!preserve) status.textContent = 'Beoordelaars laden…';
    try {
      const available = await loadChangeCandidates(client, selection, purpose, signal);
      if (signal.aborted || scope.signal.aborted || !dialog.open) return;
      if (submitted) return;
      if (preserve && available.length && sameCandidates(candidates, available)) return;
      const previous = assessor.value;
      assessor.replaceChildren(new Option('Kies een beoordelaar', ''));
      candidates = available;
      for (const candidate of candidates) assessor.add(new Option(candidate.displayName, candidate.assessorId));
      assessor.disabled = !candidates.length;
      assessor.value = previous;
      updateConfirm();
      status.textContent = previous && !assessor.value ? 'De gekozen beoordelaar is niet meer beschikbaar voor deze selectie. Kies opnieuw.'
        : candidates.length ? '' : 'Geen nieuwe beoordelaar beschikbaar voor alle geselecteerde deelnames.';
    } catch (error) {
      if (!signal.aborted && !scope.signal.aborted && dialog.open && !submitted) {
        candidates = [];
        assessor.disabled = true;
        updateConfirm();
        status.textContent = error.message;
      }
    }
  }

  form.onsubmit = async event => {
    event.preventDefault();
    updateConfirm();
    if (!dialog.open || scope.signal.aborted || confirm.disabled) return;
    dialog.dataset.submitted = 'true';
    submitted = busy = true;
    updateConfirm();
    controls.disabled = cancel.disabled = true;
    status.textContent = 'Wijziging registreren…';
    status.focus();
    const action = terminating ? kind : operation();
    const confirmedRows = selected();
    const candidate = candidates.find(item => item.assessorId === assessor?.value);
    const items = confirmedRows.map(row => ({
      participationId: row.participationId,
      expectedActiveAssignmentId: row.activeAssignment.assignmentId,
      expectedRevision: row.revision,
      reason: reason.value.trim(),
      ...(terminating ? {} : { kind: action, replacementAssessorId: candidate.assessorId }),
    }));
    const assessors = confirmedRows.map(row => ({
      previous: row.activeAssignment.assessor?.displayName,
      next: candidate?.displayName,
    }));
    const attempts = new Map(confirmedRows.map(row => [row.participationId, row.isResit]));
    let result = null, message;
    try {
      const response = await (terminating ? client.terminate(items) : client.replace(items));
      assertCurrent();
      if (!response?.summary || !Array.isArray(response.results) || response.results.length !== items.length) {
        throw new Error('Ongeldig verwerkingsantwoord.');
      }
      result = response;
    } catch (error) {
      if (scope.signal.aborted || !dialog.open) return;
      message = `Uitkomst niet bevestigd. ${error.message} Controleer de actuele gegevens voordat u opnieuw bevestigt.`;
    }
    try {
      const destination = await onResult(result, message, { kind: action, items, assessors, attempts });
      assertCurrent();
      completed = true;
      close();
      destination?.focus();
    } catch (error) {
      if (scope.signal.aborted || !dialog.open) return;
      busy = false;
      cancel.disabled = false;
      cancel.textContent = 'Sluiten';
      cancel.focus();
      status.textContent = result ?
        'De verwerking is afgerond. Het resultaat kan niet worden geopend. Open de pagina opnieuw om de actuele gegevens te controleren.' :
        `${message} Verversen mislukt. Herlaad de pagina om de actuele toestand te controleren.`;
    }
  };
  document.body.append(dialog);
  dialog.showModal();
  cancel.focus();
  updateSelection();
}
