# Domain-scoped source APIs and typed clients

## Source ownership

StudentPublisher owns education, enrolment and student facts. AssessorPublisher owns staff, certification and assessment relationships. Each program serves HTTP with optional [live mutation and publication](demo/mutations.md), or publishes the initial fixture and exits. Both modes use the same immutable [SimulationData](../mocks/SimulationData) identifiers and records. Publishing or replaying an event does not mutate the fixture.

[Phase 2](phase-2.md) uses these typed clients throughout central reads, validation and assignment writes. Assignment decisions, progress, history, revisions, audit and outbox remain central. There is no source database, response cache, background refresh or local fallback. Optional [event listeners](phase-3.md) recheck active assignments.

## Run locally

From the repository root with .NET 10, run each command in its own PowerShell window. Each server can run alone. No connection string, Docker or setup script is required.

```powershell
dotnet run --project .\mocks\StudentPublisher --no-launch-profile -- serve --urls=http://127.0.0.1:5181
```

```powershell
dotnet run --project .\mocks\AssessorPublisher --no-launch-profile -- serve --urls=http://127.0.0.1:5182
```

In a third window, check the services and read the first session.

```powershell
$student = 'http://127.0.0.1:5181'
$assessor = 'http://127.0.0.1:5182'
$domain = '448cea16-2697-7880-da31-9b05a4d8cd78'
foreach ($hostUrl in @($student, $assessor)) {
    Invoke-RestMethod "$hostUrl/health"
    (Invoke-RestMethod "$hostUrl/openapi/v1.json").paths.PSObject.Properties.Name
}
$sessions = Invoke-RestMethod "$student/api/domains/$domain/sessions"
$session = $sessions[0]
Invoke-RestMethod "$student/api/domains/$domain/sessions/$($session.sessionId)/participations"
Invoke-RestMethod "$assessor/api/domains/$domain/assessments/$($session.assessment.assessmentId)/candidates"
```

Stop a server with Ctrl+C. To use different ports, pass `--urls` after `serve` or set `ASPNETCORE_URLS` separately for each process. For example, start the student source with `dotnet run --project .\mocks\StudentPublisher --no-launch-profile -- serve --urls http://127.0.0.1:5281`. Start the [development database](../README.md#start-from-powershell) first. Set the corresponding client address in the **central** PowerShell window before launch.

```powershell
$env:Sources__Student__BaseAddress = 'http://127.0.0.1:5281/'
$env:Sources__Student__TimeoutSeconds = '10'
$env:Sources__Assessor__BaseAddress = 'http://127.0.0.1:5182/'
$env:Sources__Assessor__TimeoutSeconds = '10'
. .\infrastructure\database.ps1
dotnet run --project .\src\AssessorAssignment.Api --launch-profile http
```

[appsettings.json](../src/AssessorAssignment.Api/appsettings.json) defaults to 5181 and 5182, with a 10-second timeout per request. Addresses must be absolute HTTP(S) URLs without credentials, query or fragment. Timeouts accept 1 to 300 seconds. The central HTTP profile listens on 5140. No source tables or broker are required.

To publish with the existing broker configuration, use the commands without `serve`. These send 900 and 100 events respectively and exit.

```powershell
dotnet run --project .\mocks\StudentPublisher
dotnet run --project .\mocks\AssessorPublisher
```

## Routes

Both hosts serve `GET /health` and `GET /openapi/v1.json`. All business paths below are relative to **`/api/domains/{domainId}`**. Use nonempty UUIDs in hyphenated form. POSTs under this domain prefix are read-only lookups. JSON bodies keep sets of keys out of URL length limits and access logs.

| Source | Method | Suffix | Typed client method | Returned facts |
| --- | --- | --- | --- | --- |
| Student | GET | (none) | GetDomainAsync | Domain ID and name |
| Student | GET | `/assessments` | GetAssessmentsAsync | All scoped assessment IDs, codes and names, including assessments without sessions |
| Student | GET | `/sessions` | GetSessionsAsync | Sessions with domain, assessment ID/code/name, type, status, times and enrolled participation IDs |
| Student | GET | `/sessions/{sessionId}` | GetSessionAsync | One such session |
| Student | GET | `/sessions/{sessionId}/participations` | GetParticipantsAsync | Enrolled and withdrawn participants, profiles and resits |
| Student | GET | `/participations/{participationId}` | GetParticipationAsync | One participation, including assessment ID and session status |
| Student | POST | `/participations/lookup` | LookupParticipationsAsync | Participation facts for selected IDs across sessions |
| Student | POST | `/enrollments/lookup` | LookupEnrollmentsAsync | Only domain, participation ID and current enrolment state |
| Student | POST | `/session-links/lookup` | LookupSessionLinksAsync | Sessions per student, participation, assessment or session key, with status and enrolment presence |
| Assessor | POST | `/assessment-links/lookup` | LookupAssessmentLinksAsync | Assessment IDs per assessor with a positive qualification, including uncertified assessors |
| Assessor | GET | `/assessors` | GetAssessorsAsync | Visible staff, employee numbers, names and certification |
| Assessor | GET | `/assessors/{assessorId}` | GetAssessorAsync | One visible profile |
| Assessor | POST | `/assessors/lookup` | LookupAssessorsAsync | Selected visible profiles |
| Assessor | GET | `/assessments/{assessmentId}/candidates` | GetCandidatesAsync | Each visible profile with its qualification for this assessment |
| Assessor | POST | `/qualifications/lookup` | LookupQualificationsAsync | Certification and qualification per requested assessor/assessment pair, without names |

The source candidate list includes negative and missing relationships. The central caller must check certification and qualification and exclude the current assessor where required. No assignment state goes to either source.

## Scope and JSON

These loopback mocks trust the internal caller's domain parameter. They do not authenticate end users. Keep them private. The central API takes the domain from the server-resolved demo user, never from a browser-supplied domain. A participation belongs to the domain of its session's assessment. A student's other participations confer no access. An assessor is visible through **any** qualification relationship in this domain, including an explicit negative. Both sides of a requested pair must be visible.

JSON uses camelCase names and string enums. Times are ISO 8601 with offset. All fields are required even when nullable. A scheduled type uses `startsAt`, a submission uses `deadline`. The two timestamps are nullable so the central readiness check can detect incomplete dates. A missing student profile is `student: null` with the original student ID retained. A visible assessor without a relationship to the target assessment has `isQualified: null`. A negative relationship has `false`. A known positive relationship has `true`, independently of `isCertified`.

For example, GET `/api/domains/448cea16-2697-7880-da31-9b05a4d8cd78/participations/f5a54de2-77d7-73c5-331c-12cbef480f34` returns the following record.

```json
{
  "domainId": "448cea16-2697-7880-da31-9b05a4d8cd78",
  "participationId": "f5a54de2-77d7-73c5-331c-12cbef480f34",
  "studentId": "d901c834-4461-3134-d233-1dbfd952f6af",
  "student": { "studentNumber": "STU-0001", "firstName": "Student", "lastName": "001" },
  "sessionId": "dd04b0a2-39bb-78d8-cfac-672ad5c22c47",
  "assessmentId": "da57e677-3f09-6d36-1a16-a025c1a3eb45",
  "sessionStatus": "completed",
  "enrollmentStatus": "withdrawn",
  "isResit": false
}
```

### Bulk examples

Supply one or more keys. Duplicate requests collapse to one answer per distinct key. Match by ID or pair, independent of order. An unknown or invisible key is echoed only in `notFound`. A valid request with no matches succeeds with an empty `items` array. The clients reject gaps, overlaps, duplicates or unrequested results.

```powershell
$body = @{ keys = @('f5a54de2-77d7-73c5-331c-12cbef480f34', '099c4de2-29fd-893e-e280-b03fbc62f41e') } | ConvertTo-Json
Invoke-RestMethod "$student/api/domains/$domain/enrollments/lookup" -Method Post -ContentType application/json -Body $body
```

```json
{
  "items": [
    { "domainId": "448cea16-2697-7880-da31-9b05a4d8cd78", "participationId": "f5a54de2-77d7-73c5-331c-12cbef480f34", "enrollmentStatus": "withdrawn" },
    { "domainId": "448cea16-2697-7880-da31-9b05a4d8cd78", "participationId": "099c4de2-29fd-893e-e280-b03fbc62f41e", "enrollmentStatus": "enrolled" }
  ],
  "notFound": []
}
```

For POST `/qualifications/lookup`, supply specific pairs to avoid a cross product. A single pair uses the same contract.

```json
{
  "keys": [{
    "assessorId": "72b0aaa0-c725-e98e-7994-baa900ff8162",
    "assessmentId": "da57e677-3f09-6d36-1a16-a025c1a3eb45"
  }]
}
```

The example response carries the two independent facts.

```json
{
  "items": [{
    "domainId": "448cea16-2697-7880-da31-9b05a4d8cd78",
    "key": {
      "assessorId": "72b0aaa0-c725-e98e-7994-baa900ff8162",
      "assessmentId": "da57e677-3f09-6d36-1a16-a025c1a3eb45"
    },
    "isCertified": true,
    "isQualified": true
  }],
  "notFound": []
}
```

### Reverse lookups for [live updates](phase-4.md#external-changes)

The dispatcher combines all key kinds for a domain into one student request. An assessor profile batch can first supply assessment IDs through one staff request. Both operations use the existing read-only lookup envelope. Try these after the local setup above.

```powershell
$person = (Invoke-RestMethod "$student/api/domains/$domain/sessions/$($session.sessionId)/participations")[0]
$keys = @(
    @{ kind = 'student'; id = $person.studentId }
    @{ kind = 'participation'; id = $person.participationId }
    @{ kind = 'assessment'; id = $session.assessment.assessmentId }
    @{ kind = 'session'; id = $session.sessionId }
)
$body = @{ keys = $keys } | ConvertTo-Json -Depth 4
Invoke-RestMethod "$student/api/domains/$domain/session-links/lookup" -Method Post -ContentType application/json -Body $body
$staff = Invoke-RestMethod "$assessor/api/domains/$domain/assessors"
$body = @{ keys = @($staff[0].assessorId) } | ConvertTo-Json
Invoke-RestMethod "$assessor/api/domains/$domain/assessment-links/lookup" -Method Post -ContentType application/json -Body $body
```

- Student items have `domainId`, the original `key` with `kind` and `id`, and a nonempty `sessions` array. Each entry contains `sessionId`, `status` and boolean `hasEnrollments` for the whole session. Student and participation keys include withdrawn attempts. The same session can match several keys.
- Staff items have `domainId`, `assessorId` and a nonempty, distinct `assessmentIds` array. Certification is deliberately independent of the relationship so that certification loss remains discoverable. Qualification events already carry the assessment ID even on revocation.
- Every distinct key must appear exactly once in `items` or `notFound`. A key with no scoped link goes in `notFound`, including an assessor with only negative qualifications. An empty successful result suppresses this signal. The client rejects incomplete coverage, duplicate links, wrong domains and malformed responses. Those failures trigger the same bounded recovery as transport errors.

## Client integration and failures

[Contracts/Sources](../src/AssessorAssignment.Contracts/Sources) defines dedicated HTTP records, enums and JSON configuration. The publishers map fixture records into these types. They share linked hosting code in [SourceApi.cs](../mocks/SourceApi.cs). Only the tests reference both publishers and central code. [Infrastructure/Sources](../src/AssessorAssignment.Infrastructure/Sources) depends on Contracts and the HTTP stack. The [API composition root](../src/AssessorAssignment.Api/Sources/SourceClients.cs) registers the typed clients via `IHttpClientFactory`. It disables redirects, cookies and client request logging. No startup call is made.

Example for a request-scoped caller after validating the user's domain. Keep the results within this request.

```csharp
static async Task ReadAsync(IStudentSource students, IAssessorSource assessors,
    Guid domainId, Guid sessionId, CancellationToken cancellationToken)
{
    var session = await students.GetSessionAsync(domainId, sessionId, cancellationToken);
    var rows = await students.GetParticipantsAsync(domainId, sessionId, cancellationToken);
    var facts = await assessors.GetCandidatesAsync(domainId, session.Assessment.AssessmentId, cancellationToken);
    // Join with central assignment data by ID and apply central rules.
}
```

Successful GETs return a record or an array, including `[]` for an empty collection. Sources return small error objects such as `{"code":"resourceNotFound"}`. The client raises `SourceException` with a failure category and HTTP status where available. No error payload is forwarded.

| Situation | Client outcome |
| --- | --- |
| 400 invalid UUID or body, 415 unsupported content | InvalidRequest |
| 404 unknown or outside scope | NotFound for both, preventing existence checks |
| Explicit 403 from a service | Forbidden, keep the same external redaction |
| 422 inconsistent source, wrong IDs or incomplete key coverage | InconsistentData |
| Network failure, 429 or server error | Unavailable |
| Client timeout, 408 or 504 | Timeout |
| Malformed JSON, missing required fields, wrong media type or unexpected status | InvalidResponse |
| Caller cancellation | OperationCanceledException |

Do not treat failures as empty results or approval. A visible row with a missing profile or relation remains a row. The central rule must handle its explicit nulls. No request observes a guaranteed atomic snapshot across two services and MariaDB.

## Phase 1 coverage analysis for phase 2

| Existing operation | Source inputs available | Work that stays central |
| --- | --- | --- |
| DomainScope.Sessions and Participations | Scoped session, roster, single and bulk participation routes | Resolve user domain before the call and redact invisible rows |
| SessionQueries.GetSessionsAsync and SessionResponse | Sessions include enrolled IDs only. Bulk-read qualifications for the active pairs | Join active assignments, count enrolled/valid rows, detect absent relationships, calculate readiness, filter and sort |
| ParticipationQueries.GetParticipationsAsync | Session roster plus one assessment candidate list with both flags and names | Join active assignments and revisions, exclude incumbent, derive actions, validity and filters |
| GetTransfersAsync and GetStudentsAsync | Roster or bulk participation IDs and student profiles | Limit outbox/revision reads to scoped IDs, preserve redaction and duplicate handling |
| CandidateQueries.GetContextAsync | Participation contains student, session and assessment IDs, both statuses and profile presence | Read current assignment and revision |
| GetCandidatesAsync and GetEligibilityAsync | Assessment candidate list or exact pairs. Missing key means unavailable assessor for a known assessment | Filter and order, require both flags, exclude incumbent. Absence of the specific relation fails qualification and is incomplete for progress |
| AssignmentValidator and AssignmentEligibilityService | Participation and qualification bulk responses | Apply existing rule order, including missing data, enrolment, session, certification and qualification checks |
| AssignmentWriter create and unchanged | Same facts for each distinct participation and proposed assessor | Check revision, active assignment and idempotent result |
| Replace and correct | Participation and proposed assessor facts | Check active ID, reason and different candidate, close and create atomically |
| Terminate | Scoped participation, student presence and statuses | Check revision, reason and active ID. No candidate eligibility required |
| Conflict reread and AssignmentEventFactory | Scoped participation gives participation, student and session IDs | Recheck local revision, determine final assignment state, audit and enqueue |
| PRs #65, #67 and #68 as inspected | Bulk roster and pairs support distribution and batch handling. Single participation and assessor lookup support details/history | Preserve per-row results, history, audit and transfer state. Recheck these branches at integration time |

Fetch distinct source keys before the row loop. A session overview needs one student request and at most one qualification bulk request. A roster needs session metadata, participants and candidate facts, independent of student count. A mixed write batch can fetch participations and then the distinct target pairs. Do not retain source responses between requests. Keep network waits outside MariaDB write transactions and handle source changes between reads and commit explicitly.

**Phase 2 outcome.** The [new migration](phase-2.md#database-migration) removes the four external foreign keys. Writes accept IDs with no local source rows. An unresolved incumbent is displayed with a neutral name and no public profile identifiers. Scoped HTTP reads replace the old DomainScope queries. The central session candidate route shares facts for group changes. No changes were required to either source contract.
