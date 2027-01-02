import { renderResults } from './results.js';
import { readRoster, validateRoster } from './roster-read.js';
import { openAssignment } from './assign.js';
import { openBulkAssignment } from './bulk-assignment.js';
import { assignmentScope } from './bulk-proposal.js';
import { proposalLabels, refreshedResult } from './assignment-messages.js';
import { changeAvailability, openParticipationChange } from './change.js';
import { element as node, errorState, loadingState } from './components.js';
import { loadDetails } from './details.js';
import { actionAvailability, renderParticipants } from './participant-roster.js';
import { createParticipantSelection } from './participant-selection.js';

export async function loadParticipants({ client, context, signal, requestRefresh, rosterApplied, rosterDetails = false, exampleTools = false, initialFilters = {}, initialSelection, interrupted }) {
  // One owner for this route, including the return from details and results.
  // Carry selection flags, never the old roster or student profiles.
  let currentScreen;
  let navigation = 0;
  let returning;
  const state = { filters: initialFilters };
  const sessionId = context.sessionId;
  const scope = { ...context.capture(), client, context, onResult: async (result, message, command, participationId) => {
    scope.assertCurrent();
    const returnToOrigin = participationId ? () => showDetails(participationId, !result) : returnToParticipants;
    if (!result) {
      const notice = node('p', message, 'panel');
      notice.setAttribute('role', 'status');
      const refresh = async () => {
        let destination;
        try {
          destination = await returnToOrigin([], undefined, command?.bulk ? command : undefined);
          if (destination) notice.textContent = `${message} ${refreshedResult}`;
        } catch (error) {
          if (scope.signal.aborted) return;
          destination = errorState(error, event => {
            event.currentTarget.disabled = true;
            refresh();
          });
          replace(destination);
        }
        if (!destination) return;
        destination.prepend(notice);
        destination.tabIndex = -1;
        destination.focus();
        return destination;
      };
      return refresh();
    }
    const screen = renderResults({ result, command, context, session: state.session, onReturn: returnToOrigin,
      // The read-only contract gallery is independent of the adapter's current assignments.
      client: !command && client.mode === 'examples' ? null : client,
      returnLabel: participationId ? 'Terug naar deelname' : undefined,
      onHandoff: participationId ? null : returnToParticipants,
      recoverMultiple: command?.bulk,
      onRecover: async (ids, trigger) => {
        scope.assertCurrent();
        const refresh = screen.refreshLive;
        let invalidated = false;
        // A hint also invalidates a recovery on an all-failed result (no transfers).
        screen.refreshLive = options => {
          invalidated = true;
          return refresh?.(options);
        };
        let current;
        try {
          current = await readRoster(scope.signal, client.getParticipations(sessionId));
          scope.assertCurrent();
        } finally {
          screen.refreshLive = refresh;
        }
        if (!current || invalidated || screen !== currentScreen)
          throw new Error('De deelname is intussen gewijzigd. Beoordeel de selectie opnieuw.');
        validate(current);
        const byId = new Map(current.items.map(row => [row.participationId, row]));
        if (command?.bulk && ids.length > 1) {
          const rows = ids.map(id => byId.get(id));
          const reason = actionAvailability(rows, 'assign');
          if (reason) throw new Error(reason);
          const snapshot = assignmentScope(current.session, current.items, scope.user);
          if (!snapshot.complete) throw new Error(proposalLabels.unknownWorkload);
          const selected = new Set(ids);
          openBulkAssignment({ client, context, session: current.session, participations: rows, trigger,
            snapshot, onResult: scope.onResult,
            intended: new Map(command.items.filter(item => selected.has(item.participationId)).map(item => [item.participationId, item.assessorId])) });
          return;
        }
        const row = byId.get(ids[0]);
        if (command && command.kind !== 'assign') {
          const previous = command.items.find(item => item.participationId === ids[0]);
          if (!row?.activeAssignment || row.activeAssignment.assignmentId !== previous?.expectedActiveAssignmentId) {
            throw new Error('De huidige toewijzing is gewijzigd. Ga terug om de actuele toewijzing te beoordelen.');
          }
          const reason = changeAvailability([row], command.kind);
          if (reason) throw new Error(reason);
          openParticipationChange({ client, context, session: current.session, participation: row, kind: command.kind,
            onResult: (result, message, change) => scope.onResult(result, message, change, participationId), trigger });
          return;
        }
        const reason = actionAvailability(row ? [row] : [], 'assign');
        if (reason) throw new Error(reason);
        openAssignment({ client, context, session: current.session, participation: row, onResult: scope.onResult, trigger });
      } });
    return show(screen);
  } };
  function replace(screen, refresh = false) {
    scope.assertCurrent();
    // A live update to the same details may finish while the user is returning.
    if (!refresh) navigation++;
    currentScreen?.dispose?.();
    currentScreen?.replaceWith(screen);
    currentScreen = screen;
  }
  function replaceDetails(previous, replacement) {
    if (returning?.screen === previous) {
      returning.invalidated = true;
      replacement.dispose?.();
      return false;
    }
    if (scope.signal.aborted || currentScreen !== previous || !previous.isConnected) {
      replacement.dispose?.();
      return false;
    }
    replace(replacement, true);
    return true;
  }
  function show(screen, focus = screen) {
    replace(screen);
    screen.tabIndex = -1;
    focus.tabIndex = -1;
    focus.focus();
    return screen;
  }
  async function returnToParticipants(ids, focusId, pendingCommand) {
    const screen = currentScreen;
    const refresh = screen.refreshLive;
    const pending = returning = { screen, invalidated: false };
    // Keep the originating details/result screen and its error target until
    // navigation succeeds. Hints during the read belong to the incoming list.
    screen.returningToParticipants = true;
    const reading = readParticipants(ids, focusId, pendingCommand, pending);
    screen.refreshLive = options => {
      pending.invalidated = true;
      pending.consumePending = options?.consumePending;
      // A retry is satisfied only when the replacement roster actually arrives.
      return reading.then(Boolean, () => false);
    };
    try { return await reading; }
    finally {
      if (returning === pending) returning = null;
      delete screen.returningToParticipants;
      screen.refreshLive = refresh;
      // The S08 initial transfer check may have fallen inside a failed return.
      const resumeResults = currentScreen === screen && refresh && screen.matches('.processing-results');
      if ((pending.invalidated || resumeResults) && !scope.signal.aborted) requestRefresh?.();
    }
  }
  async function readParticipants(ids, focusId, pendingCommand, pending) {
    const request = navigation;
    let response = await client.getParticipations(sessionId, {}, { signal });
    scope.assertCurrent();
    if (request !== navigation) return;
    validate(response);
    // At most one catch-up before navigating. The live queue handles later changes.
    if (pending?.invalidated) {
      pending.consumePending?.();
      pending.invalidated = false;
      let current;
      try {
        current = await client.getParticipations(sessionId, {}, { signal });
        scope.assertCurrent();
        if (request !== navigation) return;
        validate(current);
      } catch (error) {
        // The original screen still needs the hint consumed by this failed read.
        pending.invalidated = true;
        throw error;
      }
      const selection = createParticipantSelection(response.items, new Set(context.selections), ids, state.selection);
      state.removed = [...selection.removed, ...selection.refresh(current.items)];
      ids = selection.selected;
      response = current;
    }
    const fresh = createRoster(response, ids, pendingCommand);
    if (currentScreen) show(fresh);
    else replace(fresh);
    if (pending) rosterApplied?.();
    if (focusId) {
      const row = [...fresh.querySelectorAll('tbody tr')].find(row => row.dataset.participationId === focusId);
      (row?.querySelector('button') ?? fresh.querySelector('#participant-issues')).focus();
    }
    return fresh;
  }
  function createRoster(response, initialSelection, interrupted) {
    const lifetime = new AbortController();
    const rosterScope = {
      ...scope,
      signal: AbortSignal.any([lifetime.signal, scope.signal]),
      assertCurrent() {
        scope.assertCurrent();
        lifetime.signal.throwIfAborted();
      },
    };
    const { screen, update } = renderParticipants({ scope: rosterScope, state, response, sessionId,
      exampleTools, showDetails, initialSelection, interrupted });
    screen.dispose = () => lifetime.abort();
    screen.refreshLive = async () => {
      if (rosterScope.signal.aborted) return;
      const pending = client.getParticipations(sessionId, {}, { signal: rosterScope.signal });
      const data = await readRoster(scope.signal, pending);
      if (!data || rosterScope.signal.aborted || currentScreen !== screen || !screen.isConnected) return false;
      validate(data);
      const dialog = document.querySelector('dialog[open]');
      if (dialog?.dataset.submitted) return;
      update(data);
      // An unchanged roster can still have new candidates.
      await dialog?.refreshLive?.(data);
    };
    return screen;
  }

  async function showDetails(participationId, recovering = false) {
    const pending = show(loadingState('Deelname laden…'));
    pending.dataset.openingDetails = '';
    let invalidated = false;
    pending.refreshLive = () => { invalidated = true; };
    window.scrollTo(0, 0);
    let screen;
    try {
      screen = await loadDetails({ client, context, sessionId, participationId, rosterDetails, recovering,
        onReplace: replaceDetails,
        onBack: () => returnToParticipants(undefined, participationId),
        onRetry: () => showDetails(participationId),
        onResult: (result, message, command) => scope.onResult(result, message, command, participationId),
      });
      if (scope.signal.aborted || currentScreen !== pending) {
        screen.dispose?.();
        return;
      }
      show(screen, screen.querySelector('#participation-title'));
      if (invalidated) await screen.refreshLive?.();
      return currentScreen;
    } catch (error) {
      if (scope.signal.aborted || currentScreen !== (screen ?? pending)) return;
      if (recovering) throw error;
      return show(errorState(error, () => showDetails(participationId)));
    }
  }
  function validate(response) {
    validateRoster(response, sessionId, rosterDetails && scope.user.domain.domainId);
  }
  return readParticipants(initialSelection, undefined, interrupted);
}
