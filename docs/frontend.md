# Frontend

The central API serves the application from [`wwwroot`](../src/AssessorAssignment.Api/wwwroot). It uses HTML, CSS and native JavaScript modules. The application loads without an npm installation or frontend build. The [setup guide](setup.md) describes the HTTP and example adapters. Follow the [demonstration guide](demo/README.md) to work through the screens with fictitious data.

## Navigation and demo identity

| Destination | URL fragment | Behavior |
| --- | --- | --- |
| `Dashboard` (S01) | `#dashboard` | Default view. Cards open the assessment session list and upcoming rows open the selected session. |
| `Toetsmomenten` (S02) | `#toetsmomenten` | Open a session by row, link or keyboard. Open a transfer reason link for a targeted roster. |
| `Toewijzingen` (S03) | `#toetsmomenten/{sessionId}` | The session roster opens under `Toetsmomenten`. The dialogs, details and results are part of this session view. |
| Current transfer issues | `#toetsmomenten/{sessionId}/overdrachtsproblemen` | Opens S03 with `Alleen overdrachtsproblemen` selected. Clearing this filter removes the suffix. |
| `Beoordelaars` | `#beoordelaars` | Scoped assessor list with qualification and active assignment counts. |

A legacy `#toewijzingen` link is rewritten to `#toetsmomenten`. The router accepts uppercase and lowercase UUIDs, normalizes the session ID and reads the transfer filter separately. A malformed session ID routes to S02. A well-formed session ID that is unknown or outside the active user's domain shows `Dit toetsmoment is niet beschikbaar voor de geselecteerde gebruiker.` The S02 search, filters, scroll position and originating focus are restored when returning from S03 if the originating row is still available. Browser Back and Forward follow the session fragments.

`Gebruiker` selects a fictional user and its domain. The selector remembers only the user ID in the tab's `sessionStorage` and revalidates it against the directory on reload. If the ID is unavailable, the first available demo user is selected. User changes clear selections, filters, dialogs and requests for the old context. A duplicated tab can inherit the initial preference and then select a different user independently. The [API](contracts/http-api.md) specifies how it resolves the demo header and enforces domain scope.

## Assessment and assignment screens

| Screen | User workflow |
| --- | --- |
| S01 `Dashboard` | Inspect current work and attention reasons, then open a scoped session list or an upcoming session. `Demodatum` identifies the configured calendar override. The [business rules](business-rules.md) define the card counts. |
| S02 `Toetsmomenten` | Search by assessment code or name. Apply a workload selection and assignment-status filter, or use `Wissen` to clear them. Progress describes currently valid assignments. A reason link such as `Overdracht mislukt` opens only current transfer problems for that session. |
| S03 `Toewijzingen` | Inspect participants, enrollment, local assignments, assignment validity and transfer problems. Regular attempts and resits are distinct participations. Search by student name, student number or assessor name and combine status, assessor and transfer filters. `Details` opens S06 independently of write eligibility. |
| S04 `Beoordelaar toewijzen` / `Beoordelaars toewijzen` | Select one unassigned participation for an individual action, or select several explicitly. Where available, `Alle deelnemers toewijzen` or `Resterende deelnemers toewijzen` opens a group proposal for eligible unassigned participants. Check the exact scope, select assessors, adjust quantities or individual choices, and confirm. Existing assignments are preserved. |
| S05 `Beoordelaar wijzigen` | With a current assignment selected, choose `Vervanging` for changed circumstances or `Correctie` for an earlier error. Select a different eligible assessor and enter a reason. For a group, review the explicit subset before confirming. |
| S06 participation details | Open `Details` for the current relationship, eligibility and transfer observation. Expand `Toewijzingshistorie` for relationship dates and `Wijzigingsoverzicht` for actor, time, action and reason. Return to the roster with the existing context. |
| S07 `Toewijzing beëindigen` | Review the chosen active relationships and enter a reason. Confirmation ends those relationships without selecting a successor. History remains available in S06. |
| S08 processing results | Review the result of the confirmed command. For bulk operations, inspect successful, unchanged and failed rows as reported. Select only outstanding or failed actions for recovery. A stored result and the external transfer have separate statuses. |

![Toewijzingen roster for the January Java Programming assessment session](images/current-assignments.png)

S03 select-all applies to visible enrolled rows. Explicitly selected rows hidden by filters stay selected and are counted separately. A withdrawn row can be selected for termination if it still has an active relationship. Incompatible selections disable actions and display a reason. Dialogs show the selected participation or group and offer cancellation. Keyboard focus stays inside a dialog and returns to the initiating control when possible. A pending submission prevents repeated confirmation.

On return from Details, S03 compares the enrollment and assignment flags saved for each selected participation with the new roster. A live read uses the same comparison. A new assignment or an enrollment change removes the affected attempt, even under a filter. The notice uses the current visible profile or a neutral label. S08 can explicitly hand a new set of failed attempts back to S03. No old table or profile is needed to reconcile the selection.

### Confirming a current choice

The [confirmation controller](../src/AssessorAssignment.Api/wwwroot/js/assignment-confirmation.js) owns the lifetime of S04, S05 and S07. Each action supplies the conditions for constructing its command. The controller checks them when rendering the button and again on submit. A new roster read interrupts candidate loading, including when a dialog opens during the read. An older response cannot make the form ready. Termination checks the active relationship and student profile locally.

```mermaid
stateDiagram-v2
    [*] --> loading
    loading --> checking
    checking --> ready: Valid choice and review
    ready --> checking: Choice incomplete
    ready --> sending: Explicit confirmation
    sending --> closed: Result or recovery screen
    sending --> finished: Screen could not open
    finished --> closed
    ready --> roster: Live read
    checking --> roster: Live read
    loading --> roster: Live read
    roster --> loading: Current roster
    closed --> [*]
```

Changing the selection or purpose restarts loading. Closing the dialog or leaving the user context cancels outstanding reads. The [client](../src/AssessorAssignment.Api/wwwroot/js/command-result.js) checks the request ID, ordered participation IDs, positions, outcomes and counts against the submitted body before showing S08. The example gallery has no submitted command. If the outcome is uncertain, the browser reads the current data and reports a successful refresh only after a valid response. Retrying a failed read sends another GET. A new command requires a new confirmation.

S04 group distribution uses the available candidates per participation. The dialog allows a proposed distribution, adjustments and reverting with `Opnieuw evenredig verdelen`. The [business rules](business-rules.md) describe the allocation algorithm and the effect of current counts and eligibility.

Searching the distribution changes only the visible rows. The confirmation button shows the size of the full group. Activate that button with Enter, Space or a click to submit an assignment, a change, a termination or a transfer retry. Input fields are separate from the confirmation form. Enter on a checkbox cannot submit the group. Space still toggles the checkbox and Enter in the reason field inserts a new line.

Check `Eerste poging` and `Herkansing` when the same student appears twice. Details, results and both transfer retry dialogs use participation IDs to distinguish attempts even if the response order changes. An unknown attempt has no attempt label. An unavailable, redacted result has no identifying details or recovery choice.

If a student profile is missing, S03 identifies the affected row and blocks termination for the selection. Reload the page after the source has been restored or explicitly select only the available rows. S06 also explains why termination is unavailable. The API rechecks each participation when it receives the command.

![S06 with assignment history and audit expanded after replacement](images/current-details.png)

## Assessor overview

`Beoordelaars` searches names and personnel numbers via the scoped API. The `Bevoegd voor` filter and sorting operate on the returned rows. Expand the assessment codes to see their names. `Actieve toewijzingen` is the current number of active local relationships within the selected domain. A count of zero is shown explicitly. See the [business rules](business-rules.md) for calculation boundaries.

## Live refresh, concurrent editing and recovery

- The HTTP frontend uses SignalR hints and then fetches the latest scoped data. Reconnection and returning to a visible tab can trigger catch-up. Local changes can update peers in Live HTTP. Source-event changes and external feedback require the full integration chain.
- S01 queues changes that arrive during a timer or retry request. A burst triggers one follow-up read. S06 refreshes the current names in history after a profile change or reconnection. A change to transfer status alone can update the transfer panel in place.
- Refreshing history alone leaves a failed roster's warning and retry deadline intact. Transient errors have at most three automatic retries. Changing the route or user cancels work for the previous view.
- When returning from S06 or S08, a change during the roster request triggers at most one catch-up read before displaying the list. Later changes are queued for the new view. Selection notices use only currently visible names.
- A name change updates the S06 retry confirmation without resetting the choice. A changed revision, event, observation or retry permission invalidates the choice. The browser rechecks the transfer immediately before sending.
- During S03 and S06, the app shows other fictional users with the same authorized session open. S04, S05 and S07 keep that visit while the dialog is open. S08 leaves the visit unless an edit is opened from recovery. Several tabs using the same identity count once for colleagues. A hidden tab still counts while it remains connected.
- Presence changes update the presence text independently of work in progress. Relevant business changes refresh data. The app preserves compatible selection, filters, focus and dialog input where possible. If a revision or eligibility changes the proposal, review the affected items before confirming again.
- HTTP or source read errors use an explicit retry state. Example mode must be selected explicitly with `?adapter=examples`. Unknown source facts remain unavailable and are excluded from actions that need them.
- After an interrupted write, reload current records before retrying. Previously committed rows remain recorded. Use S08 recovery for failed or outstanding local items. Use `Opnieuw aanbieden` in S06 or S08 for a current external observation that permits retry. Publication errors are handled by the outbox's automatic retry.
- To find current problems after leaving S08, follow an attention reason from S02 or apply `Alleen overdrachtsproblemen` in S03. This filter finds current failed publication, failed processing and expired feedback waits. Select `Details` to inspect the observation and its available action.

The demonstration date changes the calendar views while real event, audit and timeout timestamps continue to use the technical clock. See [setting the demo date](setup.md) and [SignalR contracts](contracts/messaging.md).

## Code entry points

| Module | Responsibility |
| --- | --- |
| [`app.js`](../src/AssessorAssignment.Api/wwwroot/js/app.js) and [`context.js`](../src/AssessorAssignment.Api/wwwroot/js/context.js) | Shell, route and user state, cancellation and scoped rendering. |
| [`client.js`](../src/AssessorAssignment.Api/wwwroot/js/client.js) | HTTP and example adapters. Adds the demo identity to scoped HTTP calls and rejects outdated responses. |
| [`participants.js`](../src/AssessorAssignment.Api/wwwroot/js/participants.js) and [`details.js`](../src/AssessorAssignment.Api/wwwroot/js/details.js) | Navigation and screen disposal for one session. Details owns focus and history refresh. |
| [`participant-roster.js`](../src/AssessorAssignment.Api/wwwroot/js/participant-roster.js), [`participant-selection.js`](../src/AssessorAssignment.Api/wwwroot/js/participant-selection.js) and [`participant-table.js`](../src/AssessorAssignment.Api/wwwroot/js/participant-table.js) | The roster connects filters and actions. Selection reconciles visible and hidden attempts by participation ID. The table renders those rows and handles keyboard input. |
| [`bulk-proposal.js`](../src/AssessorAssignment.Api/wwwroot/js/bulk-proposal.js) and [`distribute.js`](../src/AssessorAssignment.Api/wwwroot/js/distribute.js) | Eligibility, manual choices, fixed quantities and distribution. These calculations are independent of the browser and the network. |
| [`bulk-assignment.js`](../src/AssessorAssignment.Api/wwwroot/js/bulk-assignment.js), [`assignment-messages.js`](../src/AssessorAssignment.Api/wwwroot/js/assignment-messages.js) and [`components.js`](../src/AssessorAssignment.Api/wwwroot/js/components.js) | The group dialog renders proposals and submits reviewed commands. Shared messages translate error codes. Components provide common DOM construction and accessible controls. |
| [`live.js`](../src/AssessorAssignment.Api/wwwroot/js/live.js) and [`presence.js`](../src/AssessorAssignment.Api/wwwroot/js/presence.js) | Scoped refresh, reconnection and session presence lifecycle. |

Example mode uses [local JSON fixtures](examples/) with in-memory assignment state per tab. Technology and Business have fixture data. Reloading resets those assignments. The [testing guide](testing.md) covers the preview and Chromium regressions.

## Current captures

Captured against the Live HTTP Compose stack built from application revision [`20fb6d2`](https://github.com/JarnoGerrets/assessor-assignment-poc/commit/20fb6d2369aa18de3f083f29d12e77a2ec39fac5) on 30 December 2026. All captures use Chromium 145 at 1920 × 1080 CSS pixels, device scale 1, the `Demo Technology` user, the standard fictitious dataset and `Demodatum` set to 14 December 2026. The capture starts with an empty assignment database and makes synthetic writes for the January Java Programming session.

| Screen | Capture |
| --- | --- |
| S01 Dashboard | [Upcoming sessions and workload](images/current-dashboard.png) |
| S02 `Toetsmomenten` | [Assessment session list](images/current-sessions.png) |
| S03 `Toewijzingen` | [January Java Programming roster](images/current-assignments.png) |
| S04 | [Individual assignment confirmation](images/current-assign.png) |
| S04 group | [Group proposal with session presence](images/current-group.png) |
| S05 | [Replacement with a reason](images/current-change.png) |
| S06 | [Relationship history and audit](images/current-details.png) |
| S07 | [Termination confirmation](images/current-terminate.png) |
| S08 | [Locally processed assignment, pending publication](images/current-results.png) |
| `Beoordelaars` | [Assessor overview](images/current-assessors.png) |

See the [technical evidence](evidence/README.md) for historical captures, validation scope and the outstanding joint screen comparison.
