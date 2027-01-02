import { element as node } from './components.js';
import { sessionTime } from './moments.js';
import { failureLabels, proposalLabels } from './assignment-messages.js';

// Live roster changes can replace or disable the action that opened the dialog.
export function restoreAssignmentFocus(trigger) {
  const actions = document.querySelectorAll('.participant-actions button');
  const current = trigger?.isConnected ? trigger : trigger?.id ? document.getElementById(trigger.id)
    : [...actions].find(button => button.dataset.action === trigger?.dataset.action);
  const fallbacks = document.querySelectorAll('.participation-details .back-button, .participants .clear-selection');
  const target = [current, ...fallbacks].find(button => button && !button.disabled && button.getClientRects().length);
  (target ?? document.getElementById('participant-search'))?.focus();
}

export function sameCandidates(previous, next) {
  return previous?.length === next.length && next.every((item, index) =>
    item.assessorId === previous[index].assessorId && item.displayName === previous[index].displayName);
}

export function sameParticipation(before, after) {
  return !!before && !!after && before.participationId === after.participationId &&
    before.revision === after.revision && before.isResit === after.isResit &&
    before.studentId === after.studentId && before.enrollmentStatus === after.enrollmentStatus &&
    before.activeAssignment?.assignmentId === after.activeAssignment?.assignmentId &&
    before.activeAssignment?.assessor?.assessorId === after.activeAssignment?.assessor?.assessorId;
}

export function eligibleCandidates(row, snapshot, purpose) {
  if (snapshot?.participationId !== row.participationId || snapshot.purpose !== purpose ||
      !Array.isArray(snapshot.items) || snapshot.totalCount !== snapshot.items.length ||
      snapshot.items.some(candidate => !candidate?.assessorId || !candidate.displayName)) {
    throw new Error(proposalLabels.invalidCandidates);
  }
  if (snapshot.activeAssignmentId !== (row.activeAssignment?.assignmentId ?? null) ||
      snapshot.currentRevision !== row.revision) {
    throw new Error('De deelname of huidige toewijzing is gewijzigd. Open de deelnemerslijst of details opnieuw om de actuele gegevens te bekijken.');
  }
  if (snapshot.unavailableReason) {
    throw new Error(failureLabels[snapshot.unavailableReason] ?? 'Er zijn geen kandidaten beschikbaar voor deze deelname.');
  }
  const active = row.activeAssignment?.assessor?.assessorId?.toLowerCase();
  return snapshot.items.filter(candidate => candidate.assessorId.toLowerCase() !== active);
}

export function attemptLabel(isResit) {
  if (typeof isResit === 'boolean') return isResit ? 'Herkansing' : 'Eerste poging';
  return '';
}

export function studentLabel(student, isResit) {
  if (!student) return 'Studentgegevens ontbreken';
  return [student.displayName, student.studentNumber, attemptLabel(isResit)].filter(Boolean).join(' · ');
}

export function assignmentDialog({ title, titleId, session, confirmText, destructive = false, inlineContext = false }) {
  const dialog = node('dialog', '', 'assignment-dialog');
  dialog.setAttribute('aria-labelledby', titleId);
  const heading = node('div', '', 'assignment-dialog-heading');
  const name = node('h2', title);
  name.id = titleId;
  const assessment = node(inlineContext ? 'strong' : 'p', '', inlineContext ? '' : 'assignment-dialog-assessment');
  const time = node(inlineContext ? 'span' : 'p', '', inlineContext ? '' : 'hint');
  if (inlineContext) {
    const meta = node('p', '', 'hint');
    meta.append(assessment, ' · ', time);
    heading.append(name, meta);
  } else heading.append(name, assessment, time);

  // Keep the submit button outside the input form. Enter on a checkbox or radio
  // can otherwise activate the default submit button just like a deliberate click.
  const form = node('form', '', 'assignment-dialog-inputs');
  form.onsubmit = event => event.preventDefault();
  const content = node('div', '', 'assignment-dialog-body');
  const fields = node('div', '', 'assignment-dialog-fields');
  const status = node('p', '', 'assignment-dialog-status');
  status.setAttribute('role', 'status');
  status.tabIndex = -1;
  const review = node('label', '', 'notice warning assignment-review');
  const accept = node('input');
  accept.type = 'checkbox';
  accept.className = 'review-change';
  const explanation = node('span');
  explanation.setAttribute('role', 'status');
  review.append(accept, explanation);
  review.hidden = true;
  content.append(review, fields, status);
  const conflict = message => {
    review.hidden = false;
    accept.checked = false;
    explanation.textContent = ' ' + message + ' Ik heb de actuele situatie gecontroleerd.';
    content.scrollTop = 0;
  };
  dialog.updateSession = current => {
    assessment.textContent =
      [current.assessment?.code, current.assessment?.name].filter(Boolean).join(' – ');
    time.textContent = sessionTime(current);
  };
  dialog.updateSession(session);
  const actions = node('form', '', 'assignment-dialog-actions');
  const cancel = node('button', 'Annuleren');
  cancel.type = 'button';
  const confirm = node('button', confirmText, destructive ? 'primary destructive' : 'primary');
  confirm.type = 'submit';
  confirm.disabled = true;
  actions.append(cancel, confirm);
  form.append(content);
  dialog.append(heading, form, actions);
  const onConfirm = handler => {
    actions.onsubmit = event => {
      event.preventDefault();
      if (event.submitter === confirm && dialog.open && !confirm.disabled && form.reportValidity()) handler();
    };
  };
  return { dialog, onConfirm, content, fields, status, cancel, confirm, conflict, accept, reviewed: () => review.hidden || accept.checked };
}

export function assignmentPerson(participation) {
  const person = node('span', '', 'assignment-person');
  const identity = node('span');
  identity.append(node('strong', participation.student?.displayName ?? 'Studentgegevens ontbreken'));
  const meta = participation.student ?
    [participation.student.studentNumber, attemptLabel(participation.isResit)].filter(Boolean) : [];
  if (meta.length) identity.append(node('small', meta.join(' · ')));
  person.append(identity);
  if (participation.activeAssignment) {
    const assessor = node('span', '', 'assignment-person-assessor');
    assessor.append(node('small', 'Huidige beoordelaar'),
      node('span', participation.activeAssignment.assessor?.displayName ?? 'Onbekend'));
    person.append(assessor);
  }
  return person;
}
