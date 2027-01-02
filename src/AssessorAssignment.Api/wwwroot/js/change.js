import { element } from './components.js';
import { startConfirmation } from './assignment-confirmation.js';
import { proposalLabels } from './assignment-messages.js';
import { assignmentDialog, assignmentPerson, eligibleCandidates, sameCandidates, sameParticipation, studentLabel } from './assignment-dialog.js';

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
  if (rows.some(row => row.activeAssignment && !row.student)) return kind === 'terminate' ? missingStudentProfile :
    'Wijzigen kan niet zolang het studentprofiel ontbreekt. Laad de pagina opnieuw om de gegevens te controleren.';
  if (rows.some(row => !row.activeAssignment?.assignmentId)) return 'Kies voor wijzigen of beëindigen deelnemers met een beoordelaar.';
  if (kind !== 'terminate' && rows.some(row => row.enrollmentStatus !== 'enrolled')) return 'Vervangen of corrigeren kan alleen bij ingetekende studenten.';
  if (rows.some(row => !row.availableActions?.includes(kind))) {
    return `${labels[kind]} is voor deze selectie niet beschikbaar.`;
  }
  return '';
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
  const ui = assignmentDialog({
    title, titleId: 'change-title', session, confirmText: title, destructive: terminating,
  });
  const { dialog, fields: content, status, confirm, conflict } = ui;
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
      flow.check();
    };
  }
  const reason = field('textarea', 'change-reason', 'Toelichting', fields);
  reason.rows = 2;
  reason.required = true;
  let loaded;
  const selected = () => rows.filter(row => checked.has(row.participationId));
  const operation = () => typeChoices.find(choice => choice.checked)?.value;
  const flow = startConfirmation(ui, {
    scope, session, trigger, onResult, refresh, command,
    sending: 'Wijziging registreren…',
    send({ items }) {
      controls.disabled = true;
      return terminating ? client.terminate(items, undefined, selected()) : client.replace(items, undefined, selected());
    },
  });
  reason.oninput = flow.check;
  flow.start();

  function command() {
    const action = terminating ? kind : operation();
    const selection = selected();
    if (!reason.value.trim() || changeAvailability(selection, action)) return;
    let candidate;
    if (!terminating) {
      if (!loaded || loaded.purpose !== action || selection.length !== loaded.selection.length ||
          selection.some((row, i) => !sameParticipation(row, loaded.selection[i]))) return;
      candidate = loaded.candidates.find(item => item.assessorId === assessor.value);
      if (!candidate || selection.some(row =>
        row.activeAssignment.assessor?.assessorId?.toLowerCase() === candidate.assessorId.toLowerCase())) return;
    }
    const items = selection.map(row => ({
      participationId: row.participationId, expectedActiveAssignmentId: row.activeAssignment.assignmentId,
      expectedRevision: row.revision, reason: reason.value.trim(),
      ...(terminating ? {} : { kind: action, replacementAssessorId: candidate.assessorId }),
    }));
    const assessors = selection.map(row => ({
      previous: row.activeAssignment.assessor?.displayName, next: candidate?.displayName,
    }));
    return { kind: action, items, assessors, attempts: new Map(selection.map(row => [row.participationId, row.isResit])) };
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
      flow.beginRead()?.complete();
    } else {
      for (const choice of typeChoices) {
        choice.disabled = !!changeAvailability(selected(), choice.value);
        if (choice.disabled && !live) choice.checked = false;
      }
      return loadCandidates(live);
    }
  }

  function refresh(data) {
    if (!data) return updateSelection();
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
      } else if ((checked.has(id) || (!all && !invalid) || (before.student && !after?.student)) && (invalid || !sameParticipation(before, after))) {
        affected.push(terminating && after?.activeAssignment && !after.student ? missingStudentProfile :
          (invalid ? 'Deze deelname valt buiten deze actie.' : 'De toewijzing is gewijzigd.'));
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
      rows[index] = after ? structuredClone(after) : { participationId: id };
      item.querySelector('.assignment-person').replaceWith(assignmentPerson(after ?? {}));
    }
    if (affected.length) conflict(affected.length === 1 ? affected[0] :
      affected.length + ' deelnames zijn gewijzigd. Controleer de selectie.');
    return updateSelection(!affected.length);
  }

  async function loadCandidates(preserve = false) {
    const read = flow.beginRead();
    if (!read) return;
    const selection = selected();
    const purpose = operation();
    const unavailable = changeAvailability(selection, purpose || kind);
    confirm.textContent = labels[purpose] ?? title;
    fields.hidden = reason.disabled = !purpose;
    if (preserve !== true || unavailable || loaded?.purpose !== purpose) clearChoice();
    if (!purpose || unavailable) {
      status.textContent = checked.size ? unavailable : 'Selecteer minstens één deelname.';
      read.complete();
      return;
    }
    if (!loaded) status.textContent = 'Beoordelaars laden…';
    try {
      const candidates = await loadChangeCandidates(client, selection, purpose, read.signal);
      if (!read.current()) return;
      const previous = assessor.value;
      if (!sameCandidates(loaded?.candidates, candidates)) {
        clearChoice();
        for (const candidate of candidates) assessor.add(new Option(candidate.displayName, candidate.assessorId));
        assessor.value = previous;
      }
      loaded = { selection, purpose, candidates };
      assessor.disabled = !candidates.length;
      status.textContent = previous && !assessor.value ? 'De gekozen beoordelaar is niet meer beschikbaar voor deze selectie. Kies opnieuw.'
        : candidates.length ? '' : 'Geen nieuwe beoordelaar beschikbaar voor alle geselecteerde deelnames.';
    } catch (error) {
      if (!read.current()) return;
      clearChoice();
      status.textContent = error.message;
    }
    read.complete();
  }

  function clearChoice() {
    loaded = null;
    assessor.replaceChildren(new Option('Kies een beoordelaar', ''));
    assessor.disabled = true;
  }
}
