function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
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
