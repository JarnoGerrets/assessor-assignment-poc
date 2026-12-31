export function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (className) node.className = className;
  return node;
}

export function loadingState(message = 'Gegevens laden…') {
  const node = element('p', message, 'panel');
  node.setAttribute('role', 'status');
  return node;
}

export function lineIcon(pathData) {
  const namespace = 'http://www.w3.org/2000/svg';
  const icon = document.createElementNS(namespace, 'svg');
  icon.setAttribute('viewBox', '0 0 24 24');
  icon.setAttribute('fill', 'none');
  icon.setAttribute('stroke', 'currentColor');
  icon.setAttribute('stroke-width', '1.7');
  icon.setAttribute('stroke-linecap', 'round');
  icon.setAttribute('stroke-linejoin', 'round');
  icon.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(namespace, 'path');
  path.setAttribute('d', pathData);
  icon.append(path);
  return icon;
}

export const participantsIconPath = 'M12 7a3 3 0 1 1-6 0 3 3 0 1 1 6 0M3 21v-3a6 6 0 0 1 12 0v3M16 4a3 3 0 0 1 0 6m2 3a5 5 0 0 1 3 5v3';
const disclosurePaths = {
  participants: participantsIconPath,
  distribution: 'M4 6h5m3 0h8M9 4h3v4H9zM4 12h10m3 0h3m-6-2h3v4h-3zM4 18h2m3 0h11m-14-2h3v4H6z',
  history: 'M3 11a9 9 0 1 1 2.6 7.4M3 5v6h6m3-4v5l3 2',
  audit: 'M6 3h8l4 4v14H6zM14 3v5h4M9 12h6m-6 4h6',
  results: 'm3 6 2 2 4-4m3 3h9M3 12l2 2 4-4m3 3h9M3 18l2 2 4-4m3 3h9',
};

export function disclosure(label, icon, { className = '', note } = {}) {
  const details = element('details', null, 'disclosure');
  if (className) details.classList.add(className);
  const summary = element('summary', null, 'disclosure-summary');
  summary.append(lineIcon(disclosurePaths[icon]), element('span', label, 'disclosure-label'));
  if (note) summary.append(element('span', note, 'disclosure-note'));
  summary.append(lineIcon('m7 10 5 5 5-5'));
  const content = element('div', null, 'disclosure-content');
  details.append(summary, content);
  return { details, summary, content };
}

export function backButton(label, href) {
  const button = element(href ? 'a' : 'button', null, 'back-button');
  if (href) button.href = href;
  else button.type = 'button';
  const arrow = element('span', null, 'back-arrow');
  arrow.setAttribute('aria-hidden', 'true');
  button.append(arrow, label);
  return button;
}

export function detailFact(label, value) {
  const field = element('div');
  const description = element('dd');
  description.append(value);
  field.append(element('dt', label), description);
  return field;
}

export function emptyState(title, message) {
  const node = element('div', null, 'panel');
  node.append(element('h2', title), element('p', message, 'hint'));
  return node;
}

export function errorState(error, retry) {
  const node = element('div', null, 'panel');
  const message = element('p', `Laden mislukt. ${error.message}`, 'error');
  message.setAttribute('role', 'alert');
  const button = element('button', 'Opnieuw proberen');
  button.type = 'button';
  button.addEventListener('click', retry);
  node.append(message, button);
  return node;
}

export function pageHeading(title, user) {
  const heading = element('h1', title);
  heading.id = 'page-title';
  const subtitle = element('p', user ? `${user.displayName} · ${user.domain.name}` : 'Kies een fictieve gebruiker om verder te gaan.', 'sub');
  return [heading, subtitle];
}

export function closeDialogs() {
  document.querySelectorAll('dialog[open]').forEach(dialog => dialog.close());
}
