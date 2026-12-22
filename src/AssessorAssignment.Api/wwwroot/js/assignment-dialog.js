import { sessionTime } from './moments.js';

function node(tag, text, className) {
  const element = document.createElement(tag);
  if (text) element.textContent = text;
  if (className) element.className = className;
  return element;
}

export function assignmentDialog({ title, titleId, session, confirmText, destructive = false, inlineContext = false }) {
  const dialog = node('dialog', '', 'assignment-dialog');
  dialog.setAttribute('aria-labelledby', titleId);
  const heading = node('div', '', 'assignment-dialog-heading');
  const name = node('h2', title);
  name.id = titleId;
  const assessment = [session.assessment?.code, session.assessment?.name].filter(Boolean).join(' – ');
  const assessmentName = assessment || 'Toetsgegevens ontbreken';
  const time = sessionTime(session);
  if (inlineContext) {
    const meta = node('p', '', 'hint');
    meta.append(node('strong', assessmentName), ` · ${time}`);
    heading.append(name, meta);
  } else {
    heading.append(name, node('p', assessmentName, 'assignment-dialog-assessment'), node('p', time, 'hint'));
  }

  const form = node('form');
  const content = node('div', '', 'assignment-dialog-body');
  const fields = node('div', '', 'assignment-dialog-fields');
  const status = node('p', '', 'assignment-dialog-status');
  status.setAttribute('role', 'status');
  status.tabIndex = -1;
  content.append(fields, status);
  const actions = node('div', '', 'assignment-dialog-actions');
  const cancel = node('button', 'Annuleren');
  cancel.type = 'button';
  const confirm = node('button', confirmText, destructive ? 'primary destructive' : 'primary');
  confirm.type = 'submit';
  confirm.disabled = true;
  actions.append(cancel, confirm);
  form.append(content, actions);
  dialog.append(heading, form);
  return { dialog, form, content, fields, status, cancel, confirm };
}

export function assignmentPerson(participation) {
  const person = node('span', '', 'assignment-person');
  const identity = node('span');
  identity.append(node('strong', participation.student?.displayName ?? 'Studentgegevens ontbreken'));
  const meta = [participation.student?.studentNumber, participation.isResit ? 'Herkansing' : ''].filter(Boolean);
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
