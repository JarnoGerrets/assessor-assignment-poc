# Central application HTTP contract — POC-01

Contract proposal for [issue #13](https://github.com/JarnoGerrets/assessor-assignment-poc/issues/13), based on the agreed PoC rules supplied for Functional Design v1.3. **Both developers must review this contract before treating it as the implementation baseline.** These routes and DTOs are documentation, not implemented endpoints or evidence of stakeholder validation. The current API only hosts health/OpenAPI; no handler, service, frontend, persistence schema or Service Bus contract changes are part of this ticket.

## 1. Boundaries and conventions

- HTTP DTOs are projections, independent of EF entities and `EventEnvelope<T>`. Do not serialize entire persistence entities or reuse a broker envelope as an HTTP response.
- JSON property names and enum values use camelCase. IDs are nonempty UUID strings; times are ISO 8601 with an explicit UTC offset (`Z` in examples). Revision is a nonnegative Int64: 0 before any assignment-state change, incremented once per successfully committed state change. Counts are nonnegative integers. Clients must preserve Int64 values without rounding; the PoC fixture uses small revisions.
- All properties listed in response schemas below are mandatory, including nullable properties. `?` means JSON null is permitted, not that the property may be omitted. Arrays are never null. Request properties are mandatory unless explicitly described as optional. No undeclared request members: reject accidental `domainId`, actor or unrecognized fields rather than binding persistence objects.
- HTTP requests/responses use `application/json`. GETs have no body. Valid collection responses use `{ "items": [...], "totalCount": n }`; totalCount is the number of returned matches. This bounded PoC returns all scoped matches, without paging. A production pagination contract is not established.
- `X-Demo-User-Id` supplies the simulated context for every business request. Every POST also requires a UUID `Idempotency-Key`; it is a command identity, not an assignment ID. Responses to accepted POSTs echo it as requestId for assignment commands and as the `Idempotency-Key` response header for transfer retry.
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

`GET /api/users` is the discovery exception: it needs no demo header and exposes only the five fictional users and their domains. It has no password, account-management, SSO or JWT behaviour. All other listed routes require exactly one nonempty `X-Demo-User-Id` UUID. Missing/blank header → HTTP 400 `missingUserContext`; malformed, repeated or unknown value → HTTP 400 `invalidUserContext`, before reading business resources or processing rows.

The backend owns the fixed user-to-domain mapping. The five example domain identifiers match [DomainData](../mocks/SimulationData/DomainData.cs); the proposed fictional user IDs/names in [users-response.json](examples/users-response.json) are stable contract fixtures for the future mapping, not currently implemented users. The supplied DomainId in that discovery response is for display, never authorization. Do not accept a domain selector as authority.

Scope follows Participation → AssessmentSession → Assessment → EducationalDomain. Apply it to list, detail, candidates, history, commands, delivery recovery, counts and dashboard. Scope is established before exposing student/assessor metadata. If scope cannot be established because a source link is missing, do not disclose the resource: use the same not-found policy as an unknown ID. A known in-scope resource with other incomplete data can be shown as unavailable.

Unknown and out-of-scope resource IDs have the same HTTP 404 `resourceNotFound` body and generic message, without names, domain, revision, transfer metadata or an explanation that confirms existence. In a valid row command the equivalent is a failed `resourceNotFound` row, HTTP 200: echo only the submitted row index/ParticipationId; student, currentRevision, assignmentId and transfer are null. Candidate IDs outside the user's visible source relationships must not expose their identity: treat them as unavailable/not found. Do not derive permission from a student alone.

**This is simulated authorization for a local PoC, not production authentication. Anyone who can choose a known demo user can assume its simulated context.** Do not claim a production security boundary.

On domain/user switch the frontend closes dialogs, clears selections/data, and ignores or cancels pending responses from the previous context. It then reloads through the HTTP adapter with the new header; it must not show the previous domain while loading. This contract does not add a server-side user-switch endpoint.

## 3. Route catalogue

Routes use the agreed proposal unchanged. `{id}` is the UUID of the resource in that route, never StudentId where ParticipationId is required. There is no existing business-route convention to replace; existing `/health` is unrelated. All accepted assignment commands, including mixed or entirely failed row results, return HTTP 200. There is no assessment-release operation.

| Method and route | Input | Success body / example |
|---|---|---|
| GET `/api/users` | No context required | UsersResponse / [users](examples/users-response.json) |
| GET `/api/sessions` | Context; optional q, readiness, type, status | SessionsResponse / [baseline sessions](examples/sessions-response.json) |
| GET `/api/sessions/{id}/participations` | Context; optional q, assignmentFilter, assessorId | ParticipationsResponse / [main session](examples/participations-response.json), [independent resit](examples/resit-participations-response.json) |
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
| AssessorRef | assessorId: UUID; employeeNumber: string; displayName: string |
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

The current [AssignmentEligibilityService](../src/AssessorAssignment.Domain/Services/AssignmentEligibilityService.cs) treats HasActiveAssignment as AlreadyAssigned; HTTP replacement candidate integration must distinguish the context. It also trusts supplied eligibility flags; a future adapter must resolve assessor existence/exact qualification from source projections. This document does not modify that service.

Assessor overview is read-only: only certified assessors with at least one currently qualified assessment in the chosen domain appear. qualifiedAssessments contains unique assessment IDs/codes in that domain. activeAssignmentCount counts their active relationships in that domain, including a relationship that has become invalid for another assessment; it does not count ended history or other domains. Assessor eligibility is not exclusive domain ownership. No source-admin edit route is added.

Dashboard: sessionCount counts scoped sessions; activeAssignmentCount counts all active scoped relationships; validAssignmentCount/missingAssignmentCount sum the complete session counts. attentionSessionCount counts each scoped session once if it has missing assignments, unavailable source data, an invalid active relationship, or a latest failed/unconfirmed transfer. Those categories may overlap and are not added as separate counts. noParticipants alone is not an attention condition. With incomplete data, any metric that cannot be computed reliably is null and sourceInformation=incomplete; do not publish a partial sum as a total. upcomingSessions can still include individually complete, scoped sessions. The examples use an explicitly fixed demo clock, not the machine's current date.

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

### OB-05: partial bulk is the agreed PoC decision

Each participation is validated and committed independently. A later failed row does not roll back earlier successes. Exactly one result per input position, in input order; rowIndex is zero-based. First occurrence of a ParticipationId owns its attempt; later occurrences are skipped with duplicateParticipation even when the first row failed or supplied a different candidate. Never apply the second row. Duplicate handling must apply the same scope redaction as other results.

This is the agreed PoC choice under the still-open FO design decision **OB-05**, not stakeholder validation or a production transaction decision. The [mixed request](examples/bulk-request.json)/[result](examples/bulk-result.json) contains two commits and one assessorNotQualified failure after qualification was revoked. Successful rows must not be automatically resubmitted. To recover failed rows, refresh facts/revision/candidates as needed, obtain confirmation, send **only those rows with a new Idempotency-Key**, and revalidate.

### Idempotency and conflicts (technical contract proposed for developer review)

For a valid POST, bind the Idempotency-Key to demo user, method, normalized route and the parsed payload (items order matters). Same key/context/payload returns the original HTTP status/body without reapplying rows, adding relationships/audits/events or incrementing revisions; set `Idempotency-Replayed: true`. It is an original result, not a current-state refresh: GET detail/transfer for the latest facts. Reuse with a different payload/context/route returns request-level HTTP 409 idempotencyKeyReuse before any row. This requires durable coordination with the command commits; an in-memory cache alone does not satisfy restart/retry guarantees. Storage/retention implementation is outside this ticket; do not silently expire a key and reapply a command.

For a different key, ordinary revision/relationship checks apply. Retrying an old expectedRevision after success is a failed revisionConflict, not another mutation. At the current matching revision, a create requesting the already-active **same** assessor can return unchanged if all current eligibility checks pass; it adds nothing and keeps the current revision/transfer. A different assessor fails assignmentAlreadyExists; use replace. Repeated terminate against no active relationship fails noActiveAssignment. Never reactivate an ended ID. Examples include [stale request/result](examples/assignment-stale-request.json), [unchanged request/result](examples/assignment-unchanged-result.json) and [duplicate-row request/result](examples/duplicate-request.json).

An accepted request with an all-failed result is still HTTP 200 with failed counts, not a request-level 409. A lost response after a partially committed batch is retried using the **same key and original payload** to retrieve/finish that same command identity without reapplying committed rows; this differs from deliberately recovering failed rows with a new key. Request-level validation rejects before rows. A technical interruption after processing starts must never pretend no rows committed; any 5xx/recovery must preserve the key and per-row outcomes for a safe same-key retry. Client actions cannot infer success from HTTP 200 alone.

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

Negative feedback sets errorCode=externalProcessingFailed; preserve relevant source reason in errorMessage (the mock uses SIMULATED_FAILURE). Publication errors use publicationFailed; silence uses feedbackTimeout with status unconfirmed. Clear errors on a new retry/confirmation. The timeout duration is an explicit configurable PoC experiment, not a confirmed functional/production SLA; examples show elapsed times without choosing a production threshold. A late matching success may move unconfirmed to confirmed. Duplicate feedback cannot add state/audit; older/unknown correlations cannot overwrite current transfer status.

Existing broker correlation is unchanged:

- One new assignment-state revision has one persisted `EventEnvelope<AssignmentStateChanged>.EventId`. The payload contains ParticipationId and Revision, plus StudentId/SessionId, active IDs and AssignmentRequirementMet. No actor, audit record or business reason is sent.
- `AssignmentProcessingResult.OriginalEventId`, ParticipationId and Revision must all match the current persisted event before it affects current status; Consumer/ProcessedAt and Succeeded/Failed are feedback facts. Feedback envelope.EventId is a separate message identity.
- The current state after termination still has a revision/event and a transfer status; it is **not** notApplicable just because active IDs are null.

RetryTransferRequest has exactly `expectedRevision: Int64` and `originalEventId: UUID`. After scope/header/body checks, reject a stale revision with HTTP 409 revisionConflict; reject a mismatched event, no current event, pending/awaiting/confirmed state or other disallowed attempt with HTTP 409 transferRetryNotAllowed. Only current failed/unconfirmed state with retryAllowed=true can be deliberately retried. Reuse the same persisted envelope/EventId and payload/revision; return HTTP 200 Transfer with pendingPublication, cleared errors/feedbackReceivedAt and retryAllowed=false. No new assignment, revision, original assignment audit or outgoing-state record is created. Transport-attempt tracking, if needed, is separate from assignment history. Same-key HTTP replay returns the prior retry result; a fresh key cannot enqueue another retry while already pending. Recheck all server conditions at execution, not just the displayed button.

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
| invalidRequest | Request 400 | Malformed shape/types/IDs/enums/query/empty items/missing key or required property; no rows processed |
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
| duplicateParticipation | Row skipped | Later occurrence in same request, deterministic first-occurrence rule |
| missingTerminationReason | Row failed, or invalidRequest detail | Blank business reason; missing property is a preflight shape error |
| invalidReplacementCandidate | Row failed | Same assessor selected or invalid replacement context; other eligibility failures retain their specific code |
| transferRetryNotAllowed | Retry request 409 | Not latest event or current state cannot retry |
| idempotencyKeyReuse | Request 409 | Key reused for different command identity/payload |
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

- **baseline:** three scheduled/submission sessions in Technology, three enrolled and one withdrawn participation in the main session, one independent resit of the same student at a later session, an empty submission session, no assignments. User list covers all five domains. Dates use the visible fixture asOf, not DateTime.Now.
- **individual:** reset to baseline, then assign student A at revision 1. Stale/unchanged/duplicate and delivery-state examples branch from here as indicated. confirmed, failed and unconfirmed are alternative observations, not simultaneous states. Same-key replay returns the original body, not a new processed write.
- **bulk:** independently reset to baseline, revoke the third assessor's exact qualification between selection and confirmation, then submit A/B/C. A and B commit; C fails at revision 0. Post-bulk sessions, assessor counts and dashboard share that snapshot. Do not apply the individual create and bulk create as sequential new commands.
- **lifecycle:** start from individual, replace A at revision 2, terminate the new relationship at revision 3. Correction is an alternative replacement request, not another operation after termination. History and details match the terminated snapshot; resit state does not change.
- **source-incomplete:** an alternative read snapshot of the same scoped session with unknown source facts, null counts and readiness=unavailable; not a fourth hidden session in dashboard totals.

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
| Inaccessible or unknown resource (any) | GET, response 404 | No body | [resource-not-found-response.json](examples/resource-not-found-response.json) |
| Redacted row failure (any) | POST, response 200 | [redacted-request.json](examples/redacted-request.json) | [redacted-result.json](examples/redacted-result.json) |
| Retry not allowed (delivery-confirmed) | POST, response 409 | [transfer-retry-not-allowed-request.json](examples/transfer-retry-not-allowed-request.json) | [transfer-retry-not-allowed-response.json](examples/transfer-retry-not-allowed-response.json) |

## 10. Traceability, assumptions and review decisions

The supplied request states that the functional choices were reviewed against Functional Design v1.3. The full FO text is not copied into this repository; the mapping below links contract surfaces to FO identifiers without inventing their original wording. It is implementation traceability, not completed acceptance evidence.

| FO reference | Contract surfaces / linked implementation work |
|---|---|
| FO-AC01 | Participation identity, exact eligibility, single active relationship, atomic create/result; #17/#18/#19/#24/#26/#28 |
| FO-AC02 | Sessions, participants, candidates, detail/history, dashboard/assessor reads and offline JSON; #21/#23/#24/#31/#42/#43/#44 |
| FO-AC03 | Immutable correction/replacement/termination, participation-specific resits and reasons; #29/#30/#41 |
| FO-AC04 | One-row/multi-row commands, even-distribution preview boundary, partial results/recovery (OB-05); #33/#34/#35 |
| FO-AC05 | Separate saved state/delivery and existing event correlation, source-derived data; #18/#20/#36/#38/#45 |
| FO-AC06 | Revalidation, revision/idempotency, per-row atomicity, protected successful rows; #19/#26/#29/#33/#38 |
| FO-AC07 | Trusted demo-user mapping, scoped reads/writes/history/retry, identical not-found/redacted rows; #22/#24/#31/#42 |
| FO-AC08 | Immutable ended relationships and separate actor/reason audit; #17/#29/#31/#32 |
| FO-AC09 | Example/HTTP adapter, confirmation/conflicts, domain-switch isolation, result/delivery/UI states; #15/#21/#25/#27/#39/#43 |
| FO-AC10 | Scoped progress/counts, explicit selection and per-row processing, read-only assessor totals; #23/#24/#33/#34/#42/#46 |

FO-AC11 is outside this PoC contract. No production integration, release workflow or account system is introduced.

Technical choices proposed for review by both developers: required Idempotency-Key and durable replay semantics; first-occurrence duplicate policy; JSON schemas/codes, action/validity/readiness enums and null rules; one-response unpaged lists/filter/order definitions; dashboard attention counting; fixture user IDs and source-compatible subset. They make parallel implementation concrete without claiming prior stakeholder approval.

Agreed PoC choices still unvalidated for production: simulated authorization; partial per-row processing under open OB-05; configurable Completed experiment under open OB-04; configurable feedback observation window; no minimum assessor/four-eyes constraint pending stakeholder confirmation. Production OOAPI compatibility, source ordering/version policy, hosting and durable idempotency storage/retention design remain outside this documentation ticket. These open implementation/production questions do not prevent reviewing the HTTP shape; they must not be silently treated as resolved by examples.

## 11. Validation and handoff

Parse every `docs/examples/*.json`, deserialize request/response shapes with the .NET conventions above, and check IDs, enum membership, timestamps, revision transitions, summary counts, redaction and snapshot boundaries against scenarios.json. The latter is metadata and must not be deserialized as a business DTO. For each exchange, the manifest identifies the root body type. A simple syntax check is:

```powershell
Get-ChildItem docs/examples/*.json | ForEach-Object {
    Get-Content -LiteralPath $_.FullName -Raw -Encoding UTF8 | ConvertFrom-Json | Out-Null
}
dotnet build AssessorAssignment.sln --configuration Release
dotnet test AssessorAssignment.sln --configuration Release --no-build
```

The ticket's validation covers documentation, example consistency, typed .NET deserialization and the existing solution regression checks. **It does not test the proposed endpoint behaviour.** Bas can use the typed shapes to implement server projections/commands; Jarno can render success, stale conflict, partial failure and delivery states from the files. Both review the PR before adoption; do not merge on the basis of example parsing alone.

### Validation record — 18 December 2026

Validated against main base `55969df31314bee4257d5128a8d83719b1c6992d`, using .NET SDK 10.0.405:

| Check | Result |
|---|---|
| JSON syntax / duplicate keys | All 48 JSON files parsed; no duplicate keys |
| Typed HTTP deserialization/serialization | All 47 HTTP body files through temporary DTO records matching the tables, with the strict options above; fixture metadata excluded |
| Existing source contracts | 26 fixture source records and the revocation deserialized through the seven existing Upserted record types; five domain records equal SimulationData.DomainData |
| Negative serializer checks | Missing required member, unknown member, numeric enum and unknown enum rejected |
| Cross-file checks | UUID/time/reference integrity, resit independence, source mutation, row counts/revisions, redaction, candidate exclusion, history, dashboard/readiness totals, transfer correlation/retry and local Markdown links passed |
| Existing solution | Release build passed; 53 tests passed, 0 failed, 0 skipped |

The build reports the existing xUnit2031 warning in DatasetIntegrityTests.cs:129. Validation helpers/temporary DTOs stayed outside the repository; only the document and JSON fixtures belong to this change. No proposed HTTP endpoint, broker exchange, frontend workflow or stakeholder acceptance was executed or certified.
