import { transferProblem } from './assignment-status.js';

const isEnrolled = row => row.enrollmentStatus === 'enrolled';
// A temporarily missing profile must not silently drop a selected active relationship.
export const selectable = row => !!row && (isEnrolled(row) || !!row.activeAssignment?.assignmentId);

// These two flags, keyed by attempt, are the only roster facts needed on return.
export function selectionFacts(rows) {
  return new Map(rows.map(row => [row.participationId, {
    enrolled: isEnrolled(row), assigned: !!row.activeAssignment,
  }]));
}

function reconcile(selected, before, current) {
  const removed = [];
  for (const id of selected) {
    const previous = before?.get(id), row = current.get(id);
    if (!selectable(row) || (previous && (previous.enrolled !== isEnrolled(row) ||
        (!previous.assigned && row.activeAssignment)))) {
      selected.delete(id);
      removed.push(id);
    }
  }
  return removed;
}

export function visibleParticipations(items, { q = '', assignmentFilter = '', assessorId = '', transferIssues = false } = {}) {
  const search = q.trim().toLowerCase();
  return items.filter(row => (!search || [row.student?.studentNumber, row.student?.displayName,
    row.activeAssignment?.assessor?.displayName].some(value => value?.toLowerCase().includes(search))) &&
    (!transferIssues || transferProblem(row)) &&
    (!assessorId || row.activeAssignment?.assessor?.assessorId === assessorId) &&
    (!assignmentFilter || (assignmentFilter === 'assigned' ? !!row.activeAssignment :
      assignmentFilter === 'withdrawn' ? row.enrollmentStatus === 'withdrawn' :
        isEnrolled(row) && !row.activeAssignment)));
}

/** Selection follows participations, including separate attempts and hidden rows. */
export function createParticipantSelection(items, selected = new Set(), initialSelection, previous) {
  const index = rows => new Map(rows.map(row => [row.participationId, row]));
  let byId = index(items);
  if (initialSelection) {
    selected.clear();
    for (const id of initialSelection) selected.add(id);
  }
  const removed = reconcile(selected, initialSelection ? undefined : previous, byId);

  function toggle(id, checked) {
    if (checked && selectable(byId.get(id))) selected.add(id);
    else selected.delete(id);
  }

  return {
    selected, toggle, removed,
    visible(rows, checked) { for (const row of rows.filter(isEnrolled)) toggle(row.participationId, checked); },
    clear() { selected.clear(); },
    rows() { return [...selected].map(id => byId.get(id)); },
    view(filters) {
      const rows = visibleParticipations(items, filters);
      const visible = new Set(rows.map(row => row.participationId));
      const hidden = [...selected].filter(id => !visible.has(id)).length;
      const eligible = rows.filter(isEnrolled);
      const checked = eligible.filter(row => selected.has(row.participationId)).length;
      return {
        rows, hidden,
        header: {
          disabled: !eligible.length,
          checked: !!eligible.length && checked === eligible.length,
          indeterminate: checked > 0 && checked < eligible.length,
        },
      };
    },
    refresh(current) {
      const next = index(current);
      const removed = reconcile(selected, selectionFacts(this.rows()), next);
      items = current;
      byId = next;
      return removed;
    },
  };
}
