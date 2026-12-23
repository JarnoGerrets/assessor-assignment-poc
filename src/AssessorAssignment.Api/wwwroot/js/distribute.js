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

/**
 * An edge moves one automatic choice to another eligible assessor. Search
 * forward for a recipient or backward for a donor. A path changes the counts
 * at its endpoints only. Its length is the number of participants moved.
 */
export function proposalTransfers(proposal, eligibility, selected, existing, manual) {
  const outgoing = new Map([...selected].map(id => [id, new Map()]));
  const incoming = new Map([...selected].map(id => [id, new Map()]));
  const counts = countAssignments(proposal);
  const loads = id => (existing.get(id) ?? 0) + (counts.get(id) ?? 0);
  for (const id of [...proposal.keys()].sort()) {
    if (manual.has(id)) continue;
    const from = proposal.get(id);
    for (const to of [...eligibility.get(id)].sort()) {
      if (from === to || !selected.has(to) || outgoing.get(from).has(to)) continue;
      const edge = { id, from, to };
      outgoing.get(from).set(to, edge);
      incoming.get(to).set(from, edge);
    }
  }

  return (assessor, step, canUseEndpoint) => {
    const graph = step === 1 ? incoming : outgoing;
    const queue = [{ id: assessor, distance: 0 }];
    const predecessor = new Map([[assessor, null]]);
    let best;
    for (let index = 0; index < queue.length; index++) {
      const entry = queue[index];
      const { id, distance } = entry;
      if (best && distance > best.distance) break;
      if (distance && canUseEndpoint(id)) {
        const preference = best ? step * (loads(id) - loads(best.id)) : 1;
        if (preference > 0 || (preference === 0 && id < best.id)) best = entry;
      }
      if (best) continue;
      for (const candidate of [...graph.get(id).keys()].sort()) {
        if (predecessor.has(candidate)) continue;
        predecessor.set(candidate, { previous: id, edge: graph.get(id).get(candidate) });
        queue.push({ id: candidate, distance: distance + 1 });
      }
    }
    if (!best) return null;
    const moves = [];
    for (let id = best.id; id !== assessor;) {
      const { previous, edge } = predecessor.get(id);
      moves.push([edge.id, edge.to]);
      id = previous;
    }
    return moves;
  };
}

/** Match fixed quantities while keeping the current proposal where possible. */
export function keepQuantities(proposal, eligibility, selected, existing, manual, quantities) {
  const adjusted = new Map(proposal);
  let counts = countAssignments(adjusted);
  for (const assessor of [...quantities.keys()].sort()) {
    const target = quantities.get(assessor);
    while ((counts.get(assessor) ?? 0) !== target) {
      const step = Math.sign(target - (counts.get(assessor) ?? 0));
      const transfer = proposalTransfers(adjusted, eligibility, selected, existing, manual);
      const moves = transfer(assessor, step, other => !quantities.has(other) ||
        step * ((counts.get(other) ?? 0) - quantities.get(other)) > 0);
      if (!moves) return null;
      for (const [id, to] of moves) adjusted.set(id, to);
      counts = countAssignments(adjusted);
    }
  }
  return adjusted;
}
