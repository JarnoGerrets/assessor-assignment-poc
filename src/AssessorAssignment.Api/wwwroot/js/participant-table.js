import { attemptLabel, studentLabel } from './assignment-dialog.js';
import { element as node, emptyState } from './components.js';
import { enrollmentStatus, statusLabel, transferProblem, transferStatus, validityStatus } from './assignment-status.js';
import { selectable } from './participant-selection.js';

const rowControls = '.participant-action-cell, a, button, input, label, select, textarea, summary, [contenteditable], [tabindex], [role="button"], [role="link"], [role="checkbox"]';

export function renderParticipantTable(results, { rows, header, items, selected, transferIssues,
  resetFilters, toggleVisible, toggle, showDetails }) {
  const total = node('p', `${rows.length} van ${items.length} deelnemers`, 'session-footer');
  total.setAttribute('role', 'status');
  if (!rows.length) {
    let empty;
    if (transferIssues && !items.some(transferProblem)) {
      empty = emptyState('Geen overdrachtsproblemen', 'Er zijn voor dit toetsmoment geen overdrachtsproblemen bekend.');
      const showAll = node('button', 'Alle deelnemers tonen');
      showAll.type = 'button';
      showAll.onclick = resetFilters;
      empty.append(showAll);
    } else if (items.length) {
      empty = emptyState('Geen deelnemers gevonden', 'Pas de zoekopdracht of filters aan, of kies Wissen.');
    } else {
      empty = emptyState('Geen deelnemers', 'Voor dit toetsmoment zijn geen deelnemers ontvangen.');
    }
    empty.className = 'participant-empty';
    results.replaceChildren(empty, total);
    return;
  }
  const scroll = node('div', undefined, 'session-scroll'); scroll.tabIndex = 0; scroll.setAttribute('role', 'region'); scroll.setAttribute('aria-label', 'Deelnemers; horizontaal scrollbaar');
  const table = node('table'); table.append(node('caption', 'Deelnemers en actuele toewijzingen', 'sr'));
  const head = node('thead'); const headers = node('tr');
  const all = node('input'); all.type = 'checkbox'; all.id = 'participant-select-all'; all.setAttribute('aria-label', 'Selecteer alle zichtbare ingetekende deelnemers');
  Object.assign(all, header);
  all.onchange = () => {
    toggleVisible(all.checked);
    results.querySelector('#participant-select-all')?.focus();
  };
  const selectHead = node('th'); selectHead.scope = 'col'; selectHead.append(all); headers.append(selectHead);
  for (const label of ['Studentnummer', 'Naam', 'Poging', 'Huidige beoordelaar', 'Inschrijving', 'Toewijzing', 'Geldigheid', 'Actie']) { const th = node('th', label); th.scope = 'col'; headers.append(th); }
  head.append(headers); const body = node('tbody');
  for (const row of rows) {
    const { participationId } = row;
    const canSelect = selectable(row);
    const tr = node('tr'); tr.dataset.participationId = participationId;
    const cell = (value, className) => { const td = node('td', undefined, className); td.append(value); tr.append(td); };
    const checkbox = node('input'); checkbox.type = 'checkbox'; checkbox.checked = selected.has(participationId); checkbox.disabled = !canSelect;
    tr.classList.toggle('is-selectable', canSelect);
    tr.classList.toggle('is-selected', checkbox.checked);
    const identity = row.student ? studentLabel(row.student, row.isResit) : 'deelnemer met ontbrekende brongegevens';
    checkbox.setAttribute('aria-label', `Selecteer ${identity}`);
    function updateSelection(isSelected) {
      const scrollLeft = scroll.scrollLeft;
      toggle(participationId, isSelected);
      results.querySelector('.session-scroll').scrollLeft = scrollLeft;
      [...results.querySelectorAll('tbody tr')].find(element => element.dataset.participationId === participationId)
        ?.querySelector('input').focus({ preventScroll: true });
    }
    checkbox.onchange = () => updateSelection(checkbox.checked);
    if (canSelect) {
      tr.onclick = event => {
        if (!tr.contains(event.target.closest(rowControls))) updateSelection(!selected.has(participationId));
      };
    }
    const name = node('div', row.student?.displayName ?? 'Brongegevens ontbreken');
    if (!row.student && row.activeAssignment) {
      name.append(node('small', 'Beëindigen niet mogelijk zonder studentprofiel.', 'participant-transfer'));
    }
    const problem = transferProblem(row);
    if (problem) {
      const label = transferStatus(problem);
      label.classList.add('participant-transfer');
      label.prepend(node('span', 'Externe overdracht: ', 'sr'));
      name.append(label);
    }
    cell(checkbox); cell(row.student?.studentNumber ?? 'Onbekend'); cell(name);
    cell(row.student ? attemptLabel(row.isResit) || '—' : '—');
    cell(row.activeAssignment ? row.activeAssignment.assessor?.displayName ?? 'Beoordelaar onbekend' : 'Geen');
    cell(enrollmentStatus(row.enrollmentStatus));
    cell(statusLabel(row.activeAssignment ? 'Toegewezen' : 'Zonder toewijzing'));
    cell(validityStatus(row.assignmentValidity));
    const details = node('button', 'Details'); details.type = 'button';
    details.onclick = () => showDetails(participationId);
    cell(details, 'participant-action-cell'); body.append(tr);
  }
  table.append(head, body); scroll.append(table);
  results.replaceChildren(scroll, total);
}
