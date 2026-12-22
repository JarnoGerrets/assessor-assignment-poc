/**
 * Maximize the number of assigned participants, then minimize the sum of squared
 * assessor loads. Manual choices are fixed. Each augmenting path adds one to the
 * least-loaded reachable assessor, possibly moving earlier automatic choices.
 */
export function distribute(eligibility, selected, existing = new Map(), manual = new Map()) {
  const eligible = new Map([...eligibility].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
    .map(([id, candidates]) => [id, [...candidates].filter(candidate => selected.has(candidate)).sort()]));
  const proposal = new Map();
  const movable = new Map([...selected].map(id => [id, new Set()]));
  const loads = new Map([...selected].map(id => [id, existing.get(id) ?? 0]));
  for (const [id, assessor] of manual) {
    if (!eligible.get(id)?.includes(assessor)) continue;
    proposal.set(id, assessor);
    loads.set(assessor, loads.get(assessor) + 1);
  }

  for (const [id, candidates] of eligible) {
    if (proposal.has(id) || !candidates.length) continue;
    const queue = [...candidates];
    const predecessor = new Map(candidates.map(assessor => [assessor, id]));
    let target = queue[0];
    for (let index = 0; index < queue.length; index++) {
      const assessor = queue[index];
      if (loads.get(assessor) < loads.get(target)) target = assessor;
      for (const occupied of movable.get(assessor)) {
        for (const alternative of eligible.get(occupied)) {
          if (predecessor.has(alternative)) continue;
          predecessor.set(alternative, occupied);
          queue.push(alternative);
        }
      }
    }

    loads.set(target, loads.get(target) + 1);
    while (target !== undefined) {
      const participant = predecessor.get(target);
      const previous = proposal.get(participant);
      movable.get(previous)?.delete(participant);
      proposal.set(participant, target);
      movable.get(target).add(participant);
      target = previous;
    }
  }
  return proposal;
}

export function countAssignments(proposal) {
  const counts = new Map();
  for (const assessor of proposal.values()) counts.set(assessor, (counts.get(assessor) ?? 0) + 1);
  return counts;
}
