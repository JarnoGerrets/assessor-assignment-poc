import { failureLabels } from './assign.js';
import { sessionTime } from './moments.js';

const labels = {
  replace: 'Beoordelaar vervangen',
  correct: 'Beoordelaar corrigeren',
  terminate: 'Toewijzing beëindigen',
};

export function changeAvailability(rows, kind) {
  if (!Object.hasOwn(labels, kind)) return 'Onbekende actie.';
  if (!rows.length) return 'Selecteer eerst deelnemers.';
  if (rows.some(row => !row.activeAssignment?.assignmentId)) return 'Deze actie vereist uitsluitend actieve toewijzingen.';
  if (kind !== 'terminate' && rows.some(row => row.enrollmentStatus !== 'enrolled')) return 'Deze actie vereist uitsluitend ingetekende deelnemers.';
  if (rows.some(row => !row.availableActions?.includes(kind))) {
    return 'Deze actie is volgens de beschikbare brongegevens niet toegestaan voor iedere geselecteerde deelname.';
  }
  return '';
}

function studentLabel(row) {
  const identity = row.student ? `${row.student.displayName} · ${row.student.studentNumber}` : 'Studentgegevens ontbreken';
  return row.isResit ? `${identity} · Herkansing` : identity;
}

function eligibleCandidates(participation, snapshot, kind) {
  if (snapshot.participationId !== participation.participationId || snapshot.purpose !== kind ||
      !Array.isArray(snapshot.items) || snapshot.totalCount !== snapshot.items.length) {
    throw new Error('Ongeldige kandidatenlijst.');
  }
  if (snapshot.activeAssignmentId !== participation.activeAssignment.assignmentId || snapshot.currentRevision !== participation.revision) {
    throw new Error('De deelname of huidige toewijzing is gewijzigd. Open de deelnemerslijst of details opnieuw om de actuele gegevens te bekijken.');
  }
  if (snapshot.unavailableReason) {
    throw new Error(failureLabels[snapshot.unavailableReason] ?? 'Er zijn geen kandidaten beschikbaar voor deze deelname.');
  }
  return snapshot.items.filter(candidate => candidate.assessorId !== participation.activeAssignment.assessor?.assessorId);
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
  const dialog = document.createElement('dialog');
  dialog.className = 'assignment-dialog change-dialog';
  dialog.setAttribute('aria-labelledby', 'change-title');
  const add = (tag, text, parent = dialog) => {
    const element = document.createElement(tag);
    if (text) element.textContent = text;
    parent.append(element);
    return element;
  };
  const terminating = kind === 'terminate';
  add('h2', terminating ? labels.terminate : 'Beoordelaar vervangen of corrigeren').id = 'change-title';
  add('p', `${session.assessment.code} – ${session.assessment.name} · ${sessionTime(session)}`);
  if (terminating) {
    add('p', 'Na beëindiging hebben de betrokken deelnemers geen actieve beoordelaar meer. Er wordt geen vervanger toegewezen.').className = 'panel';
  }
  const form = add('form');
  const controls = add('fieldset', '', form);
  controls.className = 'change-controls';
  add('legend', 'Wijziging beoordelen', controls).className = 'sr';
  const field = (tag, id, label) => {
    add('label', label, controls).htmlFor = id;
    const input = add(tag, '', controls);
    input.id = id;
    return input;
  };
  const selection = rows.length > 1 ? add('fieldset', '', controls) : controls;
  if (rows.length > 1) add('legend', 'Betrokken deelnemers en huidige beoordelaars', selection);
  let all;
  if (rows.length > 1) {
    const label = add('label', '', selection);
    all = add('input', '', label);
    all.type = 'checkbox';
    all.checked = true;
    label.append(' Alle deelnemers in deze selectie');
  }
  const list = add('ul', '', selection);
  list.className = 'change-participations';
  const checked = new Set(rows.map(row => row.participationId));
  for (const row of rows) {
    const item = add('li', '', list);
    item.dataset.participationId = row.participationId;
    const identity = `${studentLabel(row)} — Huidige beoordelaar ${row.activeAssignment.assessor?.displayName ?? 'onbekend'}`;
    if (!all) {
      item.textContent = identity;
      continue;
    }
    const label = add('label', '', item);
    const checkbox = add('input', '', label);
    checkbox.type = 'checkbox';
    checkbox.checked = true;
    label.append(` ${identity}`);
    checkbox.onchange = () => {
      if (checkbox.checked) checked.add(row.participationId);
      else checked.delete(row.participationId);
      updateSelection();
    };
  }
  if (all) all.onchange = () => {
    checked.clear();
    if (all.checked) for (const row of rows) checked.add(row.participationId);
    for (const checkbox of list.querySelectorAll('input')) checkbox.checked = all.checked;
    updateSelection();
  };
  const count = add('p', '', controls);
  count.setAttribute('role', 'status');
  let operation, assessor;
  if (!terminating) {
    operation = field('select', 'change-kind', 'Wijziging');
    operation.append(new Option('Vervangen', 'replace'), new Option('Corrigeren', 'correct'));
    operation.value = kind;
    assessor = field('select', 'change-assessor', 'Beschikbare bevoegde beoordelaars');
    assessor.required = true;
    operation.onchange = loadCandidates;
    assessor.onchange = updateConfirm;
  }
  const reason = field('textarea', 'change-reason', 'Zakelijke reden');
  reason.rows = 3;
  reason.required = true;
  reason.oninput = updateConfirm;
  const status = add('p', '', form);
  status.setAttribute('role', 'status');
  status.tabIndex = -1;
  const cancel = add('button', 'Annuleren', form);
  cancel.type = 'button';
  const confirm = add('button', 'Bevestigen', form);
  confirm.className = 'primary';
  confirm.type = 'submit';
  let busy = false, submitted = false, completed = false;
  let candidateRequest, candidates = [];
  const selected = () => rows.filter(row => checked.has(row.participationId));
  const close = () => { if (dialog.open) dialog.close(); };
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
  dialog.addEventListener('cancel', event => { if (busy) event.preventDefault(); });
  dialog.addEventListener('close', () => {
    candidateRequest?.abort();
    document.removeEventListener('keydown', blockBusyEscape, true);
    scope.signal.removeEventListener('abort', close);
    dialog.remove();
    if (!completed && !scope.signal.aborted && trigger?.isConnected) trigger.focus();
  }, { once: true });
  dialog.addEventListener('keydown', event => {
    if (event.key !== 'Tab') return;
    const focusable = [...dialog.querySelectorAll('button, select, input, textarea')].filter(el => !el.matches(':disabled'));
    const index = focusable.indexOf(document.activeElement);
    if (index < 0 || (event.shiftKey ? index === 0 : index === focusable.length - 1)) {
      event.preventDefault();
      (event.shiftKey ? focusable.at(-1) : focusable[0])?.focus();
    }
  });
  cancel.onclick = close;

  function updateConfirm() {
    confirm.disabled = submitted || !checked.size || !reason.value.trim() ||
      (!terminating && !candidates.some(candidate => candidate.assessorId === assessor.value));
  }

  function updateSelection() {
    if (all) {
      all.checked = checked.size === rows.length;
      all.indeterminate = !!checked.size && !all.checked;
    }
    count.textContent = `${checked.size} ${checked.size === 1 ? 'deelname' : 'deelnames'} voor bevestiging`;
    if (terminating) {
      status.textContent = checked.size ? '' : 'Selecteer minstens één deelname.';
      updateConfirm();
    } else {
      loadCandidates();
    }
  }

  async function loadCandidates() {
    candidateRequest?.abort();
    candidateRequest = new AbortController();
    const { signal } = candidateRequest;
    const selection = selected();
    const purpose = operation.value;
    candidates = [];
    assessor.replaceChildren(new Option('Kies een beoordelaar', ''));
    assessor.disabled = true;
    updateConfirm();
    const unavailable = changeAvailability(selection, purpose);
    if (unavailable) {
      status.textContent = unavailable;
      return;
    }
    status.textContent = 'Beoordelaars laden…';
    try {
      const lists = await Promise.all(selection.map(async row => {
        try {
          const snapshot = await client.getCandidates(row.participationId, purpose, { signal });
          return eligibleCandidates(row, snapshot, purpose);
        } catch (error) {
          throw new Error(`${studentLabel(row)}. ${error.message}`);
        }
      }));
      if (signal.aborted || scope.signal.aborted || !dialog.open) return;
      candidates = lists[0].filter(candidate => lists.every(list => list.some(item => item.assessorId === candidate.assessorId)));
      for (const candidate of candidates) assessor.add(new Option(candidate.displayName, candidate.assessorId));
      assessor.disabled = !candidates.length;
      status.textContent = candidates.length ? '' : 'Geen bevoegde vervanger beschikbaar voor alle geselecteerde deelnames.';
    } catch (error) {
      if (!signal.aborted && !scope.signal.aborted && dialog.open) status.textContent = error.message;
    }
  }

  form.onsubmit = async event => {
    event.preventDefault();
    updateConfirm();
    if (!dialog.open || scope.signal.aborted || confirm.disabled) return;
    submitted = busy = true;
    updateConfirm();
    controls.disabled = cancel.disabled = true;
    status.textContent = 'Wijziging registreren…';
    status.focus();
    const action = terminating ? kind : operation.value;
    const items = selected().map(row => ({
      participationId: row.participationId,
      expectedActiveAssignmentId: row.activeAssignment.assignmentId,
      expectedRevision: row.revision,
      reason: reason.value.trim(),
      ...(terminating ? {} : { kind: action, replacementAssessorId: assessor.value }),
    }));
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
      const destination = await onResult(result, message, { kind: action, items });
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
