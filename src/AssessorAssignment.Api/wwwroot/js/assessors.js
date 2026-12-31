import { ApiError } from './client.js';
import { element, emptyState, errorState, lineIcon, loadingState } from './components.js';
import { preserveView } from './live.js';

const byText = new Intl.Collator('nl', { numeric: true, sensitivity: 'base' });
const nonempty = value => typeof value === 'string' && value.trim().length > 0;
const unique = values => new Set(values.map(value => value.toLowerCase())).size === values.length;
const codeKey = assessment => assessment.code.toLowerCase();

export function validOverview(data) {
  return Array.isArray(data?.items) && data.totalCount === data.items.length &&
    nonempty(data.asOf) && Number.isFinite(Date.parse(data.asOf)) &&
    data.items.every(person => nonempty(person?.assessorId) && nonempty(person.employeeNumber) &&
      nonempty(person.displayName) && person.isCertified === true &&
      Number.isSafeInteger(person.activeAssignmentCount) && person.activeAssignmentCount >= 0 &&
      Array.isArray(person.qualifiedAssessments) && person.qualifiedAssessments.length > 0 &&
      person.qualifiedAssessments.every(a => nonempty(a?.assessmentId) && nonempty(a.code) && nonempty(a.name)) &&
      unique(person.qualifiedAssessments.map(a => a.assessmentId)) &&
      unique(person.qualifiedAssessments.map(a => a.code))) &&
    unique(data.items.map(person => person.assessorId));
}

export function visibleAssessors(items, selectedCode, key, ascending) {
  return items.filter(person => !selectedCode || person.qualifiedAssessments.some(a => codeKey(a) === selectedCode))
    .sort((a, b) => {
      const order = key === 'activeAssignmentCount' ? a[key] - b[key] : byText.compare(a[key], b[key]);
      return (ascending ? order : -order) || byText.compare(a.displayName, b.displayName) ||
        a.assessorId.localeCompare(b.assessorId);
    });
}

function qualifications(person, selected) {
  const tests = person.qualifiedAssessments;
  if (tests.length === 1) return element('span', tests[0].code + ' – ' + tests[0].name);
  const details = element('details');
  const summary = element('summary');
  const first = tests.find(a => codeKey(a) === selected) ?? tests[0];
  const preview = [first, tests.find(a => a !== first)].map(a => a.code).join(', ');
  summary.append(preview + (tests.length > 2 ? ' +' + (tests.length - 2) : ''),
    element('span', ' – alle ' + tests.length + ' toetsen van ' + person.displayName, 'sr'),
    lineIcon('m7 10 5 5 5-5'));
  const list = element('ul');
  for (const test of tests) list.append(element('li', test.code + ' – ' + test.name));
  details.append(summary, list);
  return details;
}

function message(error) {
  if (error.status === 502 || error.status === 200) return 'De gegevens van de beoordelaars zijn onvolledig of ongeldig.';
  if ([503, 504].includes(error.status)) return 'De brongegevens zijn tijdelijk niet beschikbaar.';
  return 'De centrale API is tijdelijk niet bereikbaar.';
}

export async function loadAssessors({ client, signal, user }) {
  const root = element('div', null, 'assessors');
  const form = element('form', null, 'session-filters');
  form.setAttribute('aria-label', 'Beoordelaars zoeken en filteren');
  function field(label, input, id) {
    const wrapper = element('div', null, 'session-field');
    const title = element('label', label);
    title.htmlFor = input.id = id;
    wrapper.append(title, input);
    form.append(wrapper);
    return input;
  }
  const search = field('Zoeken', element('input'), 'assessor-search');
  search.type = 'search';
  search.placeholder = 'Naam of personeelsnummer';
  const filter = field('Bevoegd voor', element('select'), 'assessor-assessment');
  const submit = element('button', 'Toepassen', 'primary');
  submit.type = 'submit';
  const clear = element('button', 'Wissen');
  clear.type = 'reset';
  form.append(submit, clear);

  const info = element('div', null, 'assessor-info');
  const count = element('strong');
  count.setAttribute('role', 'status');
  info.append(count, element('span', 'Actieve toewijzingen voor alle toetsen binnen ' + user.domain.name + '.', 'hint'));
  const results = element('section', null, 'session-results');
  results.setAttribute('aria-label', 'Beoordelaars');
  root.append(form, info, results);

  const scroll = element('div', null, 'session-scroll');
  const table = element('table');
  const head = table.createTHead().insertRow();
  const body = table.createTBody();
  scroll.append(table);
  let items, query = '', sort = 'displayName', ascending = true, controller;
  const columns = [['employeeNumber', 'Personeelsnummer'], ['displayName', 'Naam beoordelaar'],
    [null, 'Bevoegde toetsen'], ['activeAssignmentCount', 'Actieve toewijzingen']];
  for (const [key, label] of columns) {
    const th = element('th');
    th.scope = 'col';
    if (key) {
      const button = element('button', label);
      button.type = 'button';
      button.addEventListener('click', () => {
        ascending = key !== sort || !ascending;
        sort = key;
        render();
      });
      th.append(button);
    } else th.textContent = label;
    head.append(th);
  }

  function render() {
    if (!items) return;
    const visible = visibleAssessors(items, filter.value, sort, ascending);
    results.classList.toggle('panel', visible.length > 0);
    count.textContent = visible.length + (visible.length === 1 ? ' beoordelaar' : ' beoordelaars') +
      (query ? ' voor “' + query + '”' : '');
    if (!visible.length) {
      const explanation = !query && !filter.value ? 'Er zijn geen bevoegde beoordelaars in dit domein.' :
        !items.length ? 'Geen overeenkomst met de zoekopdracht. Pas de zoekterm aan of kies Wissen.' :
        'Geen overeenkomst met de gekozen toets. Kies een andere toets of kies Wissen.';
      results.replaceChildren(emptyState('Geen beoordelaars gevonden', explanation));
      return;
    }
    for (const [index, [key]] of columns.entries()) {
      if (!key) continue;
      const th = head.cells[index];
      const button = th.firstChild;
      th.removeAttribute('aria-sort');
      if (key === sort) th.setAttribute('aria-sort', ascending ? 'ascending' : 'descending');
      button.querySelector('svg')?.remove();
      button.append(lineIcon(key !== sort ? 'm8 9 4-4 4 4m-8 6 4 4 4-4' :
        ascending ? 'M12 19V5m-6 6 6-6 6 6' : 'M12 5v14m-6-6 6 6 6-6'));
    }
    const expanded = new Set([...body.querySelectorAll('details[open]')].map(d => d.closest('tr').dataset.assessorId));
    preserveView(results, () => {
      body.replaceChildren();
      for (const person of visible) {
        const row = body.insertRow();
        row.dataset.assessorId = person.assessorId;
        row.insertCell().textContent = person.employeeNumber;
        const name = element('th', person.displayName);
        name.scope = 'row';
        row.append(name);
        const tests = qualifications(person, filter.value);
        if (expanded.has(person.assessorId)) tests.open = true;
        row.insertCell().append(tests);
        row.insertCell().textContent = person.activeAssignmentCount;
      }
      if (!results.contains(scroll)) results.replaceChildren(scroll);
    });
  }

  async function update(retry) {
    controller?.abort();
    controller = new AbortController();
    const request = controller.signal;
    if (!retry) {
      results.classList.remove('panel');
      items = null;
      count.textContent = '';
      results.replaceChildren(loadingState('Beoordelaars laden…'));
    }
    results.setAttribute('aria-busy', 'true');
    try {
      const response = await client.getAssessors(query, { signal: request });
      if (signal.aborted || request.aborted) return;
      if (!validOverview(response)) throw new ApiError(502);
      items = response.items;
      const selection = filter.value;
      const options = new Map(items.flatMap(p => p.qualifiedAssessments.map(a => [codeKey(a), a])));
      const choices = [...options].sort(([a], [b]) => byText.compare(a, b))
        .map(([code, a]) => new Option(a.code + ' – ' + a.name, code));
      // A search or revocation can remove the last match. Never silently broaden the selection.
      if (selection && !options.has(selection)) choices.push(filter.selectedOptions[0]);
      filter.replaceChildren(new Option('Alle toetsen', ''), ...choices);
      filter.value = selection;
      render();
    } catch (error) {
      if (signal.aborted || request.aborted || error.name === 'AbortError') return;
      items = null;
      count.textContent = '';
      results.classList.remove('panel');
      results.replaceChildren(errorState(new Error(message(error)), () => retry ? retry() : update()));
      if (retry) throw error;
    } finally {
      if (!signal.aborted && !request.aborted) results.setAttribute('aria-busy', 'false');
    }
  }

  function apply() {
    const next = search.value.trim();
    if (next === query && items) return render();
    query = next;
    update();
  }
  form.addEventListener('submit', event => { event.preventDefault(); apply(); });
  filter.addEventListener('change', apply);
  form.addEventListener('reset', event => {
    event.preventDefault();
    search.value = filter.value = '';
    sort = 'displayName';
    ascending = true;
    apply();
    search.focus();
  });
  root.refreshLive = update;
  await update();
  return root;
}
