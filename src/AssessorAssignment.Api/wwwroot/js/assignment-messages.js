export const invalidResult = 'Ongeldig verwerkingsantwoord.';
export const unconfirmedResult = 'Uitkomst niet bevestigd.';
export const refreshedResult = 'De actuele gegevens zijn opnieuw opgehaald. Controleer deze voordat u verdergaat.';

export const failureLabels = Object.freeze({
  temporaryWriteConflict: 'De wijziging kon door gelijktijdige verwerking niet worden opgeslagen. Probeer deze deelname opnieuw.',
  revisionConflict: 'De deelname is gewijzigd. Controleer de actuele gegevens en bevestig opnieuw.',
  assessorNotQualified: 'Deze beoordelaar is niet meer bevoegd voor deze toets.',
  assessorNotCertified: 'Deze beoordelaar is niet meer gecertificeerd.',
  participationNotEnrolled: 'De student is niet meer ingetekend.',
  assignmentAlreadyExists: 'Er bestaat al een actieve toewijzing.',
  resourceNotFound: 'De deelname is niet beschikbaar.',
  missingSourceData: 'Benodigde brongegevens ontbreken.',
  sessionCancelled: 'Dit toetsmoment is geannuleerd.',
  sessionCompleted: 'Dit toetsmoment is afgerond.',
  assessorNotFound: 'Deze beoordelaar is niet beschikbaar.',
  noActiveAssignment: 'De deelname heeft geen actieve toewijzing meer.',
  invalidReplacementCandidate: 'Kies een andere beoordelaar.',
  missingTerminationReason: 'Vul een reden in.',
  duplicateParticipation: 'Deze deelname stond al in de opdracht.',
});

export const proposalLabels = Object.freeze({
  unknownWorkload: 'Bestaande toewijzingen onbekend. Wijs deelnemers afzonderlijk toe of ververs de deelnemerslijst.',
  incompleteCandidates: 'De kandidatenlijst is onvolledig.',
  invalidCandidates: 'Ongeldige kandidatenlijst.',
  staleAssignments: 'De toewijzingen zijn intussen gewijzigd. Ververs de deelnemerslijst en controleer de verdeling.',
  participationsChanged: 'De inschrijving of toewijzing is gewijzigd. Controleer de resterende deelnemers.',
  workloadChanged: 'De bestaande werkbelasting is gewijzigd.',
  eligibilityChanged: 'De bevoegdheden zijn gewijzigd.',
  choiceReleased: 'Een eerdere keuze is niet meer beschikbaar.',
  quantitiesReleased: 'Niet alle ingestelde aantallen zijn nog mogelijk.',
  choiceConflict: 'Deze keuze past niet bij de handmatig ingestelde aantallen.',
  selectionConflict: 'Deze selectie past niet bij de eerder ingestelde aantallen.',
});
