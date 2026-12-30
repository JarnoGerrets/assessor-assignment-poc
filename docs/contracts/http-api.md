# Central HTTP API

The central API serves the application and owns assignment state, audit history
and transfer status. The [endpoint registrations](../../src/AssessorAssignment.Api/Endpoints),
[request records](../../src/AssessorAssignment.Api/Requests) and
[response records](../../src/AssessorAssignment.Api/Responses) define the
implemented contract. See the [business rules](../business-rules.md) for
eligibility, readiness and workload calculations.

## Context and encoding

- Discover fictional identities through `GET /api/users`. It returns five
  users by default and seven with `Demo__TechnologyColleagues=true`. Each
  user includes `userId`, `displayName` and `domain` with its ID and name.
- Every scoped route requires one `X-Demo-User-Id` containing a UUID. The API
  resolves the domain from that identity. Domain ownership follows the
  participation's session and assessment. The same student can participate
  across domains. The browser does not submit a domain override.
- Writes and transfer retries require a single nonempty UUID in
  `Idempotency-Key`. Assignment results return it as `requestId`. A successful
  transfer retry echoes it in the response header.
- Send a JSON object with `Content-Type: application/json` for POST. Command
  bodies use exact camelCase member names. Unknown and duplicate properties
  are rejected. IDs are nonempty UUIDs and revisions are nonnegative Int64
  numbers. Preserve revisions exactly when integrating with the API. Times use
  ISO 8601 with an offset.
- Collections expose `items` and `totalCount`. Counts describe the returned
  matches unless the response also embeds a session summary. Pages and
  cursors are absent. An empty scoped collection returns HTTP 200.

Unknown and out-of-scope resources share HTTP 404. Command rows repeat only
the submitted participation ID and row index with a generic result when
scope is unavailable. The row omits protected information by returning null
for student, current revision, assignment ID and transfer. The directory
provides demo scoping. See [identity limitations](../limitations.md).

## Routes

| Method and path | Parameters in addition to the applicable headers | Response |
| --- | --- | --- |
| GET `/api/users` | None | [Identity collection](../examples/users-response.json). |
| GET `/api/dashboard` | No query | [Domain statistics and upcoming sessions](../examples/dashboard-response.json). |
| GET `/api/sessions` | Optional `q`, `type`, `status`, `readiness`, `selection` | [Assessment sessions](../examples/sessions-response.json), sorted by start or deadline, then ID. Missing times sort last. |
| GET `/api/sessions/{sessionId}/participations` | Optional `q`, `assignmentFilter`, `assessorId` | [Roster](../examples/participations-response.json) with unfiltered session counts and filtered participation rows. |
| GET `/api/sessions/{sessionId}/candidates` | Required `purpose` | Collection of candidate results keyed by participation ID, including blocked rows. |
| GET `/api/participations/{participationId}/candidates` | Optional `purpose`, default `assign` | [Candidates](../examples/candidates-response.json) with current revision, active assignment ID, and an optional blocking reason. |
| GET `/api/participations/{participationId}` | No query | [Participation details](../examples/participation-details-response.json) with session, assignment and transfer. |
| GET `/api/participations/{participationId}/history` | No query | [History](../examples/history-response.json) with revision, assignment relationships and audit events for that attempt. |
| GET `/api/assessors` | Optional `q` | [Assessor overview](../examples/assessors-response.json) with certification, scoped qualifications and active assignment counts. |
| POST `/api/assignments` | [Create request](../examples/assignment-request.json) | [Ordered command results](../examples/assignment-result.json). |
| POST `/api/assignments/replace` | [Replace request](../examples/replacement-request.json) or [correction](../examples/correction-request.json) | Ordered command results. |
| POST `/api/assignments/terminate` | [Terminate request](../examples/termination-request.json) | Ordered command results. |
| GET `/api/participations/{participationId}/transfer` | No query | Current [transfer](../examples/transfer-confirmed-response.json), including after termination. |
| POST `/api/participations/{participationId}/transfer/retry` | No query. [Body](../examples/transfer-retry-request.json) has `expectedRevision` and `originalEventId`. | [Requeued transfer](../examples/transfer-retry-response.json). |

Use the participation UUID for attempt-specific actions. A resit has its own
participation ID, revision and history. The [hosting guide](../hosting.md)
describes the separate `/health`, `/health/live`, `/health/ready` and
`/health/dependencies` endpoints. Development exposes `/openapi/v1.json`.
See [messaging](messaging.md#signalr) for the live connection.

### Filters and projections

| Filter | Meaning |
| --- | --- |
| `q` | Trimmed case-insensitive substring. Sessions match assessment code or name. Rosters match student number or name and current assessor name. Assessors match name or employee number. |
| `type`, `status` | Session type `scheduled` or `submission`. Session status `scheduled`, `cancelled` or `completed`. |
| `readiness` | `fullyAssigned`, `partiallyAssigned`, `notAssigned`, `noParticipants` or `unavailable`. |
| `selection` | Dashboard drill-down `active`, `missing` or `attention`. The attention response adds `attentionReasons` with applicable values `missing`, `unavailable`, `invalid`, `failed` and `unconfirmed`. |
| `assignmentFilter`, `assessorId` | Roster filter `assigned`, `notAssigned` (enrolled without an active relationship), or `withdrawn`. The optional assessor UUID matches the active relationship. |
| `purpose` | `assign`, `replace` or `correct`. Replacement and correction exclude the incumbent. An empty candidates list with no blocking reason is valid. |

Combine supported filters using AND. Unknown and repeated filter parameters
on the filtered reads return `invalidRequest`. Transfer issue filters in the
browser use the roster's transfer states. They are separate from the roster's
supported query parameters.

Read responses project source and local data. The assessment session shows
the type, status, applicable time, domain and assessment, source completeness,
readiness and nullable counts. A participation shows source student and
enrolment, resit flag, active assignment, revision, validity, available actions,
and current transfer. Action and candidate fields describe the current read.
Confirmation rechecks the relevant facts. An inaccessible incumbent renders as
`Beoordelaar niet meer beschikbaar` with null assessor ID and employee number.
The history projection includes ended relationships and a separate actor,
reason, timestamp and optional source event ID per audit action.

`demoReferenceDate` is present on dashboard, session list and roster responses
when configured. It is omitted in live-date mode. Actual response and audit
timestamps remain on the system clock. `attentionReasons` is only emitted for
the attention session selection.

## Commands, partial results and recovery

Each command body contains `items`, a nonempty array. The sender specifies
explicit participation-to-assessor mappings. Automatic distribution is
calculated in the browser before confirmation.

| Row | Required fields |
| --- | --- |
| Create | `participationId`, `assessorId`, `expectedRevision`. |
| Replace or correct | `participationId`, `replacementAssessorId`, `expectedActiveAssignmentId`, `expectedRevision`, `kind` (`replace` or `correct`), `reason`. |
| Terminate | `participationId`, `expectedActiveAssignmentId`, `expectedRevision`, `reason`. |

The API rejects malformed input before processing rows. A missing reason
property is an HTTP 400 with a `missingTerminationReason` detail. A
present but blank reason fails its row. All visible input rows must belong
to one assessment session. Unknown or foreign IDs do not affect that check.

An accepted request returns HTTP 200, even when every row fails. It returns
`requestId`, a `summary` with submitted, processed, unchanged, skipped and
failed counts, and `results` in input order. Each result includes zero-based
`rowIndex`, `participationId`, `status`, `errorCode` and `message`. It also
carries scoped `student`, `assignmentId`, `currentRevision` and `transfer`
where available. A failed replacement can return the unchanged active ID.

The first occurrence of a participation owns its attempt. Subsequent
occurrences are `skipped` with `duplicateParticipation`. Each changed row
commits independently with its audit, revision increment and outbox event.
See the [mixed request](../examples/bulk-request.json) and
[result](../examples/bulk-result.json). An `unchanged` row records no new
revision. A pre-commit concurrency failure that exhausts lock retries can
return `temporaryWriteConflict` while the remaining rows proceed.

An `Idempotency-Key` correlates the request. The service revalidates repeat
submissions against persisted state, so replaying a successfully committed
command with the old revision can fail with `revisionConflict`, even with
the original key. A lost response can leave successful rows committed.
Refresh the scoped roster and any applicable history or candidates, then
confirm only outstanding changes against current revisions with a new key.
Refer to the [interrupted snapshot](../examples/bulk-interrupted-participations-response.json)
and [outstanding-only request](../examples/bulk-outstanding-request.json).

## Transfer status

The transfer is a projection of the current revision and event. Its fields
include `participationId`, `revision`, nullable `eventId`,
`lastUpdatedAt`, `feedbackReceivedAt`, `errorCode` and `errorMessage`,
plus `status` and `retryAllowed`.

| Status | Meaning |
| --- | --- |
| `notApplicable` | Revision zero with no assignment event. |
| `pendingPublication` | The state and event have committed and publication is pending. |
| `awaitingFeedback` | Publication recorded and the feedback window remains open. |
| `confirmed` | Matching processing success recorded for this revision. |
| `failed` | Known publication problem (`publicationFailed`) or negative processing feedback (`externalProcessingFailed`). The publisher retries send failures itself. |
| `unconfirmed` | No matching feedback before the configured window elapsed (`feedbackTimeout`). Default window is 60 seconds from publication. |

Explicit retry requires current negative processing feedback or an expired
feedback window with `retryAllowed=true`. HTTP 409 `revisionConflict`
represents a stale revision. HTTP 409 `transferRetryNotAllowed` covers an
event mismatch, absence of an event or disallowed state. A successful retry
returns `pendingPublication` and reuses the event payload, ID and revision.
It clears transient transfer errors and feedback fields without duplicating
assignment state or audit. [Messaging](messaging.md) explains correlation and
feedback precedence.

## Request errors

Request-level failures returned by the API use an `error` object with
`code`, `message`, `traceId` and `details`. Details may carry `path`,
`code` and `message`. Command row failures use their own code and message.

| Status | Codes and conditions |
| --- | --- |
| 400 | `missingUserContext`, `invalidUserContext` or `invalidRequest`. Check the scoped identity, required properties, IDs, filter and session. |
| 404 | `resourceNotFound` for unknown or inaccessible resources on reads and transfer retry. The equivalent command row is redacted. |
| 409 | `revisionConflict` or `transferRetryNotAllowed` from transfer retry. Assignment revision conflicts are row results. |
| 502 | `invalidSourceResponse` for responses the API cannot use or rejected internal requests, or `inconsistentSourceData` for contradictions. |
| 503 / 504 | `sourceUnavailable` or `sourceTimeout`. |

Business row failures retain rule-specific codes including
`participationNotEnrolled`, `sessionCancelled`, `sessionCompleted`,
`missingSourceData`, `assessorNotFound`, `assessorNotCertified`,
`assessorNotQualified`, `assignmentAlreadyExists`, `noActiveAssignment`,
`missingTerminationReason` and `invalidReplacementCandidate`. The
[assignment mapper](../../src/AssessorAssignment.Api/Mappers/AssignmentMapper.cs)
defines the stable wire mapping.

## Executable examples and traceability

[scenarios.json](../examples/scenarios.json) indexes 57 exchanges by method,
route, headers, status, body files and scenario state. The remaining example
JSON files are request and response fixtures. They use sample IDs and smaller
scenario groups than the live dataset. Alternative outcomes such as failed
and confirmed transfer represent different states unless the manifest marks a
sequence. The example adapter reads these files in place. The
[contract validation](../testing.md) checks both the manifest and typed bodies.

| Functional design reference | Contract coverage |
| --- | --- |
| FO-AC01 | Participation identity, exact eligibility, unique active relationship. |
| FO-AC02 | Sessions, roster, candidates, details, dashboard and assessor reads. |
| FO-AC03 | Replacement, correction and termination with reasons and attempt identity. |
| FO-AC04 | Individual and bulk commands, partial results and outstanding-only recovery. |
| FO-AC05 | Local registration, transfer and feedback correlation. |
| FO-AC06 | Revalidation, revisions, duplicate protection and protected successes. |
| FO-AC07 | Domain scoping and redacted reads, writes and retry. |
| FO-AC08 | Ended relationships and separate action audit. |
| FO-AC09 | Example and HTTP paths, navigation, conflict and transfer states. |
| FO-AC10 | Scoped progress, explicit selection and per-row processing. |

FO-AC11 is outside the PoC contract. The [demonstration guide](../demo/README.md)
links walkthroughs, observed outcomes and pending functional checks.
The [baseline contract](https://github.com/JarnoGerrets/assessor-assignment-poc/blob/20fb6d2369aa18de3f083f29d12e77a2ec39fac5/docs/http-api.md#validation-record---18-december-2026)
preserves the original POC-01 review and fixture validation record.
