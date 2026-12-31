import { assignmentProgress } from './assignment-status.js';
import { errorState, lineIcon, participantsIconPath } from './components.js';
import { preserveView, refreshQueue } from './live.js';
import { demoDateLabel } from './demo-date.js';

const cards = [
  ['sessionCount', 'Toetsmomenten', 'toetsmomenten', '', 'M3 6h18v15H3zM7 3v6m10-6v6M3 11h18'],
  ['activeAssignmentCount', 'Actieve toewijzingen', 'toewijzingen', 'active', participantsIconPath],
  ['missingAssignmentCount', 'Nog toe te wijzen', 'deelnames', 'missing', 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0M12 7v5l3 2'],
  ['attentionSessionCount', 'Aandachtspunten', 'toetsmomenten', 'attention', 'M12 3 2 21h20L12 3zM12 10v4m0 3v.1'],
];
const format = options => new Intl.DateTimeFormat('nl-NL', { ...options, timeZone: 'Europe/Amsterdam' });
const date = format({ weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
const time = format({ timeStyle: 'short' });
const instant = session => Date.parse(session.type === 'submission' ? session.deadline : session.startsAt);
const node = (tag, className, text) => {
  const result = document.createElement(tag);
  result.className = className;
  if (text !== undefined) result.textContent = text;
  return result;
};

function overviewLink(context, selection, id) {
  const link = node('a', 'dashboard-link');
  link.href = '#toetsmomenten';
  link.id = id;
  link.addEventListener('click', () => {
    Object.assign(context.sessionFilters, { q: '', readiness: '', selection });
  });
  return link;
}

function render(context, data, examples, retry) {
  const fragment = document.createDocumentFragment();
  const stamp = new Date(data.asOf);
  const heading = node('div', 'dashboard-heading');
  const timestamp = node('span', 'hint',
    examples ? `Demodatum · ${date.format(stamp)} om ${time.format(stamp)}` : `Bijgewerkt om ${time.format(stamp)}`);
  if (data.demoReferenceDate) timestamp.append(' · ', node('span', '', demoDateLabel(data.demoReferenceDate)));
  heading.append(node('strong', 'dashboard-domain', data.domain.name), timestamp);
  fragment.append(heading);
  const metrics = node('div', 'dashboard-metrics');
  for (const [field, title, unit, selection, path] of cards) {
    const value = data[field];
    const card = value == null ? node('div', '') : overviewLink(context, selection, 'metric-' + field);
    card.classList.add('metric');
    card.dataset.metric = field;
    const label = node('span', 'metric-label', title);
    const icon = node('span', 'metric-icon');
    icon.append(lineIcon(path));
    const number = node('strong', value == null ? 'metric-unknown' : 'metric-value',
      value == null ? 'Niet beschikbaar' : value.toLocaleString('nl-NL'));
    const heading = node('span', 'metric-heading');
    heading.append(icon, label);
    const total = node('span', 'metric-total');
    total.append(number);
    card.append(heading, total);
    if (value != null) {
      const units = value === 1 ? { toetsmomenten: 'toetsmoment', toewijzingen: 'toewijzing', deelnames: 'deelname' }[unit] : unit;
      total.append(node('span', 'metric-unit', units), lineIcon('M4 12h16m-6-6 6 6-6 6'));
      card.setAttribute('aria-label', `${title}, ${value} ${units}. Bekijk toetsmomenten`);
    }
    metrics.append(card);
  }
  fragment.append(metrics);
  if (data.sourceInformation === 'incomplete') {
    const warning = node('div', 'notice warning dashboard-warning', 'Brongegevens ontbreken. Controleer de betrokken toetsmomenten bij Aandachtspunten.');
    const button = node('button', '', 'Opnieuw proberen');
    button.addEventListener('click', retry);
    warning.append(button);
    fragment.append(warning);
  }

  const panel = node('section', 'panel dashboard-upcoming');
  const top = node('div', 'dashboard-heading');
  const all = overviewLink(context, '', 'dashboard-all');
  all.append('Alle toetsmomenten', lineIcon('M4 12h16m-6-6 6 6-6 6'));
  top.append(node('h2', '', 'Eerstvolgende toetsmomenten'), all);
  panel.append(top);
  for (const s of data.upcomingSessions) {
    const at = new Date(instant(s));
    const link = node('a', 'dashboard-link dashboard-session');
    link.id = 'upcoming-' + s.sessionId;
    link.href = '#toetsmomenten/' + s.sessionId;
    link.addEventListener('click', () => Object.assign(context.sessionFilters, { q: '', readiness: '', selection: '' }));
    const name = node('span', 'dashboard-assessment');
    name.append(node('span', 'hint', s.assessment.code), node('strong', '', s.assessment.name));
    const when = node('span', 'dashboard-when');
    when.append(node('span', 'hint', s.type === 'submission' ? 'Inleverdeadline' : 'Geplande toets'),
      node('span', '', `${date.format(at)} · ${time.format(at)}`));
    link.append(name, when, assignmentProgress(s), lineIcon('m9 6 6 6-6 6'));
    panel.append(link);
  }
  if (!data.upcomingSessions.length) {
    panel.append(node('p', 'dashboard-empty', data.sessionCount === 0 ? 'Er zijn geen toetsmomenten in dit domein.' :
      data.sourceInformation === 'incomplete' ? 'Er zijn geen komende toetsmomenten met volledige gegevens.' :
        'Er staan geen toekomstige toetsen of inleverdeadlines gepland.'));
  }
  fragment.append(panel);
  return fragment;
}

export async function loadDashboard({ client, context, signal, requestRefresh }) {
  const root = node('div', 'dashboard');
  const examples = client.mode === 'examples';
  let timer;
  signal.addEventListener('abort', () => clearTimeout(timer), { once: true });
  // Retry and expiry enter the same queue as Changed, reconnect and tab return.
  // A hint during any of those reads must invalidate its snapshot exactly once.
  const retry = () => { if (!signal.aborted) requestRefresh(); };

  async function refresh() {
    if (signal.aborted) return;
    clearTimeout(timer);
    const started = Date.now();
    try {
      const data = await client.getDashboard();
      signal.throwIfAborted();
      if (data.domain.domainId !== context.user.domain.domainId) throw new Error();
      const content = render(context, data, examples, retry);
      preserveView(root, () => root.replaceChildren(content));
      if (!examples && !data.demoReferenceDate && data.upcomingSessions.length) {
        // Use the server clock. Long waits are split locally without making periodic requests.
        const expires = started + instant(data.upcomingSessions[0]) - Date.parse(data.asOf);
        function schedule() {
          timer = setTimeout(() => {
            if (Date.now() < expires) schedule();
            else retry();
          }, Math.min(expires - Date.now(), 2147483647));
        }
        schedule();
      }
    } catch (error) {
      if (signal.aborted) return;
      const message = error.status === 501 && examples ? 'Voor dit domein zijn geen voorbeeldgegevens beschikbaar.' :
        ['sourceUnavailable', 'sourceTimeout', 'inconsistentSourceData', 'invalidSourceResponse'].includes(error.problem?.error?.code) ?
          'De brongegevens zijn tijdelijk niet beschikbaar.' : 'Het dashboard is tijdelijk niet bereikbaar.';
      root.replaceChildren(errorState({ message }, retry));
      throw error;
    }
  }
  if (requestRefresh) {
    root.refreshLive = refresh;
  } else {
    // Example and injected adapters run without a live connection.
    const queue = refreshQueue(refresh, () => {}, 0);
    requestRefresh = () => queue.request();
    root.refreshLive = requestRefresh;
    signal.addEventListener('abort', () => queue.dispose(), { once: true });
    if (!examples) document.addEventListener('visibilitychange', () => {
      if (!document.hidden) retry();
    }, { signal });
  }
  await refresh().catch(() => {}); // Failure is already rendered with a retry button.
  return root;
}
