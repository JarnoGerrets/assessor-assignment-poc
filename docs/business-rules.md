# Business rules

These rules describe the live API and browser. The browser's example mode uses fixtures to demonstrate interactions and documented responses. See [Setup](setup.md) for mode selection, [Frontend](frontend.md) for the screens and [HTTP API](contracts/http-api.md) for request and response schemas.

## Scope and eligibility

- The API resolves the selected demo user from `X-Demo-User-Id` and uses the user's domain when calling the sources. The domain comes from the configured demo directory. An unknown or out-of-domain participation is unavailable to the user. For a bulk command, its row reports `resourceNotFound` without student details, assignment state, revision or transfer details.
- The unit of work is the participation in a particular assessment session. The same student can have separate participations, including a resit. Each participation has at most one active assignment.

### Decision matrix

The table describes `availableActions` on the roster and details responses. The roster offers initial assignment and changes. The details screen offers changes and termination for active relationships. The table assumes a visible participation, a student profile, enrollment in a scheduled session, a certified assessor explicitly qualified for this assessment, matching local state and a valid reason where required. Each row changes the stated facts only. An alternative is an eligible assessor other than the incumbent. Transfer retry is independent.

| Facts | Actions when open | Actions with an active assignment | API result on confirmation |
| --- | --- | --- | --- |
| An alternative is available | `assign` | `replace`, `correct`, `terminate` | Each offered action returns `processed`. Without an active assignment the three change actions return `noActiveAssignment`. |
| Incumbent is the only eligible assessor | — | `terminate` | Create with that assessor returns `unchanged`. Replace or correct with the incumbent returns `invalidReplacementCandidate`. Create with a different assessor returns `assignmentAlreadyExists`. |
| Withdrawn | None | `terminate` | Create on an open row, replace or correct returns `participationNotEnrolled`. Termination succeeds. |
| Cancelled or completed session | None | `terminate` | Create on an open row, replace or correct returns `sessionCancelled` or `sessionCompleted`. Termination succeeds. |
| Student profile missing | None | None | All four commands return `missingSourceData` for that row. |
| Unknown status text or numeric enum in the source JSON | No usable snapshot | No usable snapshot | The API rejects the entire command with HTTP 502 and `invalidSourceResponse` before writing. |
| Only proposed assessor missing from the scoped lookup | None | `terminate` | Selecting that assessor for an open row or as a successor returns `assessorNotFound`. |
| Only proposed assessor uncertified | None | `terminate` | Selecting that assessor returns `assessorNotCertified`, even if qualification is also missing. |
| Only proposed assessor has a negative or missing qualification | None | `terminate` | Selecting that assessor returns `assessorNotQualified`. |
| Incumbent profile or qualification missing, alternative available | — | `replace`, `correct`, `terminate` | Validity is `unavailable`. Each offered action succeeds. Termination needs no assessor lookup. |
| Revision changed since selection or active ID differs from the expected ID | Snapshot may still show `assign` | Snapshot may still show change actions | A stale revision or mismatched active ID returns `revisionConflict`. |

Candidate lookup checks the purpose against the current relationship first and excludes the incumbent. Confirmation reloads the source facts before the row transactions. The internal checks also guard against undefined enum values supplied directly in memory. An undefined enrollment then fails candidate lookup as `participationNotEnrolled` and confirmation as `missingSourceData`. Assignment checks require a scheduled session, while termination needs only the student profile and recognized states. An explicit loss of eligibility makes an enrolled incumbent invalid. Missing qualification evidence leaves validity unknown even though it excludes that assessor from selection.

For competing row errors, `missingSourceData` takes priority. The writer then checks the revision and relationship under the row lock, followed by the reason and any attempt to replace the incumbent with themselves. Remaining source errors follow in order of assessor visibility, enrollment, session status, certification and qualification. Repeating an initial assignment returns `unchanged` only if it still passes those checks. Source changes after preparation can race a commit. The [source freshness limits](architecture.md) still apply.

The [decision tests](../tests/AssessorAssignment.Tests/Infrastructure/AssignmentValidatorTests.cs) compare screen actions with source checks. API tests cover [changes after selection](../tests/AssessorAssignment.Tests/Api/AssignmentTests.Source.cs), [termination exceptions](../tests/AssessorAssignment.Tests/Api/AssignmentTests.Terminate.cs) and [error precedence](../tests/AssessorAssignment.Tests/Api/AssignmentTests.Writer.cs).

## Assignment and changes

| Action | Required input and effect |
| --- | --- |
| Assign individually | Select one eligible assessor for an open participation. If a valid API request repeats the incumbent with the current revision, it returns `unchanged`. A different assessor on the create route returns `assignmentAlreadyExists` when the revision matches. |
| Assign a selected group | Confirm an explicit assessor and expected revision for each selected participation in the same session. One assessor may cover all participants if eligible for each. The same bulk dialog also supports assigning the open remainder of the session. |
| Replace | Use `Vervanging` when the original assignment was correct and the situation changed. Confirm a different eligible assessor and a nonblank reason. For changes to multiple selected participations, the dialog lists only assessors eligible for each of the selected rows, excluding their incumbents. |
| Correct | Use `Correctie` when the original assignment was wrong. The operation follows the same eligibility and persistence rules as replacement, records audit action `Corrected` and retains the original relationship in history. |
| Terminate | Confirm a nonblank reason for each relationship covered by the command. The API closes each active relationship without a successor. |

Replacement, correction and termination require the expected active assignment ID as well as the expected revision. A stale revision or mismatched active ID returns `revisionConflict`. If the revision matches and there is no active assignment, a change or termination returns `noActiveAssignment`. Omitting the reason field rejects the request. A present but blank reason fails the applicable row.

### Distribution and existing assignments

S04 builds an automatic proposal in the browser. The API receives explicit participant–assessor choices and validates each row. Group assignment only proposes open, enrolled participations in the selected assessment session. It preserves existing active relationships, including those outside the selection, and counts them in the starting workload for that session. An active but invalid relationship needs correction, replacement or termination before a new assignment can take its place. When the roster cannot establish existing workload, the group action is unavailable.

The proposal assigns as many participations as eligibility permits and then minimizes the sum of squared assessor loads, including existing assignments and valid manual choices. It may move earlier automatic choices to achieve a better feasible balance. It sorts identifiers for deterministic allocation. With equal eligibility, equal starting loads and no manual choices, 25 new assignments across three assessors yield 9, 8 and 8, with the extra assignment going to the first assessor by ID. With 20 new assignments and starting loads of 10 and 0, the new split is 5 and 15, yielding totals of 15 each. Different candidate sets and fixed choices can prevent equal totals.

The user can change an individual choice or adjust assessor quantities if the remaining proposal is feasible. A manual choice stays fixed while the algorithm moves eligible automatic choices. The dialog requires an eligible choice and the current revision for every selected row before confirmation. If the roster or qualification changes, the dialog preserves feasible choices and asks the user to review affected choices again.

[Distribution tests](../tests/frontend/distribute.test.mjs) cover balancing, deterministic remainder allocation, feasibility and preservation of existing assignments.

## Bulk outcomes and recovery

The server validates request syntax and completes the scoped source lookups before writing. Two distinct visible sessions in one request give HTTP 400 (`invalidRequest`). If the source returns conflicting assessment IDs or statuses for a single session, the API returns HTTP 502 (`inconsistentSourceData`). Both checks precede the first row transaction for assignment, replacement, correction and termination. A missing participation is a row failure. A valid batch can contain a mix of results, returned in the original order with counts by outcome.

| Row status | Meaning |
| --- | --- |
| `processed` | One change committed with audit, revision and outbox state. |
| `unchanged` | The current eligible relationship already matches the requested initial assignment at that revision. |
| `skipped` | A later occurrence of a participation in the same request. The first occurrence determines what was attempted, even if it failed. |
| `failed` | A scoped rule violation, unavailable participation, stale revision or safe row-level write failure. Other rows can succeed. |

The `Idempotency-Key` on an assignment command supplies the returned request ID for correlation. The server evaluates repeat submissions against the expected revision and current state each time. On a conflict, refresh and review the new state before confirming again.

S08 offers targeted reassessment of selected, visible failed rows. It excludes rows already processed or unchanged and rows whose identity was redacted. Recovery fetches current rows and candidates before confirmation. For a failed replacement, correction or termination, it checks that the original relationship still exists before reopening the action. If a bulk assignment response is interrupted, the browser reloads the roster and distinguishes assignments now matching the request from outstanding rows at the original revision and from changed or unavailable rows. It offers reassessment of the outstanding subset. The database transaction and retry rules are detailed in the [data model](data-model.md).

## Automatic termination

Source events identify affected active assignments for a scoped HTTP recheck. The current source facts determine the outcome.

| Observed change | Effect |
| --- | --- |
| The participation is withdrawn | Terminate its active assignment with reason `Participation withdrawn`. |
| The assigned assessor's certification is explicitly revoked | Terminate affected active assignments with reason `Assessor certification revoked`. |
| The assigned assessor's qualification is explicitly revoked for the relevant assessment | Terminate affected active assignments with reason `Assessment qualification revoked`. For a qualification event, revalidation is limited to that assessor and assessment pair. |
| A session is cancelled or completed | Update the affected overview and block new assignments and changes under the normal rules. The session event alone keeps existing assignment rows. |
| A profile or required qualification reference cannot be resolved | Keep existing relationships pending definitive source information. Unresolved revalidation references can lead to redelivery and dead-letter handling. |

An automatic termination compares the observed assignment ID and revision under the same lock as a manual write. If a concurrent replacement changed the row, revalidation evaluates the new relationship on redelivery. Profile, domain and assessment catalogue changes can refresh affected screens without ending relationships. See [Architecture](architecture.md) for source events and freshness limits.

## External transfer and feedback

Local registration and external processing have separate outcomes. Views report transfer status for the current participation revision, including a termination with no active assignment. Transfer status does not change the stored relationship or its eligibility.

| Transfer status | When it applies | Recovery |
| --- | --- | --- |
| `notApplicable` | `Niet van toepassing` means no assignment change has been registered. | No transfer action. |
| `pendingPublication` | `Wacht op verzending` means the outbox event is awaiting its first send or a manual retry is queued. | The publisher processes the queued event when enabled. |
| `awaitingFeedback` | `Wacht op bevestiging` means the event was published and its observation window is still open. | Wait for matching feedback. |
| `confirmed` | `Bevestigd` means matching feedback reports successful processing. | No retry action. |
| `failed` | `Verzending mislukt` means publication failed. `Verwerking mislukt` means matching feedback reported a processing failure. | The publisher retries send failures automatically. The user can retry a current transfer rejected by the consumer. |
| `unconfirmed` | `Bevestiging uitgebleven` means no matching feedback arrived by the timeout boundary. | The user can retry the current transfer. Late matching feedback can still confirm it. |

A transfer retry must match the current revision and event ID and be allowed for the current status. It queues that same event and revision without creating or changing an assignment. A retry of a local failed row is a new confirmed command. [Messaging](contracts/messaging.md) describes feedback correlation, retry timing and delivery.

## Dashboard and session calculations

| Measure | Calculation |
| --- | --- |
| `Toetsmomenten` | All assessment sessions returned for the user's domain, across statuses. |
| `Actieve toewijzingen` | Active relationships mapped to those sessions. This includes invalid relationships and active rows for withdrawn participations that the source can still link to a session. |
| Valid assignments | Active assignments for enrolled participations where the assessor is certified and qualified. The API returns the aggregate when all session information is complete. |
| `Nog toe te wijzen` | For scheduled sessions, enrolled participations minus valid assignments. A scheduled submission whose deadline has passed can contribute. Completed or cancelled sessions contribute zero while keeping their own progress figures. |
| `Aandachtspunten` | Number of distinct sessions with a scheduled assignment gap, incomplete source information, an invalid assignment, or a failed or unconfirmed transfer for a current revision. A failed transfer after termination can contribute. |
| `Eerstvolgende toetsmomenten` | Up to three scheduled sessions with complete information and a start or deadline strictly after the reference instant. Sort by start or deadline, then session ID. The reference is the live clock or midnight in Europe/Amsterdam on the configured demonstration date. |

A session's readiness compares valid assignments with enrollment across all statuses. It reports `noParticipants`, `notAssigned`, `partiallyAssigned` or `fullyAssigned`. Incomplete assessor eligibility or missing or conflicting session dates make readiness `unavailable` and omit the counts from the UI. An unknown scheduled gap makes the total workload unavailable. An incomplete completed or cancelled session does not itself make scheduled workload unknown. The demonstration date affects the upcoming slice and date presentation, while transfer timeouts and write eligibility use their own actual time or source state.

The dashboard drill-down reuses the active, missing and attention projections in S02. Search and additional filters intersect with the selected scope. [Dashboard tests](../tests/AssessorAssignment.Tests/Api/AssignmentTests.Dashboard.cs) cover completed sessions, incomplete information, withdrawal, timeout boundaries and current versus superseded transfers.

## Assessor overview

`Beoordelaars` shows certified assessor profiles with at least one linked assessment in the current domain. It groups qualifications under each assessor, deduplicates assessment codes case-insensitively and sorts profiles by display name, then ID. Search matches employee number or display name case-insensitively. The overview filter groups all assessments sharing a code, ignoring case. Candidate lists and write validation always check qualification for the specific assessment ID.

An assessor's workload is the number of active local assignment rows whose participation is still resolvable in the domain's scoped enrollment lookup. It counts relationships, including ones whose current qualification is no longer valid, and excludes ended assignments. The enrollment lookup also returns identifiable withdrawn participations, so a still-active relationship can remain in this total pending termination. This domain-wide count differs from the starting workload of a group proposal, which covers the active relationships in that one session. See the [assessor overview tests](../tests/AssessorAssignment.Tests/Api/AssignmentTests.Assessors.cs).
