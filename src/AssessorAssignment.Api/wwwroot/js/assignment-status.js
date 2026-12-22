const transferStates = {
  pendingPublication: ['Wacht op publicatie', 'warning'],
  awaitingFeedback: ['Wacht op terugmelding', 'warning'],
  confirmed: ['Externe verwerking bevestigd', 'positive'],
  failed: ['Externe verwerking mislukt', 'negative'],
  unconfirmed: ['Externe verwerking onbevestigd', 'warning'],
  notApplicable: ['Geen overdracht van toepassing', 'neutral'],
};

export const transferLabels = Object.freeze(Object.fromEntries(
  Object.entries(transferStates).map(([key, [label]]) => [key, label]),
));

export function statusLabel(label, tone = 'neutral') {
  const status = document.createElement('span');
  status.className = `status-label tone-${tone}`;
  status.textContent = label;
  return status;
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
