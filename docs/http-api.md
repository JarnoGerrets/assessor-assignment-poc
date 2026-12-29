# Central application HTTP contract — POC-01

This document records the PoC HTTP contract and its design history. The [endpoint registrations](../src/AssessorAssignment.Api/Endpoints) and [contract fixtures](examples/) describe the checked implementation. See [verification](demo/verification.md) for coverage and outstanding work.

## Phase 2 implementation

The implementation has since expanded to include the [assessor overview](demo/assessors.md), dashboard and transfer feedback.

[Phase 3](phase-3.md) also uses the assignment writer for system terminations. The [outbox publisher](assignment-publisher.md) sends the final state. The [feedback listener and transfer endpoints](assignment-feedback.md) implement section 6. The default experiment uses 60 seconds from successful publication.

The current [central endpoints](../src/AssessorAssignment.Api/Endpoints) cover users, [dashboard](demo/dashboard.md), sessions, participants, details, history, candidates, assignment commands and transfers. See [phase 2](phase-2.md) for transaction boundaries, verification and the scope of each lookup.

- `GET /api/sessions/{sessionId}/candidates?purpose=assign` also accepts `purpose=replace` and `purpose=correct`. For group creation keep the candidates per participation, including separate blockers and revisions. Only submit open rows in the original group. This read requires the demo user header and exactly one purpose. It returns `{ "items": [CandidatesResponse, ...], "totalCount": n }` with one entry per scoped participation. Match by participation ID. The individual rules, unavailable reasons and active-assignment exclusions apply to each entry. Unknown or foreign sessions return 404. Group dialogs use this endpoint to avoid a request per participant.
- When a stored assignment's assessor profile is inaccessible, the assignment remains visible to authorized users with `{ "assessorId": null, "employeeNumber": null, "displayName": "Beoordelaar niet meer beschikbaar" }`. Candidate entries always retain their IDs and employee numbers. Filtering by a hidden assessor ID cannot reveal the relationship.
- A failed source request uses the existing ErrorResponse envelope. HTTP 502 carries `invalidSourceResponse` for unusable replies or rejected internal requests, or `inconsistentSourceData` for contradictory facts or key coverage. HTTP 503 carries `sourceUnavailable`. HTTP 504 carries `sourceTimeout`. Unknown and forbidden resources share HTTP 404 `resourceNotFound`. Missing keys in a successful lookup retain the normal per-row errors. Request cancellation propagates.

## 1. Boundaries and conventions

- HTTP DTOs are projections, independent of EF entities and `EventEnvelope<T>`. Do not serialize entire persistence entities or reuse a broker envelope as an HTTP response.
- JSON property names and enum values use camelCase. IDs are nonempty UUID strings; times are ISO 8601 with an explicit UTC offset (`Z` in examples). Revision is a nonnegative Int64: 0 before any assignment-state change, incremented once per successfully committed state change. Counts are nonnegative integers. Clients must preserve Int64 values without rounding; the PoC fixture uses small revisions.
- All properties listed in response schemas below are mandatory, including nullable properties. `?` means JSON null is permitted, not that the property may be omitted. Arrays are never null. Request properties are mandatory unless explicitly described as optional. No undeclared request members: reject accidental `domainId`, actor or unrecognized fields rather than binding persistence objects.
- HTTP requests/responses use `application/json`. GETs have no body. Valid collection responses use `{ "items": [...], "totalCount": n }`; totalCount is the number of returned matches. This bounded PoC returns all scoped matches, without paging. A production pagination contract is not established.
- `X-Demo-User-Id` supplies the simulated context for every business request. Every POST also requires a UUID `Idempotency-Key`; it is a client correlation identifier, not an assignment ID or a promise to reproduce a historical response. Responses to accepted POSTs echo it as requestId for assignment commands and as the `Idempotency-Key` response header for transfer retry.
- Available actions and candidate results are advisory snapshots. The server rechecks scope, source data, enrolment, candidate eligibility, current relationship and revision at confirmation. A selection or automatic distribution proposal writes nothing.
- Only one active relationship is permitted per ParticipationId. A resit has its own ParticipationId and revision. Students have no exclusive domain. Relationships do not change assessor or participation after creation; correction/replacement closes the old relationship and creates a new ID, with one revision and one final outbound state for that participation. A closed relationship never reactivates.
- An assignment requires an enrolled participation, known source references, an existing assessor, certification and qualification for the **exact assessment**. No minimum assessor count/four-eyes rule is imposed. Assignment readiness never means assessment release.

### .NET JSON convention

Use separate HTTP DTO types and HTTP serializer options, following the existing [EventJson](../src/AssessorAssignment.Contracts/Common/EventJson.cs) naming convention; do not change its transport options or enums:

```csharp
using System.Text.Json;
using System.Text.Json.Serialization;

var options = new JsonSerializerOptions(JsonSerializerDefaults.Web)
{
    UnmappedMemberHandling = JsonUnmappedMemberHandling.Disallow,
    RespectNullableAnnotations = true,
    RespectRequiredConstructorParameters = true,
    Converters =
    {
        new JsonStringEnumConverter(JsonNamingPolicy.CamelCase, allowIntegerValues: false)
    }
};
// For example, Deserialize<CreateAssignmentsRequest>(json, options).
// DTO constructors/required members must express the mandatory fields below.
```

Serializer parsing is not business validation. Validate UUIDs, offsets, nonnegative revisions, nonempty arrays, enum membership (including undefined strings), strings and cross-field invariants separately. The examples describe wire types, not new domain classes. No runtime HTTP DTO library is introduced in this ticket.

## 2. Simulated user/domain context

`GET /api/users` is the discovery exception: it needs no demo header and returns five fictional users by default. With `Demo:TechnologyColleagues=true` the live API also returns Bas and Jarno in Technology, for a total of seven. See [session presence](demo/presence.md). It has no password, account-management, SSO or JWT behaviour. All other listed routes require exactly one nonempty `X-Demo-User-Id` UUID. Missing/blank header → HTTP 400 `missingUserContext`; malformed, repeated or unknown value → HTTP 400 `invalidUserContext`, before reading business resources or processing rows.

[DemoUserDirectory](../src/AssessorAssignment.Api/Access/DemoUserDirectory.cs) owns the mapping. The [example users](examples/users-response.json) represent the default five. Domain IDs in the response are for display. Only the server determines scope from the selected identity.

Scope follows Participation → AssessmentSession → Assessment → EducationalDomain. Apply it to list, detail, candidates, history, commands, delivery recovery, counts and dashboard. Scope is established before exposing student/assessor metadata. If scope cannot be established because a source link is missing, do not disclose the resource: use the same not-found policy as an unknown ID. A known in-scope resource with other incomplete data can be shown as unavailable.

Unknown and out-of-scope resource IDs have the same HTTP 404 `resourceNotFound` body and generic message, without names, domain, revision, transfer metadata or an explanation that confirms existence. In a valid row command the equivalent is a failed `resourceNotFound` row, HTTP 200: echo only the submitted row index/ParticipationId; student, currentRevision, assignmentId and transfer are null. Candidate IDs outside the user's visible source relationships must not expose their identity: treat them as unavailable/not found. Do not derive permission from a student alone.

**This is simulated authorization for a local PoC, not production authentication. Anyone who can choose a known demo user can assume its simulated context.** Do not claim a production security boundary.

On domain/user switch the frontend closes dialogs, clears selections/data, and ignores or cancels pending responses from the previous context. It then reloads through the HTTP adapter with the new header; it must not show the previous domain while loading. This contract does not add a server-side user-switch endpoint.

## 3. Route catalogue

Routes use the agreed proposal unchanged. `{id}` is the UUID of the resource in that route, never StudentId where ParticipationId is required. There is no existing business-route convention to replace; existing `/health` is unrelated. All accepted assignment commands, including mixed or entirely failed row results, return HTTP 200. There is no assessment-release operation.

| Method and route | Input | Success body / example |
|---|---|---|
| GET `/api/users` | No context required | UsersResponse / [users](examples/users-response.json) |
| GET `/api/sessions` | Context and optional q, readiness, type, status, selection | SessionsResponse / [baseline sessions](examples/sessions-response.json) |
| GET `/api/sessions/{id}/participations` | Context; optional q, assignmentFilter, assessorId | ParticipationsResponse / [main session](examples/participations-response.json), [independent resit](examples/resit-participations-response.json) |
| GET `/api/sessions/{id}/candidates` | Context and required purpose of assign, replace or correct | Collection of CandidatesResponse per participation, including blocked rows |
| GET `/api/participations/{id}/candidates` | Context; purpose=assign (default), replace or correct | CandidatesResponse / [new](examples/candidates-response.json), [replacement](examples/replacement-candidates-response.json), [empty](examples/candidates-empty-response.json) |
| GET `/api/participations/{id}` | Context | DetailsResponse / [ended relationship details](examples/participation-details-response.json) |
| GET `/api/participations/{id}/history` | Context | HistoryResponse / [relationships and audit](examples/history-response.json) |
| POST `/api/assignments` | Context, key; CreateAssignmentsRequest | CommandResult / [request](examples/assignment-request.json), [success](examples/assignment-result.json) |
| POST `/api/assignments/replace` | Context, key; ReplaceAssignmentsRequest (kind=replace or correct) | CommandResult / [replacement request](examples/replacement-request.json), [result](examples/replacement-result.json), [correction alternative](examples/correction-request.json) |
| POST `/api/assignments/terminate` | Context, key; TerminateAssignmentsRequest | CommandResult / [request](examples/termination-request.json), [result](examples/termination-result.json) |
| GET `/api/participations/{id}/transfer` | Context | Transfer / [pending](examples/transfer-pending-response.json), [awaiting](examples/transfer-awaiting-response.json), [confirmed](examples/transfer-confirmed-response.json), [failed](examples/transfer-failed-response.json), [unconfirmed](examples/transfer-unconfirmed-response.json) |
| POST `/api/participations/{id}/transfer/retry` | Context, key; RetryTransferRequest | Transfer / [request](examples/transfer-retry-request.json), [accepted](examples/transfer-retry-response.json) |
| GET `/api/assessors` | Context; optional q | AssessorsResponse / [overview](examples/assessors-response.json) |
| GET `/api/dashboard` | Context | DashboardResponse / [statistics](examples/dashboard-response.json) |

### Collection/filter semantics

q is a trimmed, case-insensitive substring. Sessions search assessment code/name; participants search student number/name or current assessor name; assessors search employee number/name. Combine supplied filters with AND. Enum filters accept only listed wire values, otherwise request-level 400 invalidRequest. Empty q behaves as absent. Session type/status use source enums. Sessions readiness values are defined below. Participant assignmentFilter accepts assigned (has an active relationship, even if currently invalid), notAssigned (enrolled without an active relationship), or withdrawn. assessorId matches the current relationship, not history. Searching/filtering never changes session-wide readiness counts. List only scoped matches; an empty list is HTTP 200, not 404. No programme or educational period filters/data are invented.

Stable order: sessions by StartsAt/Deadline, then SessionId (missing times last); participants by student number then ParticipationId; candidates/assessors by displayName then AssessorId; history by start time then AssignmentId; audit by occurredAt then AuditId. Dashboard upcomingSessions uses the same effective time and includes at most the first three future scoped sessions, excluding cancelled/completed sessions. All timestamps and counts use one server snapshot/asOf per response where specified, not mixed query instants.

## 4. Read DTOs

Every field below is required; nullable fields retain their key. These reusable objects are used consistently across examples.

| DTO | Properties and types |
|---|---|
| DomainRef | domainId: UUID; name: string |
| AssessmentRef | assessmentId: UUID; code: string; name: string |
| StudentRef | studentId: UUID; studentNumber: string; displayName: string (source first/last name combined) |
| AssessorRef | assessorId: UUID?; employeeNumber: string?; displayName: string. Nulls only for an inaccessible assigned profile |
| DemoUser | userId: UUID; displayName: string; domain: DomainRef |
| Actor | type: demoUser or system; userId: UUID? (null only for system); displayName: string |
| UsersResponse | items: DemoUser[]; totalCount: int |
| Session | sessionId: UUID; assessment: AssessmentRef; domain: DomainRef; type: scheduled or submission; status: scheduled, cancelled or completed; startsAt: timestamp?; deadline: timestamp?; sourceInformation: complete or incomplete; enrolledParticipantCount: int?; validAssignmentCount: int?; missingAssignmentCount: int?; readiness: enum below |
| SessionsResponse | items: Session[]; totalCount: int; asOf: timestamp |
| Assignment | assignmentId: UUID; participationId: UUID; assessor: AssessorRef; startedAt: timestamp; assignedBy: Actor; endedAt: timestamp?; endedBy: Actor?; endReason: string? |
| Participation | participationId: UUID; studentId: UUID; student: StudentRef?; sessionId: UUID; enrollmentStatus: enrolled or withdrawn; isResit: bool; activeAssignment: Assignment?; revision: Int64; assignmentValidity: enum below; availableActions: AvailableAction[]; transfer: Transfer |
| ParticipationsResponse | session: Session (unfiltered counts); items: Participation[]; totalCount: int (matching rows); asOf: timestamp |
| CandidatesResponse | participationId: UUID; purpose: assign, replace or correct; currentRevision: Int64; activeAssignmentId: UUID?; items: AssessorRef[]; totalCount: int; unavailableReason: error-code string? |
| DetailsResponse | session: Session; participation: Participation; asOf: timestamp |
| QualifiedAssessment | assessmentId: UUID; code: string; name: string |
| AssessorOverview | assessorId: UUID; employeeNumber: string; displayName: string; isCertified: bool; qualifiedAssessments: QualifiedAssessment[]; activeAssignmentCount: int |
| AssessorsResponse | items: AssessorOverview[]; totalCount: int; asOf: timestamp |
| DashboardResponse | domain: DomainRef; asOf: timestamp; sourceInformation: complete or incomplete; sessionCount: int?; activeAssignmentCount: int?; validAssignmentCount: int?; missingAssignmentCount: int?; attentionSessionCount: int?; upcomingSessions: Session[] |

Scheduled sessions require startsAt and null deadline; submission sessions require deadline and null startsAt when sourceInformation=complete. Incomplete time/reference data cannot be silently filled in. Incomplete sessions may only be disclosed if the assessment/domain link is known. Missing student identity is represented by student=null while retaining the source Participation.studentId; assignmentValidity is unavailable. Lists cannot leak unresolved resources whose domain is unknown.

### Readiness and validity

For complete source information: enrolledParticipantCount counts enrolled participations only; validAssignmentCount counts those with a currently valid active assignment; missingAssignmentCount = enrolledParticipantCount − validAssignmentCount. Withdrawn participations never contribute, even if an old relationship has not yet been terminated. A known-invalid active relationship does not count as valid. If required source facts are unknown (including unresolved certification/qualification), readiness is unavailable and these counts are null rather than deceptively zero. Complete empty sessions have all three counts 0.

| readiness | Meaning |
|---|---|
| fullyAssigned | Enrolled > 0 and valid equals enrolled |
| partiallyAssigned | 0 < valid < enrolled |
| notAssigned | Enrolled > 0 and valid = 0 |
| noParticipants | Enrolled = 0 with complete source information |
| unavailable | Required source data is missing/incomplete; counts are null |

readiness reports the assignment condition, not permission to release an assessment. Session status remains separate: completed does not itself close relationships or erase valid historical responsibility. New-assignment policy is checked separately.

assignmentValidity is valid (active relationship still satisfies known enrolment/certification/exact qualification), invalid (known rule violation), notAssigned (no active relationship), or unavailable (necessary facts unknown). availableActions uses assign, replace, correct, terminate, retryTransfer. assign needs no active relationship and current eligibility; replace/correct need an active relationship and an eligible alternative; terminate requires an active relationship and permission, not a valid new-assignment candidate. retryTransfer follows Transfer.retryAllowed. No action array promises a later write will succeed.

Candidates: resolve the scoped participation first. For purpose=assign an existing active relationship yields an empty list with assignmentAlreadyExists. For replace/correct the relationship **must not block lookup**: require an active relationship, evaluate alternative qualified/certified assessors for the exact assessment, and exclude the current assessor. No active relationship gives an empty list with noActiveAssignment. Other known blockers (withdrawn, cancelled, completed by default, missing data) give an empty list with the corresponding unavailableReason. No candidates but no participation blocker gives items=[], totalCount=0, unavailableReason=null; this is a normal empty state, not permission to assign arbitrarily. Revision/activeAssignmentId in the response are used for later confirmation.

The [eligibility service](../src/AssessorAssignment.Domain/Services/AssignmentEligibilityService.cs) evaluates the supplied facts. The application resolves current facts through [scoped HTTP clients](source-apis.md). A new assignment requires an open participation. Replacement and correction check the existing relationship and revision.

Assessor overview is read-only: only certified assessors with at least one currently qualified assessment in the chosen domain appear. qualifiedAssessments contains unique assessment IDs/codes in that domain. activeAssignmentCount counts their active relationships in that domain, including a relationship that has become invalid for another assessment; it does not count ended history or other domains. Assessor eligibility is not exclusive domain ownership. No source-admin edit route is added.

### Dashboard and session selections

`sessionCount` covers the user's scoped sessions. `activeAssignmentCount` includes all active relationships in that scope, including invalid relationships. `validAssignmentCount` sums valid assignments across all statuses. Each **session** retains its actual progress and gap as defined under Readiness and validity.

Only the **dashboard** `missingAssignmentCount` represents operational workload. It sums known gaps on sessions with **status** `scheduled`, including both scheduled tests and submissions. A withdrawn participation contributes nothing. An invalid relationship leaves a gap for an enrolled participant. Dates only restrict `upcomingSessions`, which uses the first three complete scheduled sessions strictly after the reference instant.

With `Demo:ReferenceDate` configured on the API, the reference instant is midnight at the start of that date in `Europe/Amsterdam`. The dashboard, session list and session participation list add the optional top-level `demoReferenceDate` string, for example `"demoReferenceDate": "2026-12-14"`. The session's original `startsAt` and `deadline` remain in the payload. Without configuration the field is omitted and the dashboard uses `asOf` as its reference instant. In both cases `asOf` records technical server time for the response and feedback deadlines. The demo date does not determine progress, scope or action rights. The example adapter uses its existing scenario clock and fixture responses. See the [demonstration instructions](demo/dashboard.md#set-a-reference-date-for-a-live-demo).

| Status | Contribution to workload | Reason for a known positive gap |
|---|---|---|
| `scheduled` | Session gap | `missing` |
| `completed` | 0 | None. Actual progress stays visible in the regular list. |
| `cancelled` | 0 | None |

`attentionSessionCount` counts a session once for a scheduled gap or any combination of independent signals. All statuses can have incomplete source facts (`unavailable`), invalid active relationships (`invalid`), failed publication or processing (`failed`) and expired feedback waits (`unconfirmed`). Check transfers at the current participation revision including terminations. A completed session with a failed transfer leaves the attention list after successful recovery if no other reason remains, even if its progress is partial. An empty session by itself has no attention reason.

Incomplete source information sets `sourceInformation=incomplete` and makes the aggregate valid count null. The dashboard workload is null only if a scheduled gap is unknown. A completed or cancelled session with incomplete facts still contributes zero to workload and one to attention through `unavailable`. Session and active counts stay known. A known empty scope returns zeroes. S01 disables drill-down for unknown metrics and offers retry.

On `GET /api/sessions`, omit `selection` for the regular list or combine one value with all other filters using AND. `active` requires an active relationship, `missing` requires positive operational workload and `attention` uses the full union above. Only the attention selection adds `attentionReasons: string[]` with every applicable reason. Compare the [original dashboard](examples/dashboard-response.json) with [the first session completed](examples/dashboard-completed-response.json), [remaining work](examples/sessions-missing-response.json) and [the remaining attention row](examples/sessions-attention-response.json). See the [S01 walkthrough](demo/dashboard.md) for the live dataset.

## 5. Assignment commands and results

Each command body is `{ "items": [ ... ] }`. One row is an individual action; multiple rows are bulk. The frontend submits only explicitly confirmed participant-to-assessor mappings. Even allocation remains a frontend proposal; the API does not redistribute, expand selection, seed a relationship or write on preview.

| Request row | Mandatory properties |
|---|---|
| CreateAssignmentItem | participationId: UUID; assessorId: UUID; expectedRevision: Int64 |
| ReplaceAssignmentItem | participationId: UUID; replacementAssessorId: UUID; expectedActiveAssignmentId: UUID; expectedRevision: Int64; kind: replace or correct; reason: string |
| TerminateAssignmentItem | participationId: UUID; expectedActiveAssignmentId: UUID; expectedRevision: Int64; reason: string |

CreateAssignmentsRequest, ReplaceAssignmentsRequest and TerminateAssignmentsRequest have exactly one required property, items, containing their corresponding row type. An empty array, invalid JSON/types/UUID/revision, missing property or unknown member is malformed. Reject the entire request before processing any row. A missing reason property is structurally invalid (invalidRequest with missingTerminationReason in details); a present but blank reason fails its row with missingTerminationReason. Reason is a short business explanation, not medical or student-facing commentary. No sensitive details or retention policy are introduced.

Actor comes from the server's simulated-user mapping, never a request property. Creation and replace/correct revalidate enrolment, session policy, assessor existence, certification and exact assessment qualification. Replacement also requires a different candidate; same assessor → invalidReplacementCandidate. Termination requires current relationship/revision, permission and reason; it may close an invalid relationship on a withdrawn/cancelled/completed participation and does not require eligibility for a new one.

Validate scope first, then known source data, revision, expected relationship and operation rules. Missing source facts do not authorize a new relationship. For replacement/termination, mismatched non-null expected relationship at an otherwise matching revision yields revisionConflict; absent current relationship yields noActiveAssignment. A stale revision yields revisionConflict. Any failure leaves the row's old state, audit, revision and outbox unchanged.

On a state-changing success, commit relationship(s), actor/time/reason audit, incremented per-participation revision and one persisted AssignmentStateChanged envelope atomically. Replacement/correction closes the old and starts the new at the same instant. Failure must preserve the original valid active relationship. Termination produces a final state with null ActiveAssignmentId and AssessorId. Publication is asynchronous; the immediate transfer result is normally pendingPublication. No separate outgoing event for the transient gap during replacement.

### One assessment session per command

Before processing any row, the API checks the distinct assessment sessions of all participations visible to the selected user. This applies to create, replace, correct and terminate. If the visible participations span more than one session, the entire request fails with HTTP 400 and error code `invalidRequest`, even when the sessions belong to the same assessment. The API returns an ErrorResponse without row results and writes no assignments, revisions, audit entries or outbox messages. Submit a separate request for each session.

Unknown and out-of-domain participation IDs do not count towards this check. If the request passes validation, their first occurrence fails with `resourceNotFound` in the HTTP 200 result. Subsequent occurrences are skipped as duplicates. These rows disclose no student, assignment, revision or transfer data. Other valid rows can still succeed.

### OB-05: partial bulk is the agreed PoC decision

Each participation is validated and committed independently. A later failed row does not roll back earlier successes. Exactly one result per input position, in input order; rowIndex is zero-based. First occurrence of a ParticipationId owns its attempt; later occurrences are skipped with duplicateParticipation even when the first row failed or supplied a different candidate. Never apply the second row. Duplicate handling must apply the same scope redaction as other results.

This is the agreed PoC choice under the still-open FO design decision **OB-05**, not stakeholder validation or a production transaction decision. The [mixed request](examples/bulk-request.json)/[result](examples/bulk-result.json) contains two commits and one assessorNotQualified failure after qualification was revoked. Successful rows must not be automatically resubmitted. To recover failed rows, refresh facts/revision/candidates as needed, obtain confirmation, send **only those rows with a new Idempotency-Key**, and revalidate.

### Durable duplicate protection and conflicts

The PoC guarantees durable protection of **assignment state**, rather than exact replay of HTTP responses. Successfully committed rows remain persisted after application restart. Each row atomically commits its assignment changes, audit, revision and outbox event (section 5); optimistic revision/relationship checks and the single-active-relationship constraint protect against concurrent, repeated and contradictory writes. A failed, stale, duplicate or verified unchanged row creates no assignment, audit entry, revision increment or outbound event. These guarantees do not depend on retaining an HTTP response or remembering a key in process memory.

Every POST still requires Idempotency-Key for client correlation, echoed as requestId for assignment commands. Accidental repetition of an identical command keeps its key and payload; a newly confirmed action or outstanding-row recovery uses a new key. The server validates current authoritative state on every submission, including the same key after restart. A key never bypasses scope, expectedRevision, expected relationship or eligibility checks. Exact reproduction of historical status/body, an Idempotency-Replayed header, a durable command-response store and automatic resumption of partially executed batch commands are **outside this PoC scope**.

A repeated command may return unchanged or conflict depending on current persisted state. An old expectedRevision after success yields a failed revisionConflict, even with the original key; the [identical repeated request/result](examples/assignment-repeat-result.json) and [unchanged history](examples/assignment-preserved-history-response.json) illustrate this after restart. At the current matching revision, a create requesting the already-active **same** assessor can return unchanged if all current eligibility checks pass; it adds nothing and keeps the current revision/transfer. A different assessor fails assignmentAlreadyExists; use replace. Repeated terminate against no active relationship fails noActiveAssignment at a matching revision, or revisionConflict if stale. Never reactivate an ended ID. Examples also include [stale request/result](examples/assignment-stale-result.json), [verified unchanged request/result](examples/assignment-unchanged-result.json) and [duplicate-row request/result](examples/duplicate-result.json).

A manual create, replace, correction or termination can return `failed` with `temporaryWriteConflict`. The row keeps the submitted index and participation ID, available scoped student details and freshly read local state (active ID, revision and transfer). The server continues with the next distinct participation. Duplicate rows remain skipped. This code never represents an uncertain commit or a failed rollback. S08 offers the failed participation for review, fetches current facts and requires confirmation before another POST.

An accepted all-failed assignment command is still HTTP 200 with failed counts. HTTP 200 alone does not establish row success. A lost response or technical interruption can leave some rows committed; a 5xx must not imply rollback of those rows. After interruption, the frontend first retrieves authoritative participations/details/history and revisions, preserves completed rows, refreshes candidates/facts and obtains confirmation for **only the outstanding intended changes**. It sends those rows with their current expected revisions and a new key. If current state differs from the intended mapping, show the conflict for review rather than silently replacing it. The server does not automatically finish the old batch. See [the interrupted snapshot](examples/bulk-interrupted-participations-response.json), [outstanding-only request](examples/bulk-outstanding-request.json) and [final state](examples/bulk-outstanding-participations-response.json).

This retains FO-AC04's individual/bulk partial processing and targeted recovery, and FO-AC06's revalidation, atomic rows and protection of successful changes. Durable state integrity is required; historical HTTP response reproduction is not.

### Common CommandResult

| DTO | Required properties |
|---|---|
| ResultSummary | totalSubmitted: int; processedCount: int; unchangedCount: int; skippedCount: int; failedCount: int |
| RowResult | rowIndex: int; participationId: UUID (echoed input); student: StudentRef?; status: processed, unchanged, skipped or failed; errorCode: string?; message: string; assignmentId: UUID?; currentRevision: Int64?; transfer: Transfer? |
| CommandResult | requestId: UUID (Idempotency-Key); summary: ResultSummary; results: RowResult[] |

Counts sum to totalSubmitted, which equals input/result length. processed changed state; unchanged is a successful verified no-op; skipped was not attempted because of a duplicate input; failed was not committed and has a reason. processed/unchanged use errorCode=null. skipped/failed use a stable code and nonempty reason, with student identity only when safely scoped. assignmentId is the resulting active relationship; it is null after termination. A failed replacement can return the unchanged current active ID to an authorized caller. currentRevision is the stored revision after the row, not the submitted expectation. A failed new assignment at revision 0 has transfer=notApplicable; failed external processing never changes a local processed row into failed.

For a denied/unknown resource, student/currentRevision/assignmentId/transfer are null. For an authorized row, transfer reports the existing current local state's transfer, even on a failed new request; it must not manufacture a new event for the failure. These details let S08 show totals, names/reasons, preserved successes and targeted failed rows without a running backend.

## 6. External processing and controlled recovery

| Transfer field | Type / meaning (all mandatory) |
|---|---|
| participationId | UUID |
| revision | Int64: current assignment-state revision |
| eventId | UUID?: persisted AssignmentStateChanged envelope.EventId; null only for notApplicable |
| status | Enum below |
| lastUpdatedAt | Timestamp?: null for no state/event |
| feedbackReceivedAt | Timestamp?: null until applicable feedback |
| errorCode | String?: HTTP transfer error such as publicationFailed, externalProcessingFailed or feedbackTimeout |
| errorMessage | String?: technical/user-readable explanation without sensitive source data |
| retryAllowed | Bool: current scoped state permits an explicit retry |

| status | Meaning |
|---|---|
| notApplicable | Revision 0; no assignment-state event has ever been committed. No pending external work. |
| pendingPublication | State/event committed locally, publication not yet confirmed; not proof of consumer receipt. |
| awaitingFeedback | Publication succeeded; matching latest feedback has not arrived within the configured observation window yet. |
| confirmed | Matching latest feedback reports Succeeded. This says external state processing succeeded, not assessment release. |
| failed | A known publication error or matching negative feedback; inspect reason. Local assignment remains saved. |
| unconfirmed | Configurable feedback deadline elapsed without matching confirmation. Neither confirmed nor demonstrated failure. |

For a matching revision that is not already confirmed, negative feedback sets errorCode=externalProcessingFailed; preserve relevant source reason in errorMessage (the mock uses SIMULATED_FAILURE). Publication errors use publicationFailed; silence uses feedbackTimeout with status unconfirmed. Clear errors on a new retry/confirmation. The timeout duration is an explicit configurable PoC experiment, not a confirmed functional/production SLA; examples show elapsed times without choosing a production threshold. A late matching success may move failed or unconfirmed to confirmed. The precedence rules below also apply during and after a technical retry.

Existing broker correlation is unchanged:

- One new assignment-state revision has one persisted `EventEnvelope<AssignmentStateChanged>.EventId`. The payload contains ParticipationId and Revision, plus StudentId/SessionId, active IDs and AssignmentRequirementMet. No actor, audit record or business reason is sent.
- `AssignmentProcessingResult.OriginalEventId`, ParticipationId and Revision must all match the current persisted event before it affects current transfer status; Consumer/ProcessedAt and Succeeded/Failed are feedback facts. Feedback envelope.EventId is a separate message identity. Only the expected AssessmentConsumer feedback is applicable in this PoC.
- Deduplicate feedback by its envelope.EventId. Re-receiving the same envelope changes neither transfer status/timestamps nor assignment/audit/revision/outbox state. Unknown correlations and feedback for an older revision cannot overwrite the current revision's transfer state.
- **Confirmed processing is terminal for the same assignment revision.** Once matching success is recorded, ignore subsequent failure feedback for that revision, including a distinct delayed failure envelope from an earlier attempt. Keep the confirmation timestamps and retryAllowed=false. Feedback may update transfer metadata before confirmation; it never creates assignment history or an assignment-state revision.
- A technical retry reuses the original assignment event identity and revision. It cannot reset a confirmed revision or bypass its terminal state. A later local assignment change creates a new revision/event with its own transfer state.
- The current state after termination still has a revision/event and a transfer status; it is **not** notApplicable just because active IDs are null.

RetryTransferRequest has exactly `expectedRevision: Int64` and `originalEventId: UUID`. After scope/header/body checks, reject a stale revision with HTTP 409 revisionConflict; reject a mismatched event, no current event, pending/awaiting/confirmed state or other disallowed attempt with HTTP 409 transferRetryNotAllowed. Only current failed/unconfirmed state with retryAllowed=true can be deliberately retried. Reuse the same persisted envelope/EventId and payload/revision; return HTTP 200 Transfer with pendingPublication, cleared errors/feedbackReceivedAt and retryAllowed=false. No new assignment, revision, original assignment audit or outgoing-state record is created. Transport-attempt tracking, if needed, is separate from assignment history. Every repeated HTTP retry is checked against the current transfer state: while pending/awaiting/confirmed, return transferRetryNotAllowed (409), including after restart and with the same key. No exact replay of the prior response is promised; a fresh key also cannot enqueue another retry while already pending. Requeue/state transition must be coordinated per participation so concurrent retries cannot both enqueue work. Recheck all server conditions at execution, not just the displayed button.

[scenarios.json](examples/scenarios.json), feedbackSequence, gives a sequential broker/HTTP example: failure, explicit retry, success, a delayed distinct failure and duplicate envelopes. The [confirmed transfer](examples/transfer-retry-confirmed-response.json) stays byte-for-byte unchanged after the delayed failure and duplicates. The sequence then advances to replacement revision 2 and receives revision 1 feedback, retaining [revision 2's transfer](examples/transfer-replaced-pending-response.json). Broker envelopes are inline fixture metadata using the existing Service Bus contracts; no HTTP route accepts feedback bodies.

## 7. Errors and validation

All request-level errors use ErrorResponse, not CommandResult:

```json
{
  "error": {
    "code": "resourceNotFound",
    "message": "Resource not found.",
    "traceId": "99999999-9999-4999-8999-999999999999",
    "details": []
  }
}
```

ErrorResponse.error has code:string, message:string, traceId:UUID and details:ErrorDetail[]. ErrorDetail has path:string (e.g. items[0].reason), code:string and message:string. Never echo another domain's values or submitted sensitive text in messages. Per-row errors use RowResult.errorCode/message instead. Top-level tracing need not disclose a stored resource. Error responses and reads must not mix an old user's cached body into a new domain context.

| Code | Where / HTTP policy | Domain mapping / meaning |
|---|---|---|
| missingUserContext | Request 400 | Missing/blank required demo header |
| invalidUserContext | Request 400 | Unknown/malformed/repeated demo header |
| invalidRequest | Request 400 | Malformed shape, types, IDs, enums or query, empty items, missing key or required property, or visible participations from multiple assessment sessions. No rows are processed. |
| resourceNotFound | Read/retry 404; command row failed | Unknown or unauthorized resource, identical disclosure |
| participationNotEnrolled | Row failed / candidate blocker | NotEnrolled |
| sessionCancelled | Row failed / candidate blocker | SessionCancelled |
| sessionCompleted | Row failed / candidate blocker | SessionCompleted under current policy |
| missingSourceData | Row failed / candidate blocker | MissingData, missing linked facts or unknown source enum |
| assessorNotFound | Row failed | No visible existing assessor; HTTP-specific existence lookup |
| assessorNotCertified | Row failed | AssessorNotCertified |
| assessorNotQualified | Row failed | AssessorNotQualified for the exact assessment, including revoked flag |
| assignmentAlreadyExists | Row failed / candidate blocker | AlreadyAssigned for create with a different assessor |
| noActiveAssignment | Row failed / candidate blocker | Replace/correct/terminate requires an active relationship |
| revisionConflict | Row failed; retry request 409 | Expected revision/relationship no longer current |
| temporaryWriteConflict | Command row failed, HTTP 200 | Three pre-commit lock failures, each with a confirmed transaction rollback. Review this participation again in S08. |
| duplicateParticipation | Row skipped | Later occurrence in same request, deterministic first-occurrence rule |
| missingTerminationReason | Row failed, or invalidRequest detail | Blank business reason; missing property is a preflight shape error |
| invalidReplacementCandidate | Row failed | Same assessor selected or invalid replacement context; other eligibility failures retain their specific code |
| transferRetryNotAllowed | Retry request 409 | Not latest event or current state cannot retry |
| publicationFailed | Transfer reason, not local row failure | Known outbound publication error |
| externalProcessingFailed | Transfer reason, not local row failure | Matching consumer rejection |
| feedbackTimeout | Transfer reason with unconfirmed | No matching feedback before observation deadline |

Eligible maps to successful eligibility, not an error. Wire codes are HTTP strings and do not require editing domain enums. Explicitly map the existing [AssignmentEligibilityResult](../src/AssessorAssignment.Domain/Enums/AssignmentEligibilityResult.cs); do not cast enum ordinals or forward EF errors. Domain SessionStatus includes Unknown whereas the transport status enum does not; unknown source data maps to missingSourceData.

Completed sessions block **new relationships**, including replace/correct, by default. A future configuration equivalent to the domain's allowCompletedSessions can explicitly enable this PoC experiment; apply it consistently to candidates, action hints and confirmation. It is not a request flag controlled by the browser. OB-04 remains experimental. Becoming completed alone does not trigger termination. Cancellation does not authorize creation; a scoped explicit termination remains possible. Automatic responses to other source mutations are outside this ticket's implementation scope.

## 8. History and audit

HistoryResponse: participationId:UUID, student:StudentRef?, revision:Int64, assignments:Assignment[], audit:AuditEntry[]. AuditEntry: auditId:UUID, assignmentId:UUID, action:created/corrected/replaced/terminated, actor:Actor, occurredAt:timestamp, reason:string?, sourceEventId:UUID?. User actions have sourceEventId=null; a future source-triggered action may identify its source event with type=system. Creation reason is null; closure/correction/replacement requires a business reason. No retention rule is specified here.

assignments answers **who was responsible during which interval**. audit separately answers **who performed an action, when and why**. An active Assignment has null endedAt/endedBy/endReason; an ended one has all three closure values. No active relationship appears as reopened history. Replace/correct is one state-change action referencing the new assignment; history retains the old ended row and new row with a shared transition instant. Termination audit references the ended assignment. In a failure there is neither closure nor replacement audit. Transfer retries do not duplicate assignment audit.

Only this ParticipationId's history is returned, not all attempts of the student. The [details](examples/participation-details-response.json) and [history](examples/history-response.json) examples show revision 3 after create → replace → terminate. The independent resit remains revision 0. Empty history returns arrays [], revision 0; it is not an error. Scope restrictions match all other business endpoints.

## 9. Offline examples and scenario boundaries

[scenarios.json](examples/scenarios.json) is fixture metadata, **not an endpoint DTO**. It records source facts, stable IDs, scenario resets and each exchange's method/route/headers/status/body filename. Use it to load JSON in an example adapter without a running backend. All other files are request/response bodies, not claimed captures from live endpoints.

This is a deliberately small, source-contract-compatible HTTP fixture, not a dump of the 1,000-event SimulationData dataset. Only the five domain identities are reused; the other example identities are separately named UUIDs. No production/person data or exclusive student-domain rule is implied. Source-like facts in the metadata correspond to the existing seven Upserted shapes. HTTP annotations, assignment state and users are not additions to those broker contracts.

- **baseline:** three scheduled/submission sessions in Technology plus one Business session with an existing participation by the same student A; three enrolled and one withdrawn participation in the main session, one independent resit of the same student at a later session, an empty submission session, no assignments. User list covers all five domains. Dates use the visible fixture asOf, not DateTime.Now.
- **individual:** reset to baseline, then assign student A at revision 1. Stale/unchanged/duplicate and delivery-state examples branch from here as indicated. confirmed, failed and unconfirmed are alternative observations, not simultaneous states. The identical original key/payload after restart conflicts at stale revision 0; a refreshed request at matching revision can be unchanged. Neither changes assignment history.
- **bulk:** independently reset to baseline, revoke the third assessor's exact qualification between selection and confirmation, then submit A/B/C. A and B commit; C fails at revision 0. Post-bulk sessions, assessor counts and dashboard share that snapshot. Do not apply the individual create and bulk create as sequential new commands.
- **lifecycle:** start from individual, replace A at revision 2, terminate the new relationship at revision 3. Correction is an alternative replacement request, not another operation after termination. History and details match the terminated snapshot; resit state does not change.
- **source-incomplete:** unfiltered Technology list retains all three scoped sessions. The main session has incomplete source facts, null counts and readiness=unavailable; the other two remain complete and unchanged.
- **scope:** Business's existing participation is visible to the Business user. Technology receives the same generic 404 or redacted command row as an unknown ID, although the student also has an in-scope Technology participation. History, candidates, transfer and retry use the same policy.
- **replacement-failed:** from individual, revoke Casey's qualification and try to replace Alex with Casey. The failure retains valid active Alex, revision 1, the creation audit and original event. Follow-up detail/history reads show that preserved state.
- **interrupted-bulk:** reset to baseline without revocation, commit only A, then interrupt before B/C and lose the HTTP response. After restart read the current rows and A's history, then confirm only B/C. The final read preserves A and shows one assignment per enrolled participation. Manifest interruptedBulk records the lost-response boundary; it is not a fabricated all-or-nothing CommandResult.
- **feedback-sequence:** unlike the independent delivery snapshots, feedbackSequence is sequential. Failure, retry, success and delayed/duplicate failures preserve terminal confirmation; old revision feedback cannot change a newer revision.

The catalogue generated with these fixtures lists all exchanges below. A mixed-result HTTP 200 must render a partially failed operation on S08, retaining successful rows and showing the failed student's reason. Switching back or refreshing must use reads, never reissue POST automatically.

| Exchange / scenario | HTTP | Request example | Response example |
|---|---|---|---|
| Five demo users (baseline) | GET, response 200 | No body | [users-response.json](examples/users-response.json) |
| Baseline sessions (baseline) | GET, response 200 | No body | [sessions-response.json](examples/sessions-response.json) |
| Main participations (baseline) | GET, response 200 | No body | [participations-response.json](examples/participations-response.json) |
| Independent resit (baseline) | GET, response 200 | No body | [resit-participations-response.json](examples/resit-participations-response.json) |
| Create candidates (baseline) | GET, response 200 | No body | [candidates-response.json](examples/candidates-response.json) |
| Replacement candidates (individual) | GET, response 200 | No body | [replacement-candidates-response.json](examples/replacement-candidates-response.json) |
| Withdrawn candidate blocker (baseline) | GET, response 200 | No body | [candidates-empty-response.json](examples/candidates-empty-response.json) |
| Individual create (baseline -> individual) | POST, response 200 | [assignment-request.json](examples/assignment-request.json) | [assignment-result.json](examples/assignment-result.json) |
| Stale revision (individual) | POST, response 200 | [assignment-stale-request.json](examples/assignment-stale-request.json) | [assignment-stale-result.json](examples/assignment-stale-result.json) |
| Verified no-op (individual) | POST, response 200 | [assignment-unchanged-request.json](examples/assignment-unchanged-request.json) | [assignment-unchanged-result.json](examples/assignment-unchanged-result.json) |
| Duplicate input (individual) | POST, response 200 | [duplicate-request.json](examples/duplicate-request.json) | [duplicate-result.json](examples/duplicate-result.json) |
| Mixed bulk after qualification revocation (baseline -> bulk) | POST, response 200 | [bulk-request.json](examples/bulk-request.json) | [bulk-result.json](examples/bulk-result.json) |
| Recover failed row only (bulk -> bulkRecovered) | POST, response 200 | [bulk-recovery-request.json](examples/bulk-recovery-request.json) | [bulk-recovery-result.json](examples/bulk-recovery-result.json) |
| Post-bulk sessions (bulk) | GET, response 200 | No body | [sessions-after-bulk-response.json](examples/sessions-after-bulk-response.json) |
| Fully assigned main session (bulkRecovered) | GET, response 200 | No body | [sessions-fully-assigned-response.json](examples/sessions-fully-assigned-response.json) |
| Incomplete source snapshot (sourceIncomplete) | GET, response 200 | No body | [sessions-incomplete-response.json](examples/sessions-incomplete-response.json) |
| Replace atomically (individual -> replaced) | POST, response 200 | [replacement-request.json](examples/replacement-request.json) | [replacement-result.json](examples/replacement-result.json) |
| Correction alternative (individual -> corrected (alternative to replaced)) | POST, response 200 | [correction-request.json](examples/correction-request.json) | [correction-result.json](examples/correction-result.json) |
| Terminate replacement (replaced -> terminated) | POST, response 200 | [termination-request.json](examples/termination-request.json) | [termination-result.json](examples/termination-result.json) |
| Terminated participation details (terminated) | GET, response 200 | No body | [participation-details-response.json](examples/participation-details-response.json) |
| Separate history and audit (terminated) | GET, response 200 | No body | [history-response.json](examples/history-response.json) |
| Empty history (baseline (also unchanged by lifecycle)) | GET, response 200 | No body | [history-empty-response.json](examples/history-empty-response.json) |
| Pending publication (individual) | GET, response 200 | No body | [transfer-pending-response.json](examples/transfer-pending-response.json) |
| Transfer awaiting (individual -> delivery-awaiting (alternative observation)) | GET, response 200 | No body | [transfer-awaiting-response.json](examples/transfer-awaiting-response.json) |
| Transfer confirmed (individual -> delivery-confirmed (alternative observation)) | GET, response 200 | No body | [transfer-confirmed-response.json](examples/transfer-confirmed-response.json) |
| Transfer failed (individual -> delivery-failed (alternative observation)) | GET, response 200 | No body | [transfer-failed-response.json](examples/transfer-failed-response.json) |
| Transfer unconfirmed (individual -> delivery-unconfirmed (alternative observation)) | GET, response 200 | No body | [transfer-unconfirmed-response.json](examples/transfer-unconfirmed-response.json) |
| Controlled retry (delivery-failed OR delivery-unconfirmed -> retryPending) | POST, response 200 | [transfer-retry-request.json](examples/transfer-retry-request.json) | [transfer-retry-response.json](examples/transfer-retry-response.json) |
| Scoped assessors (bulk) | GET, response 200 | No body | [assessors-response.json](examples/assessors-response.json) |
| Scoped dashboard (bulk) | GET, response 200 | No body | [dashboard-response.json](examples/dashboard-response.json) |
| Missing context (any) | GET, response 400 | No body | [missing-user-context-response.json](examples/missing-user-context-response.json) |
| Unknown context (any) | GET, response 400 | No body | [invalid-user-context-response.json](examples/invalid-user-context-response.json) |
| Unknown resource (any) | GET, response 404 | No body | [resource-not-found-response.json](examples/resource-not-found-response.json) |
| Redacted row failure (any) | POST, response 200 | [redacted-request.json](examples/redacted-request.json) | [redacted-result.json](examples/redacted-result.json) |
| Retry not allowed (delivery-confirmed) | POST, response 409 | [transfer-retry-not-allowed-request.json](examples/transfer-retry-not-allowed-request.json) | [transfer-retry-not-allowed-response.json](examples/transfer-retry-not-allowed-response.json) |
| Business user reads existing participation (baseline) | GET, response 200 | No body | [business-participations-response.json](examples/business-participations-response.json) |
| Other-domain participation denied details (baseline) | GET, response 404 | No body | [resource-not-found-response.json](examples/resource-not-found-response.json) |
| Other-domain participation denied/history (baseline) | GET, response 404 | No body | [resource-not-found-response.json](examples/resource-not-found-response.json) |
| Other-domain participation denied/candidates (baseline) | GET, response 404 | No body | [resource-not-found-response.json](examples/resource-not-found-response.json) |
| Other-domain participation denied/transfer (baseline) | GET, response 404 | No body | [resource-not-found-response.json](examples/resource-not-found-response.json) |
| Other-domain command redacted (baseline) | POST, response 200 | [out-of-domain-request.json](examples/out-of-domain-request.json) | [out-of-domain-result.json](examples/out-of-domain-result.json) |
| Other-domain recovery denied (baseline) | POST, response 404 | [transfer-retry-request.json](examples/transfer-retry-request.json) | [resource-not-found-response.json](examples/resource-not-found-response.json) |
| Failed replacement preserves original (individual + revocation -> replacementFailed) | POST, response 200 | [replacement-failed-request.json](examples/replacement-failed-request.json) | [replacement-failed-result.json](examples/replacement-failed-result.json) |
| Original remains active after failed replacement (replacementFailed) | GET, response 200 | No body | [assignment-preserved-details-response.json](examples/assignment-preserved-details-response.json) |
| Original remains active after failed replacement/history (replacementFailed) | GET, response 200 | No body | [assignment-preserved-history-response.json](examples/assignment-preserved-history-response.json) |
| Repeat processed command after restart (individual after restart -> individual) | POST, response 200 | [assignment-request.json](examples/assignment-request.json) | [assignment-repeat-result.json](examples/assignment-repeat-result.json) |
| One relationship and audit after repeated command (individual after repeat) | GET, response 200 | No body | [assignment-preserved-history-response.json](examples/assignment-preserved-history-response.json) |
| Refresh authoritative rows after interrupted bulk (interruptedBulk) | GET, response 200 | No body | [bulk-interrupted-participations-response.json](examples/bulk-interrupted-participations-response.json) |
| Inspect committed row after interrupted bulk (interruptedBulk) | GET, response 200 | No body | [assignment-preserved-history-response.json](examples/assignment-preserved-history-response.json) |
| Confirm only outstanding rows after refresh (interruptedBulk -> interruptedBulkRecovered) | POST, response 200 | [bulk-outstanding-request.json](examples/bulk-outstanding-request.json) | [bulk-outstanding-result.json](examples/bulk-outstanding-result.json) |
| Current rows after outstanding-only recovery (interruptedBulkRecovered) | GET, response 200 | No body | [bulk-outstanding-participations-response.json](examples/bulk-outstanding-participations-response.json) |
| Confirmed after retry success (feedbackSequence after success) | GET, response 200 | No body | [transfer-retry-confirmed-response.json](examples/transfer-retry-confirmed-response.json) |
| Still confirmed after delayed failure (feedbackSequence after delayed failure) | GET, response 200 | No body | [transfer-retry-confirmed-response.json](examples/transfer-retry-confirmed-response.json) |
| New revision unaffected by older feedback (feedbackSequence after replacement and old feedback) | GET, response 200 | No body | [transfer-replaced-pending-response.json](examples/transfer-replaced-pending-response.json) |

## 10. Traceability, assumptions and review decisions

The supplied request states that the functional choices were reviewed against Functional Design v1.3. The full FO text is not copied into this repository; the mapping below links contract surfaces to FO identifiers without inventing their original wording. It is implementation traceability, not completed acceptance evidence.

| FO reference | Contract surfaces / linked implementation work |
|---|---|
| FO-AC01 | Participation identity, exact eligibility, single active relationship, atomic create/result; #17/#18/#19/#24/#26/#28 |
| FO-AC02 | Sessions, participants, candidates, detail/history, dashboard/assessor reads and offline JSON; #21/#23/#24/#31/#42/#43/#44. [Session navigation in #93](frontend.md#assignment-navigation-poc-38) uses the same reads. |
| FO-AC03 | Immutable correction/replacement/termination, participation-specific resits and reasons; #29/#30/#41 |
| FO-AC04 | One-row/multi-row commands, even-distribution preview boundary, partial results, authoritative refresh and outstanding-only recovery after interruption (OB-05); #33/#34/#35 |
| FO-AC05 | Separate saved state/delivery and existing event correlation, source-derived data; #18/#20/#36/#38/#45 |
| FO-AC06 | Revalidation, persisted revision/relationship duplicate protection, per-row atomicity after restart, protected successful rows; #19/#26/#29/#33/#38 |
| FO-AC07 | Trusted demo-user mapping, scoped reads/writes/history/retry, identical not-found/redacted rows; #22/#24/#31/#42 |
| FO-AC08 | Immutable ended relationships and separate actor/reason audit; #17/#29/#31/#32 |
| FO-AC09 | Example/HTTP adapter, confirmation/conflicts, domain-switch isolation, result/delivery/UI states and legacy hash handling in the browser; #15/#21/#25/#27/#39/#43/#93 |
| FO-AC10 | Scoped progress/counts, explicit selection and per-row processing, read-only assessor totals; #23/#24/#33/#34/#42/#46 |

FO-AC11 is outside this PoC contract. No production integration, release workflow or account system is introduced.

Technical choices proposed for review by both developers: required Idempotency-Key for correlation and durable state/revision duplicate protection; first-occurrence duplicate policy; JSON schemas/codes, action/validity/readiness enums and null rules; one-response unpaged lists/filter/order definitions; dashboard attention counting; fixture user IDs and source-compatible subset. They make parallel implementation concrete without claiming prior stakeholder approval.

Agreed PoC choices still unvalidated for production: simulated authorization; partial per-row processing under open OB-05; domain-level Completed option under open OB-04; configurable feedback observation window; no minimum assessor/four-eyes constraint pending stakeholder confirmation. Production OOAPI compatibility, source ordering/version policy, hosting and historical command-response storage/automatic batch resumption remain outside this PoC contract. These open implementation/production questions do not prevent reviewing the HTTP shape; they must not be silently treated as resolved by examples.

## 11. Validation and handoff

From the repository root, run the complete reproducible contract validation with one command:

```powershell
.\tools\Validate-HttpContract.ps1
```

Prerequisites: the repository's .NET SDK and Python 3 available as `python` (standard library only). PowerShell 5.1 is sufficient on the documented Windows setup. The script resolves paths from its own location, stops on either validator's failure and runs:

- [tools/check_http_examples.py](../tools/check_http_examples.py): the original implementation's consistency checker, made portable and extended for these review findings. It parses every example with duplicate-key detection and checks source/reference integrity, scope and redaction, collection completeness, row/revision/count summaries, candidates, history, interrupted recovery, repeated submissions, feedback precedence, transfer identity and local documentation links.
- [HttpExampleTests](../tests/AssessorAssignment.Tests/Contracts/HttpExamples/HttpExampleTests.cs): the original .NET harness moved into the existing xUnit project, with [test-only DTOs](../tests/AssessorAssignment.Tests/Contracts/HttpExamples/HttpExampleDtos.cs). Every HTTP body named by the manifest must deserialize/serialize through its strict typed shape; the test also rejects uncatalogued JSON files, checks source records through the existing Upserted types, compares domain identities to SimulationData, checks feedback through the existing broker envelope/result types and rejects invalid serializer inputs. Fixture JSON is copied to test output by the existing test project. The typed checks also run in the normal solution test suite.

scenarios.json is metadata, not an HTTP endpoint DTO. Its source facts and inline feedback envelopes are validated separately. No production DTO library, endpoints, services, frontend behavior, database schema or Service Bus contract is introduced.

Run the existing solution regression checks separately:

```powershell
dotnet build AssessorAssignment.sln --configuration Release
dotnet test AssessorAssignment.sln --configuration Release --no-build
```

**These checks validate fixtures and their declared state transitions, not implemented endpoint or broker processing behavior.** Bas can deserialize the shapes; Jarno can render success, conflicts, partial recovery, redaction and delivery states offline. Both developers review the contract before adoption.

### Validation record - 18 December 2026

**Historical contract review.** For current results see the [verification record](demo/verification.md). The checked-in harness preserves the original implementation checks and extends them for the independent review. There are 62 JSON files: 61 HTTP bodies catalogued by 54 exchanges, plus scenarios.json with 30 source records, one qualification revocation and the sequential feedback metadata. All examples are included in the documented command. The solution uses .NET SDK 10.0.405. The reproducible validation passes, the Release build succeeds, and all 57 solution tests pass (0 failed/skipped). The pre-existing xUnit2031 warning remains at DatasetIntegrityTests.cs:129. No endpoint behavior or stakeholder acceptance is claimed.
