import { countAssignments, distribute, keepQuantities, proposalTransfers } from './distribute.js';

const validRevision = value => (Number.isSafeInteger(value) && value >= 0) ||
  (typeof value === 'bigint' && value >= 0n && value <= 9223372036854775807n);
export const openParticipation = row => row.enrollmentStatus === 'enrolled' && row.activeAssignment === null &&
  row.assignmentValidity === 'notAssigned' && row.availableActions?.includes('assign');

export function assignmentScope(session, rows, user) {
  const active = rows.filter(row => row.activeAssignment);
  const enrolled = rows.filter(row => row.enrollmentStatus === 'enrolled');
  const complete = session.sourceInformation === 'complete' && !!user?.domain?.domainId &&
    session.domain?.domainId === user.domain.domainId && session.enrolledParticipantCount === enrolled.length &&
    session.validAssignmentCount === enrolled.filter(row => row.assignmentValidity === 'valid').length &&
    new Set(rows.map(row => row.participationId?.toLowerCase())).size === rows.length &&
    rows.every(row => row.participationId && row.sessionId === session.sessionId && row.student &&
      ['enrolled', 'withdrawn'].includes(row.enrollmentStatus) && Array.isArray(row.availableActions) &&
      (row.activeAssignment === null ? row.assignmentValidity === 'notAssigned' :
        row.activeAssignment?.assessor?.assessorId && ['valid', 'invalid'].includes(row.assignmentValidity)));
  return {
    complete,
    active: new Map(active.map(row => [row.participationId, row.activeAssignment.assignmentId])),
    remaining: complete ? rows.filter(openParticipation) : [],
    retained: complete ? active.length : null,
    existing: countAssignments(new Map(active.map(row =>
      [row.participationId, row.activeAssignment.assessor?.assessorId]))),
  };
}

export function assignmentItems(rows, proposal, candidates, selected, sessionId) {
  const ids = new Set(rows.map(row => row.participationId?.toLowerCase()));
  if (!ids.size || ids.has(undefined) || ids.has('') || ids.size !== rows.length || proposal.size !== rows.length) return null;
  const items = [];
  for (const row of rows) {
    const { participationId } = row;
    const assessorId = proposal.get(participationId);
    const entry = candidates.get(participationId);
    if (row.sessionId !== sessionId || !openParticipation(row) || !selected.has(assessorId) ||
        !entry?.ids.has(assessorId) || !validRevision(entry.revision) || entry.revision !== row.revision) return null;
    items.push({ participationId, assessorId, expectedRevision: entry.revision });
  }
  return items;
}

// The session response also contains participants outside the frozen selection.
export function groupCandidates(group, rows, snapshot) {
  if (!Array.isArray(group?.items) || group.totalCount !== group.items.length)
    return { error: 'incompleteCandidates' };
  const byId = new Map(group.items.map(row => [row?.participationId, row]));
  if (byId.size !== group.items.length || byId.has(undefined)) return { error: 'invalidCandidates' };
  const stale = { error: 'staleAssignments' };
  // An assignment outside the selection can also change the starting load.
  for (const [id, active] of snapshot.active) if (byId.get(id)?.activeAssignmentId !== active) return stale;
  for (const row of group.items) if (row.activeAssignmentId && !snapshot.active.has(row.participationId)) return stale;

  const candidates = new Map(), assessors = new Map();
  for (const row of rows) {
    const response = byId.get(row.participationId);
    if (!response || response.purpose !== 'assign' || !Array.isArray(response.items) ||
        response.totalCount !== response.items.length || !validRevision(response.currentRevision) ||
        !response.items.every(item => item?.assessorId && item.displayName)) return { error: 'invalidCandidates' };
    if (response.currentRevision !== row.revision || response.activeAssignmentId !== null) return stale;
    const ids = new Set();
    if (!response.unavailableReason) for (const item of response.items) {
      assessors.set(item.assessorId, item.displayName);
      ids.add(item.assessorId);
    }
    candidates.set(row.participationId, { ids, revision: response.currentRevision, unavailableReason: response.unavailableReason });
  }
  return { candidates, assessors };
}

// Only changes that affect this proposal may reset the review or redistribute rows.
export function reconcileProposal(state, next, rows, loaded, intended) {
  let { selected, manual, quantities } = state;
  const previous = state.candidates;
  const existingChanged = next.existing.size !== state.snapshot.existing.size ||
    [...next.existing].some(([id, n]) => state.snapshot.existing.get(id) !== n);
  const changedRows = rows.length !== state.participations.length || rows.some((row, i) =>
    row.participationId !== state.participations[i]?.participationId || row.revision !== state.participations[i]?.revision);
  const changedEligibility = previous && rows.some(({ participationId: id }) => {
    const before = previous.get(id)?.ids, after = loaded.candidates.get(id).ids;
    return [...selected].some(a => before?.has(a) !== after.has(a));
  });
  const eligibility = new Map([...loaded.candidates].map(([id, entry]) => [id, entry.ids]));
  if (!previous) {
    manual = new Map(intended);
    selected = new Set(manual.values());
  }
  const oldManual = manual.size, oldQuantities = quantities.size;
  selected = new Set([...selected].filter(id => loaded.assessors.has(id)));
  manual = new Map([...manual].filter(([id, a]) => eligibility.get(id)?.has(a)));
  quantities = new Map([...quantities].filter(([id]) => selected.has(id)));
  const recalculate = !previous || changedRows || existingChanged || changedEligibility;
  let adjusted = state.proposal;
  if (recalculate) {
    const automatic = distribute(eligibility, selected, next.existing, manual);
    adjusted = keepQuantities(automatic, eligibility, selected, next.existing, manual, quantities);
    if (!adjusted) {
      // Retain every still feasible constraint in the order the user entered it.
      const retained = new Map();
      adjusted = automatic;
      for (const [id, value] of quantities) {
        const attempt = keepQuantities(adjusted, eligibility, selected, next.existing, manual,
          new Map(retained).set(id, value));
        if (attempt) { retained.set(id, value); adjusted = attempt; }
      }
      quantities = retained;
    }
  }
  const warnings = [];
  if (changedRows) warnings.push('participationsChanged');
  if (existingChanged) warnings.push('workloadChanged');
  if (changedEligibility) warnings.push('eligibilityChanged');
  if (oldManual !== manual.size) warnings.push('choiceReleased');
  if (oldQuantities !== quantities.size) warnings.push('quantitiesReleased');
  const blocked = [...eligibility.values()].filter(ids => !ids.size).length;
  return { snapshot: next, participations: rows, candidates: loaded.candidates, eligibility,
    selected, manual, quantities, proposal: adjusted, warnings, blocked };
}

// Only participants in the original group can reappear. An interrupted command
// also freezes the revision that was reviewed before the interruption.
export function remainingGroup(original, snapshot, recoveryRevisions) {
  const open = new Map(snapshot.remaining.map(row => [row.participationId, row]));
  return original.map(id => open.get(id)).filter(row => row &&
    (!recoveryRevisions || row.revision === recoveryRevisions.get(row.participationId)));
}

// Edits are proposals themselves. The caller can decline a destructive change
// without having to reconstruct earlier choices or quantities.
export function selectAssessor(state, id, checked) {
  const { eligibility, snapshot } = state;
  const selected = new Set(state.selected);
  const manual = new Map(state.manual);
  const quantities = new Map(state.quantities);
  if (checked) selected.add(id);
  else {
    selected.delete(id);
    quantities.delete(id);
    for (const [participant, assessor] of manual) if (assessor === id) manual.delete(participant);
  }
  const automatic = distribute(eligibility, selected, snapshot.existing, manual);
  const proposal = keepQuantities(automatic, eligibility, selected, snapshot.existing, manual, quantities);
  if (!proposal) return { error: 'selectionConflict' };
  return {
    next: { ...state, selected, manual, quantities, proposal },
    releasesManual: manual.size < state.manual.size,
    releasesQuantity: quantities.size < state.quantities.size,
  };
}

export function chooseAssessor(state, participant, assessor) {
  const { selected, eligibility, snapshot, quantities } = state;
  if (!selected.has(assessor) || !eligibility.get(participant)?.has(assessor)) return { error: 'unavailableChoice' };
  const manual = new Map(state.manual).set(participant, assessor);
  const requested = new Map(state.proposal).set(participant, assessor);
  const proposal = keepQuantities(requested, eligibility, selected, snapshot.existing, manual, quantities);
  if (!proposal) return { error: 'choiceConflict' };
  return { next: { ...state, manual, proposal } };
}

export function resetProposal(state) {
  const proposal = distribute(state.eligibility, state.selected, state.snapshot.existing);
  return { ...state, manual: new Map(), quantities: new Map(), proposal };
}

export function reviewProposal(state, sessionId) {
  const { participations, proposal, candidates, selected, eligibility, snapshot, manual, quantities } = state;
  const valid = !!assignmentItems(participations, proposal, candidates, selected, sessionId);
  const counts = countAssignments(proposal);
  const transfer = valid && proposalTransfers(proposal, eligibility, selected, snapshot.existing, manual);
  return {
    valid, counts, missing: participations.length - proposal.size,
    // Search once per control. Copy the full proposal only for the chosen move.
    adjustment(id, step) {
      if (!transfer || !selected.has(id)) return null;
      const moves = transfer(id, step, other => !quantities.has(other));
      if (!moves) return null;
      return () => ({
        ...state,
        quantities: new Map(quantities).set(id, (counts.get(id) ?? 0) + step),
        proposal: new Map([...proposal, ...moves]),
      });
    },
  };
}
