# External HTTP source APIs

StudentPublisher owns the fictional domains, assessments, assessment sessions,
student profiles and participation facts. AssessorPublisher owns assessor
profiles, certification and assessment-specific qualifications. The central
application combines current source facts with assignment state from MariaDB.
See [architecture and ownership](../architecture.md).

## Routes

The base for all data routes is `/api/domains/{domainId}`. Use UUIDs for the
domain and path IDs. Successful reads return HTTP 200 with a JSON record or
array. Empty scoped collections return `[]`. Read-only lookup requests are
POST with a JSON body. These private simulations rely on the internal caller's
domain path and require no demo identity or idempotency header. The central
API derives the domain from its own [demo context](http-api.md#context-and-encoding).

| Host | Method and suffix | Response |
| --- | --- | --- |
| StudentPublisher | GET with no suffix | Domain ID and name. |
| StudentPublisher | GET `/assessments` | Scoped assessments, including those without sessions. |
| StudentPublisher | GET `/sessions` | All scoped assessment sessions. |
| StudentPublisher | GET `/sessions/{sessionId}` | One session including domain, assessment, type, status, times and enrolled participation IDs. |
| StudentPublisher | GET `/sessions/{sessionId}/participations` | Enrolled and withdrawn attempts, including resits and student profile facts. |
| StudentPublisher | GET `/participations/{participationId}` | One participation with student, assessment, session and enrolment facts. |
| StudentPublisher | POST `/participations/lookup` | Participation facts for distinct IDs across sessions. |
| StudentPublisher | POST `/enrollments/lookup` | Enrolment state, domain and participation ID for each matched key. |
| StudentPublisher | POST `/session-links/lookup` | Sessions per student, participation, assessment or session key, with status and whether each session has any enrolments. |
| AssessorPublisher | GET `/assessors` | Scoped assessor profiles with certification flags. |
| AssessorPublisher | GET `/assessors/{assessorId}` | One visible assessor profile. |
| AssessorPublisher | POST `/assessors/lookup` | Profiles per visible assessor ID. |
| AssessorPublisher | POST `/assessment-links/lookup` | Assessment IDs per assessor with at least one positive qualification in the domain, including uncertified assessors. |
| AssessorPublisher | GET `/assessments/{assessmentId}/candidates` | Each visible profile with its qualification for this assessment. |
| AssessorPublisher | POST `/qualifications/lookup` | Certification and qualification per scoped assessor/assessment pair. |

Both hosts expose `/health` and `/openapi/v1.json`. The [local setup](../setup.md)
gives host startup and ports. The source contracts are in
[Contracts/Sources](../../src/AssessorAssignment.Contracts/Sources).

## Scope and JSON

Objects have camelCase names, string enums and ISO 8601 timestamps with an
offset. Fields remain required where values may be null. The shared source
serializer rejects unknown and duplicate members. A session carries
`sessionId`, `domain`, `assessment`, `type`, `status`, nullable
`startsAt` and `deadline`, and `enrolledParticipationIds`.
`scheduled` assessments use `startsAt` and `submission` assessments use
`deadline`. These nullable fields let the API detect incomplete time facts.

A participation carries `domainId`, `participationId`, `studentId`,
`sessionId`, `assessmentId`, `sessionStatus`, `enrollmentStatus`,
`isResit` and `student`. A resolved student profile contains `studentNumber`,
`firstName` and `lastName`. A missing profile leaves `student: null` and
preserves its source ID. The participation's scope follows its session's
assessment. Student identities can occur in scoped attempts across domains.

An assessor profile includes ID, domain, name, employee number and
certification. An assessor is visible through any qualification
relationship in that domain, including negative relationships. Candidate
items contain `assessor`, `assessmentId` and `isQualified`, including
`null` for no relationship and `false` for explicit rejection. The central
application checks certification and the specific qualification separately.

### Lookup requests

Send a nonempty `keys` array. Use UUID keys for participation, enrolment,
assessor and assessment-link lookups. Session links accept objects with
`kind` (`student`, `participation`, `assessment`, or `session`) and `id`.
Qualification lookups accept assessor/assessment pairs, for example:

```json
{
  "keys": [{
    "assessorId": "72b0aaa0-c725-e98e-7994-baa900ff8162",
    "assessmentId": "da57e677-3f09-6d36-1a16-a025c1a3eb45"
  }]
}
```

The matching entry in `items` contains `domainId`, the original pair in
`key`, `isCertified` and nullable `isQualified`. Every distinct requested
key appears exactly once in `items` or `notFound`. Compare by key regardless
of order. An unknown or invisible key appears only in `notFound`. A valid
request with zero matches succeeds with an empty `items` array.

Session-link lookups include withdrawn attempts where applicable. A returned
item contains `domainId`, `key` and a nonempty `sessions` array with
`sessionId`, `status` and `hasEnrollments`. The latter refers to the whole
session. Assessment-link lookups return `domainId`, `assessorId` and
distinct positive `assessmentIds` without testing current certification.
These routes help the dispatcher resolve affected sessions and assessor views
after a source event. See [SignalR and recovery](messaging.md#signalr).

## Source mutations

Use the source host's loopback interface and an isolated broker. POSTs
update existing in-memory fixture rows and publish the indicated event.

| Host | POST path | JSON body | Event |
| --- | --- | --- | --- |
| StudentPublisher | `/simulation/students/{id}/name` | `{"firstName":"Updated"}` | `StudentUpserted` |
| StudentPublisher | `/simulation/participations/{id}/enrollment` | `{"enabled":false}` | `ParticipationUpserted` |
| AssessorPublisher | `/simulation/assessors/{id}/name` | `{"firstName":"Updated"}` | `AssessorUpserted` |
| AssessorPublisher | `/simulation/assessors/{id}/certification` | `{"enabled":false}` | `AssessorUpserted` |
| AssessorPublisher | `/simulation/assessors/{id}/qualifications/{assessment}` | `{"enabled":false}` | `AssessorQualificationUpserted` |

A successful mutation returns HTTP 200 with `eventId` and `eventType`.
Unknown IDs return 404. Remote mutation calls return 403. Without broker
configuration the handler returns 503 before writing. If broker acceptance
cannot be confirmed after the snapshot changed, the reply is HTTP 503 with
`eventId` and `error: "publicationUnconfirmed"`. Read the current source
state before reissuing. A source restart restores its original fixture state.
See the [integration walkthrough](../demo/README.md) for controlled changes.

## Client integration and errors

The central [typed clients](../../src/AssessorAssignment.Infrastructure/Sources)
use source base addresses and timeouts from [local setup](../setup.md) and
[hosting configuration](../hosting.md). They disable redirects and cookies
and validate reply type, requested IDs, domain, key coverage and consistency.
Business reads and writes have no fallback source projection in MariaDB.

Source errors carry a small code envelope such as `{"code":"resourceNotFound"}`.
The central API maps typed failures to its own safe status and code:

| Source or transport result | Typed client failure | Central HTTP status and code |
| --- | --- | --- |
| 400, 415 | `InvalidRequest` | 502 `invalidSourceResponse` |
| 403, 404 | `Forbidden` or `NotFound` | 404 `resourceNotFound` |
| 422 or contradictory returned facts | `InconsistentData` | 502 `inconsistentSourceData` |
| 429, server error other than 504, connection failure | `Unavailable` | 503 `sourceUnavailable` |
| Client timeout, 408 or 504 | `Timeout` | 504 `sourceTimeout` |
| Malformed JSON, wrong media type, unexpected status | `InvalidResponse` | 502 `invalidSourceResponse` |

Caller cancellation propagates. The central application preserves authorized
rows when explicit missing facts can be represented. Network or protocol
failures stay visible as failures. Source lookups and MariaDB writes are
separate operations, so later revalidation evaluates current source facts
again. See [data model](../data-model.md) for the transaction boundary.
The [historical Phase 2 coverage analysis](https://github.com/JarnoGerrets/assessor-assignment-poc/blob/20fb6d2369aa18de3f083f29d12e77a2ec39fac5/docs/source-apis.md#phase-1-coverage-analysis-for-phase-2)
records how the original local source queries mapped to these HTTP surfaces.
