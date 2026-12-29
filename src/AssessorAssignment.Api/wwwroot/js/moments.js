import { preserveView } from './live.js';
import { emptyState, errorState, lineIcon, loadingState } from './components.js';
import { assignmentProgress, readinessLabels } from './assignment-status.js';
import { demoDateLabel } from './demo-date.js';

export { readinessLabels } from './assignment-status.js';
const dateTime = new Intl.DateTimeFormat('nl-NL', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Amsterdam',
});
const attentionLabels = {
  missing: 'Toewijzingen ontbreken', invalid: 'Ongeldige toewijzing', unavailable: 'Broninformatie ontbreekt',
  failed: 'Overdracht mislukt', unconfirmed: 'Bevestiging uitgebleven',
};
const node = (tag, text, className) => {
  const element = document.createElement(tag);
  if (text !== undefined) element.textContent = text;
  if (className) element.className = className;
  return element;
};

export function sessionTime(session) {
  const value = session.type === 'submission' ? session.deadline : session.startsAt;
  if (!value || Number.isNaN(Date.parse(value))) return 'Tijdstip onbekend';
  const status = { cancelled: ' · Geannuleerd', completed: ' · Afgerond' }[session.status] || '';
  return `${session.type === 'submission' ? 'Deadline: ' : ''}${dateTime.format(new Date(value))}${status}`;
}

export const participantRoute = (id, issues = false) => `#toetsmomenten/${id}${issues ? '/overdrachtsproblemen' : ''}`;

function sessionTable(items) {
  const scroll = node('div', undefined, 'session-scroll');
  scroll.tabIndex = 0;
  scroll.setAttribute('role', 'region');
  scroll.setAttribute('aria-label', 'Toetsmomenten; horizontaal scrollbaar');
  const table = node('table', undefined, 'session-overview');
  const caption = node('caption', 'Toetsmomenten en beoordelaarstoewijzing.', 'sr');
  const head = node('thead');
  const header = node('tr');
  for (const label of ['Toetscode', 'Toetsnaam', 'Type', 'Domein', 'Datum / tijd of deadline', 'Voortgang']) {
    const cell = node('th', label); cell.scope = 'col'; header.append(cell);
  }
  const linkHeading = node('th');
  linkHeading.scope = 'col';
  linkHeading.setAttribute('aria-label', 'Toetsmoment openen');
  header.append(linkHeading);
  head.append(header);
  const body = node('tbody');
  for (const session of items) {
    const row = node('tr'); row.dataset.sessionId = session.sessionId;
    const cell = child => {
      const td = node('td'); td.append(typeof child === 'string' ? document.createTextNode(child) : child); row.append(td);
    };
    const code = node('th', session.assessment.code); code.scope = 'row'; row.append(code);
    const time = sessionTime(session);
    const type = ({ scheduled: 'Gepland', submission: 'Inlevering' })[session.type] || 'Onbekend';
    const name = node('div');
    name.append(node('strong', session.assessment.name));
    for (const reason of session.attentionReasons ?? []) {
      if (reason === 'failed' || reason === 'unconfirmed') {
        const issue = node('a', attentionLabels[reason], 'transfer-link');
        issue.href = participantRoute(session.sessionId, true);
        issue.dataset.reason = reason;
        issue.setAttribute('aria-label', `${attentionLabels[reason]} · Toon overdrachtsproblemen voor ${session.assessment.code}, ${time}`);
        const line = node('div', undefined, 'hint');
        line.append(issue);
        name.append(line);
      } else if (attentionLabels[reason]) name.append(node('div', attentionLabels[reason], 'hint'));
    }
    cell(name);
    cell(type);
    cell(session.domain.name);
    cell(time);
    cell(assignmentProgress(session));
    const link = node('a', undefined, 'session-row-link');
    link.href = participantRoute(session.sessionId);
    link.setAttribute('aria-label', `Open ${session.assessment.name}, ${session.assessment.code}, ${type}, ${time}, ${session.domain.name}`);
    link.append(lineIcon('m9 6 6 6-6 6'));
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
  const selection = node('select'); selection.id = 'session-selection';
  selection.append(new Option('Alle toetsmomenten', ''), new Option('Met actieve toewijzingen', 'active'),
    new Option('Nog toe te wijzen', 'missing'), new Option('Met aandachtspunten', 'attention'));
  selection.value = context.sessionFilters.selection || '';
  field('Selectie', selection);
  const submit = node('button', 'Toepassen', 'primary'); submit.type = 'submit';
  const reset = node('button', 'Wissen'); reset.type = 'reset';
  form.append(submit, reset);
  const results = node('section', undefined, 'panel session-results');
  results.setAttribute('aria-label', 'Zoekresultaten');
  const announcement = node('p', '', 'sr'); announcement.setAttribute('role', 'status');
  container.append(form, announcement, results);
  let controller;
  let version = 0;
  async function update(live = false) {
    controller?.abort(); controller = new AbortController();
    const attempt = ++version;
    const filters = live === true ? { ...context.sessionFilters } :
      { q: search.value.trim(), readiness: filter.value, selection: selection.value };
    Object.assign(context.sessionFilters, filters);
    announcement.textContent = '';
    results.setAttribute('aria-busy', 'true');
    if (live !== true) results.replaceChildren(loadingState('Toetsmomenten laden…'));
    try {
      const response = await client.getSessions(filters, { signal: AbortSignal.any([signal, controller.signal]) });
      scope.assertCurrent();
      if (attempt !== version) return;
      if (!Array.isArray(response.items) || response.totalCount !== response.items.length) throw new Error('De sessielijst heeft een ongeldig formaat.');
      preserveView(results, () => results.replaceChildren(response.items.length ? sessionTable(response.items) :
        emptyState('Geen toetsmomenten gevonden', 'Er zijn geen toetsmomenten voor deze zoekopdracht. Pas de filters aan of kies Wissen.')));
      const summary = `${response.totalCount} toetsmoment${response.totalCount === 1 ? '' : 'en'}`;
      const stamp = `Bijgewerkt: ${dateTime.format(new Date(response.asOf))}`;
      const footer = [summary, stamp, demoDateLabel(response.demoReferenceDate)].filter(Boolean);
      results.append(node('p', footer.join(' · '), 'session-footer'));
      announcement.textContent = summary;
    } catch (error) {
      if (signal.aborted || attempt !== version || error.name === 'AbortError') return;
      scope.assertCurrent();
      if (live === true) throw error;
      results.replaceChildren(errorState(error, update));
    } finally {
      if (!signal.aborted && attempt === version) results.setAttribute('aria-busy', 'false');
    }
  }
  form.addEventListener('submit', event => { event.preventDefault(); update(); });
  form.addEventListener('reset', event => {
    event.preventDefault(); search.value = ''; filter.value = ''; selection.value = ''; update(); search.focus();
  });
  container.refreshLive = () => update(true);
  await update();
  return container;
}
