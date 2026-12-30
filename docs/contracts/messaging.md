# Messaging and SignalR contracts

The central application uses Service Bus for asynchronous source notifications,
assignment publication and processing feedback. MariaDB is authoritative for
the committed assignment. SignalR gives active browsers scoped refresh hints.
See the [architecture diagrams](../architecture.md) for the corresponding
flows and [Service Bus hosting](../service-bus-hosting.md) for provisioning
and permissions.

## Topics and subscriptions

| Topic | Producer | Subscription | Handler |
| --- | --- | --- | --- |
| `student-events` | StudentPublisher | `assignment-service` | Central student source listener |
| `assessor-events` | AssessorPublisher | `assignment-service` | Central assessor source listener |
| `assignment-events` | Central transactional outbox publisher | `assessment-consumer` | AssessmentConsumer |
| `assignment-feedback` | AssessmentConsumer | `assignment-service` | Central feedback listener |

The [emulator configuration](../../infrastructure/servicebus/Config.json)
uses a one-hour message TTL, a one-minute peek lock and five allowed deliveries.
Subscriptions have no session requirement. Topics have broker duplicate
detection disabled. Check target Azure settings separately before deploying.

## Envelope and source events

Shared [contract records](../../src/AssessorAssignment.Contracts) define
`eventId` (nonempty UUID), `eventType` (exact contract name),
`schemaVersion` (1), `occurredAt` (ISO 8601 timestamp with offset),
`source` (system name), and event-specific `data`. The JSON uses camelCase
property names and string enum values. Producers set Service Bus `MessageId`
from `eventId`, `Subject` from `eventType`, and `ContentType` to
`application/json`. Feedback also sets `CorrelationId` to the original
assignment event ID. The feedback handler checks correlation in the body.

| Event type | `data` fields | Central effect |
| --- | --- | --- |
| `DomainUpserted` | `domainId`, `name` | Domain refresh hint. |
| `StudentUpserted` | `studentId`, `studentNumber`, `firstName`, `lastName` | Refresh potentially affected sessions. |
| `AssessmentUpserted` | `assessmentId`, `domainId`, `code`, `name` | Refresh assessment-related views. |
| `AssessmentSessionUpserted` | `sessionId`, `assessmentId`, `type`, `status`, nullable `startsAt` and `deadline` | Refresh session-related views. A completion or cancellation alone does not close an assignment. |
| `ParticipationUpserted` | `participationId`, `studentId`, `sessionId`, `status`, `isResit` | Recheck current enrolment for the specific attempt. |
| `AssessorUpserted` | `assessorId`, `employeeNumber`, `firstName`, `lastName`, `isCertified` | Recheck the assessor's active assignments and refresh affected views. |
| `AssessorQualificationUpserted` | `assessorId`, `assessmentId`, `isQualified` | Recheck active assignments for the specific assessor/assessment pair. |

Publisher names are `StudentPublisher` and `AssessorPublisher`. For sessions
the types are `scheduled` and `submission`, and statuses are `scheduled`,
`cancelled` and `completed`. For participation event payloads `status` is
`enrolled` or `withdrawn`. The resit flag belongs to the individual attempt.

Source deliveries trigger checks against current [HTTP source facts](source-apis.md).
A repeated or delayed notification prompts another check against those facts.
Handlers do not apply the event as a durable projection of source state.
Only confirmed rule violations can trigger an automatic termination. Audit
records the triggering event ID on a real change. Restored source facts can
allow a later manual assignment.

## Assignment publication

`AssignmentStateChanged` from `assignment-service` includes
`participationId`, `studentId`, `sessionId`, nullable
`activeAssignmentId` and `assessorId`, `assignmentRequirementMet` and
`revision`. A changed assignment state creates one event for its new
participation revision. Termination sends both active IDs as null with
`assignmentRequirementMet: false`. There is no separate event for the
intermediate closure in a replacement. The payload omits person names,
actor and audit details.

The outbox stores the envelope in the same transaction as the relationship,
revision and audit update. The publisher sends the stored payload after
commit, in batches of up to 16. An older unpublished revision blocks later
revisions for its participation. Transient failures use exponential delay up
to 60 seconds. Other send errors schedule another attempt in 300 seconds.
The publisher can resend an event accepted by the broker if its
acknowledgement was lost before the database update. It preserves the same
event ID in that case. These semantics require duplicate-tolerant receivers.

AssessmentConsumer applies the highest revision per participation known to
its current process. Equal or lower revisions do not overwrite that state.

| Consumer mode | New revision | Feedback |
| --- | --- | --- |
| `Normal` | Apply the state. | `succeeded`. |
| `Failure` | Leave the prior state unchanged. | `failed` with `SIMULATED_FAILURE`. |
| `Silent` | Apply the state. | No feedback. |

A duplicate or outdated revision returns success unless the current mode is
`Silent`, even if the mode is `Failure`. The simulator stores state,
counters and recent activity in memory. Restarting it clears duplicate
tracking and restores `Normal`. On the private consumer host,
`GET /api/health` identifies the application, `GET /api/state` returns the
snapshot and `POST /api/mode/{mode}` changes mode for a controlled test.

## Feedback and recovery

`AssignmentProcessingResult` has an independent envelope event ID.
`source` and `data.consumer` are both `AssessmentConsumer`. The other
body fields are `originalEventId`, `participationId`, `revision`,
`status` (`succeeded` or `failed`), `processedAt` with offset,
`errorCode` and `errorMessage`. Success uses null error fields. Failure
requires a nonblank error code. See the [fixture sequence](../examples/scenarios.json)
under `feedbackSequence` for representative envelopes and corresponding
HTTP states.

The central listener stores one durable receipt per feedback event ID. It
matches the original event ID, participation and revision against the
current transfer before changing that transfer. Distinct late results for
old revisions may leave a receipt but do not change the current transfer.
Matching success can supersede failure and proves delivery even when the
publisher has yet to record the acknowledgement. Failure cannot overwrite
a confirmed revision. Only a safe technical code is surfaced from negative
feedback. Free-form consumer error text is excluded from the HTTP response.

For resolution, inspect the current [HTTP transfer](http-api.md#transfer-status)
and consumer state. A send failure retries through the publisher. A current
processing failure or expired feedback window may allow an explicit retry of
the same event ID and revision. A timeout can mean the receiver already applied
the assignment and the reply never arrived. Retrying preserves the assignment
and can obtain success from a receiver that recognizes the duplicate.

Handlers complete valid deliveries after their applicable work, including
durable database commits for feedback and assignment revalidation. Invalid
source and assignment messages and invalid feedback go to the corresponding
dead-letter queue. Central listeners use bounded delay up to 16 seconds and
abandon retryable handling failures for broker redelivery. A settlement or
lock loss can cause redelivery after a successful commit. Inspect the affected
subscription's dead-letter queue and resolve the cause before reissuing a
source signal or recovering the current transfer. Incoming source changes
missed while the broker was disabled may require a new signal. There is no
scheduled revalidation of all active assignments.

## SignalR

Connect to `/live/assignments?userId={demoUserId}`. The server validates the
demo identity and joins the server-selected domain group. Connections without
a valid user are aborted. The hub delivers the following messages and accepts
one client invocation:

| Direction | Name and payload | Behavior |
| --- | --- | --- |
| Server to browser | `Ready(sourceEventsConfigured: bool)` | Group registration completed. The flag reflects broker configuration. The browser refreshes current data after registration. |
| Server to browser | `Changed({ kind, sessionIds, assessors? })` | Queue an HTTP reread for an affected view. `kind` is `assignment`, `source`, `roster` or `assessors`. |
| Browser to server | `SetSession(sessionId: UUID or null, visit: integer) -> bool` | Join a scoped session or leave with null. Increment `visit` for each change. The server verifies session scope and ignores stale visits. |
| Server to browser | `PresenceChanged({ visit, version, names })` | Names of other demo users in the same session and domain, deduplicated across tabs. Visit and version let the browser discard stale snapshots. |

The dispatcher coalesces changes and uses session IDs to target active
views. An empty session list on a general change requests a reread in the
same domain. `roster` affects an open roster. The assessor overview refreshes
on `assignment` and `assessors` changes, when `assessors` is true, or when
a hint has no session IDs. Notifications
carry no participant or assessor details. The browser obtains authoritative
data from the scoped API, including after reconnect, tab visibility changes
and failed reads. Presence is process-local and is re-established on
reconnect. See the [frontend guide](../frontend.md) for refresh behavior.

An assessor whose last positive qualification has been revoked can still
have a visible profile through the remaining domain relation. If no other
change in the batch already refreshes assessor names, the API checks the
unlinked IDs together via the scoped `/assessors/lookup` route. A visible
profile triggers an `assessors` hint for that domain, or the `assessors`
flag alongside any affected sessions. Details then reloads the history
without changing the historical assignment or the audit trail.

## Verification

[Event JSON tests](../../tests/AssessorAssignment.Tests/Contracts/EventJsonTests.cs)
check the shared serialization conventions. The
[publisher and feedback tests](../../tests/AssessorAssignment.Tests/Messaging)
exercise event identity, retry and precedence with persisted assignment
state. The [testing guide](../testing.md) describes the isolated broker
checks and the [evidence index](../evidence/README.md) records the observed
scope of earlier runs.
