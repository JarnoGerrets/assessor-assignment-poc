import { emptyState, errorState, loadingState } from './components.js';

export const readinessLabels = Object.freeze({
  fullyAssigned: 'Volledig toegewezen',
  partiallyAssigned: 'Deels toegewezen',
  notAssigned: 'Niet toegewezen',
  noParticipants: 'Geen deelnemers',
  unavailable: 'Brongegevens onbeschikbaar',
});
const dateTime = new Intl.DateTimeFormat('nl-NL', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Amsterdam',
});
const node = (tag, text, className) => {
  const element = document.createElement(tag);
  if (text !== undefined) element.textContent = text;
  if (className) element.className = className;
  return element;
};

export function sessionTime(session) {
  const value = session.type === 'submission' ? session.deadline : session.startsAt;
  if (!value || Number.isNaN(Date.parse(value))) return 'Tijdstip onbekend';
  return `${session.type === 'submission' ? 'Deadline: ' : ''}${dateTime.format(new Date(value))}`;
}

function sessionTable(items) {
  const scroll = node('div', undefined, 'session-scroll');
  scroll.tabIndex = 0;
  scroll.setAttribute('role', 'region');
  scroll.setAttribute('aria-label', 'Toetsmomenten; horizontaal scrollbaar');
  const table = node('table');
  const caption = node('caption', 'Toetsmomenten en beoordelaarstoewijzing. Tijden: Europe/Amsterdam.', 'sr');
  const head = node('thead');
  const header = node('tr');
  for (const label of ['Toetscode', 'Naam / moment', 'Type', 'Domein', 'Datum / tijd of deadline', 'Ingetekenden', 'Geldig toegewezen', 'Toewijzingsstatus', 'Actie']) {
    const cell = node('th', label); cell.scope = 'col'; header.append(cell);
  }
  head.append(header);
  const body = node('tbody');
  for (const session of items) {
    const row = node('tr'); row.dataset.sessionId = session.sessionId;
    const cell = child => {
      const td = node('td'); td.append(typeof child === 'string' ? document.createTextNode(child) : child); row.append(td);
    };
    const code = node('th', session.assessment.code); code.scope = 'row'; row.append(code);
    const identity = node('div');
    identity.append(node('strong', session.assessment.name), node('small', `Moment ${session.sessionId}`, 'session-id'));
    cell(identity);
    cell(({ scheduled: 'Gepland', submission: 'Inlevering' })[session.type] || 'Onbekend');
    cell(session.domain.name);
    cell(sessionTime(session));
    cell(session.enrolledParticipantCount == null ? 'Onbekend' : String(session.enrolledParticipantCount));
    cell(session.validAssignmentCount == null ? 'Onbekend' : String(session.validAssignmentCount));
    const status = node('div');
    // The server readiness is authoritative: do not infer a state from counts.
    status.append(node('span', readinessLabels[session.readiness] || readinessLabels.unavailable, `session-status ${session.readiness}`));
    if (session.sourceInformation !== 'complete') status.append(node('small', 'Broninformatie onvolledig', 'session-id'));
    if (['fullyAssigned', 'partiallyAssigned', 'notAssigned'].includes(session.readiness) &&
        session.enrolledParticipantCount > 0 && session.validAssignmentCount != null) {
      const progress = node('progress');
      progress.max = session.enrolledParticipantCount; progress.value = session.validAssignmentCount;
      progress.setAttribute('aria-label', `${session.validAssignmentCount} van ${session.enrolledParticipantCount} deelnemers geldig toegewezen`);
      status.append(progress);
    }
    cell(status);
    const link = node('a', 'Openen', 'session-open');
    link.href = `#toetsmomenten/${session.sessionId}`;
    link.setAttribute('aria-label', `Open ${session.assessment.code}, ${sessionTime(session)}, moment ${session.sessionId}`);
    cell(link);
    body.append(row);
  }
  table.append(caption, head, body); scroll.append(table); return scroll;
}

export async function loadMoments({ client, context, signal }) {
  const scope = context.capture();
  const container = node('div');
  const form = node('form', undefined, 'session-filters');
  form.setAttribute('aria-label', 'Toetsmomenten zoeken en filteren');
  const field = (label, input) => {
    const wrapper = node('div', undefined, 'session-field');
    const title = node('label', label); title.htmlFor = input.id;
    wrapper.append(title, input); form.append(wrapper);
  };
  const search = node('input'); search.type = 'search'; search.id = 'session-search'; search.name = 'q';
  search.placeholder = 'Toetscode of naam'; search.value = context.sessionFilters.q;
  field('Zoeken', search);
  const filter = node('select'); filter.id = 'session-readiness'; filter.name = 'readiness';
  filter.append(new Option('Alle statussen', ''), ...Object.entries(readinessLabels).map(([value, label]) => new Option(label, value)));
  filter.value = context.sessionFilters.readiness;
  field('Toewijzingsstatus', filter);
  const submit = node('button', 'Toepassen', 'primary'); submit.type = 'submit';
  const reset = node('button', 'Wissen'); reset.type = 'reset';
  form.append(submit, reset);
  const results = node('section', undefined, 'panel session-results');
  results.setAttribute('aria-label', 'Zoekresultaten');
  const announcement = node('p', '', 'sr'); announcement.setAttribute('role', 'status');
  container.append(node('p', 'Overzicht van toetsmomenten en de status van beoordelaarstoewijzingen.', 'hint'), form, announcement, results);
  let controller;
  let version = 0;
  async function update() {
    controller?.abort(); controller = new AbortController();
    const attempt = ++version;
    const filters = { q: search.value.trim(), readiness: filter.value };
    Object.assign(context.sessionFilters, filters);
    announcement.textContent = '';
    results.setAttribute('aria-busy', 'true');
    results.replaceChildren(loadingState('Toetsmomenten laden…'));
    try {
      const response = await client.getSessions(filters, { signal: AbortSignal.any([signal, controller.signal]) });
      scope.assertCurrent();
      if (attempt !== version) return;
      if (!Array.isArray(response.items) || response.totalCount !== response.items.length) throw new Error('De sessielijst heeft een ongeldig formaat.');
      results.replaceChildren(response.items.length ? sessionTable(response.items) :
        emptyState('Geen toetsmomenten gevonden', 'Er zijn geen toetsmomenten voor deze zoekopdracht. Pas de filters aan of kies Wissen.'));
      const summary = `${response.totalCount} toetsmoment${response.totalCount === 1 ? '' : 'en'}`;
      results.append(node('p', `${summary} · Tijden: Europe/Amsterdam · Peildatum: ${dateTime.format(new Date(response.asOf))}`, 'session-footer'));
      announcement.textContent = summary;
    } catch (error) {
      if (signal.aborted || attempt !== version || error.name === 'AbortError') return;
      scope.assertCurrent();
      results.replaceChildren(errorState(error, update));
    } finally {
      if (!signal.aborted && attempt === version) results.setAttribute('aria-busy', 'false');
    }
  }
  form.addEventListener('submit', event => { event.preventDefault(); update(); });
  form.addEventListener('reset', event => {
    event.preventDefault(); search.value = ''; filter.value = ''; update(); search.focus();
  });
  await update();
  return container;
}

// SessionId is the navigation contract for #23. No participant reads or UI yet.
export function sessionBoundary(sessionId) {
  const content = emptyState('Toetsmoment geopend', 'Het deelnemersoverzicht volgt in een volgende ontwikkelstap.');
  content.dataset.sessionId = sessionId;
  const back = node('a', 'Terug naar toetsmomenten', 'session-open'); back.href = '#toetsmomenten';
  content.prepend(back);
  content.append(node('p', `Moment ${sessionId}`, 'session-id'));
  return content;
}
