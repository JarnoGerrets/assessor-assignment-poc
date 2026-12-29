import { lineIcon } from './components.js';

export const readinessLabels = Object.freeze({
  fullyAssigned: 'Volledig toegewezen',
  partiallyAssigned: 'Deels toegewezen',
  notAssigned: 'Niet toegewezen',
  noParticipants: 'Geen deelnemers',
  unavailable: 'Brongegevens onbeschikbaar',
});

const transferStates = {
  pendingPublication: ['Wacht op verzending', 'waiting'],
  awaitingFeedback: ['Wacht op bevestiging', 'waiting'],
  confirmed: ['Bevestigd', 'positive'],
  failed: ['Verwerking mislukt', 'negative'],
  publicationFailed: ['Verzending mislukt', 'negative'],
  unconfirmed: ['Bevestiging uitgebleven', 'warning'],
  notApplicable: ['Niet van toepassing', 'neutral'],
  superseded: ['Inmiddels gewijzigd', 'neutral'],
  unavailable: ['Status niet beschikbaar', 'warning'],
};

export function transferKind(transfer) {
  if (!transfer || !Object.hasOwn(transferStates, transfer.status)) return 'unavailable';
  return transfer.status === 'failed' && transfer.errorCode === 'publicationFailed' ? 'publicationFailed' : transfer.status;
}

// S03 only shows problems for the current participation and assignment revision.
export function transferProblem({ transfer, participationId, revision }) {
  if (!transfer || transfer.participationId !== participationId || transfer.revision !== revision) return null;
  return transfer.status === 'failed' || transfer.status === 'unconfirmed' ? transferKind(transfer) : null;
}

export const transferLabels = Object.freeze(Object.fromEntries(
  Object.entries(transferStates).map(([key, [label]]) => [key, label]),
));

export function statusLabel(label, tone = 'neutral') {
  const status = document.createElement('span');
  status.className = `status-label tone-${tone}`;
  status.textContent = label;
  return status;
}

export function assignmentProgress(session) {
  const container = document.createElement('div');
  container.className = 'assignment-progress';
  const { enrolledParticipantCount: total, validAssignmentCount: assigned, sourceInformation, readiness } = session;
  if (sourceInformation !== 'complete' || readiness === 'unavailable') {
    container.append(statusLabel(readinessLabels.unavailable, 'warning'));
  } else if (readiness === 'noParticipants') {
    container.append(statusLabel(readinessLabels.noParticipants));
  } else if (!Object.hasOwn(readinessLabels, readiness) || !Number.isInteger(total) || total <= 0 ||
      !Number.isInteger(assigned) || assigned < 0 || assigned > total) {
    container.append(statusLabel('Voortgang onbekend', 'warning'));
  } else {
    const text = `${assigned} van ${total} toegewezen`;
    const complete = assigned === total;
    const count = document.createElement('span');
    count.className = 'assignment-progress-count';
    count.textContent = assigned === 0 ? 'Nog niet toegewezen' : complete ? readinessLabels.fullyAssigned : text;
    container.append(count);
    if (assigned === 0 || complete) {
      container.classList.add(complete ? 'tone-positive' : 'tone-neutral');
      if (complete) count.prepend(lineIcon('m5 12 4 4L19 6'));
      const actualCount = document.createElement('span');
      actualCount.className = 'sr';
      actualCount.textContent = ` (${text})`;
      container.append(actualCount);
    } else {
      container.classList.add('tone-warning');
      const bar = document.createElement('progress');
      bar.max = total;
      bar.value = assigned;
      bar.setAttribute('aria-label', text);
      container.append(bar);
    }
  }
  return container;
}

export function transferStatus(status) {
  return statusLabel(...(transferStates[status] ?? ['Overdrachtstatus onbekend', 'warning']));
}

export function validityStatus(validity) {
  const states = {
    valid: ['Geldig', 'positive'], invalid: ['Ongeldig', 'negative'],
    notAssigned: ['Niet van toepassing', 'neutral'],
  };
  return statusLabel(...(states[validity] ?? ['Geldigheid onbekend', 'warning']));
}

export function enrollmentStatus(enrollment) {
  const labels = { enrolled: 'Ingetekend', withdrawn: 'Uitgetekend' };
  return statusLabel(labels[enrollment] ?? 'Inschrijving onbekend', labels[enrollment] ? 'neutral' : 'warning');
}
