# Data model

The central API stores assignment relationships and their history in MariaDB. It combines those records with current HTTP source facts when it renders a session, evaluates a command or displays history. [Architecture](architecture.md) describes the ownership boundaries. [Business rules](business-rules.md) explains how the application interprets current state.

## Persisted schema

The two views of the ERD show the five application tables. The single relationship line represents the database foreign key. The table below describes the logical references and correlations. EF Core also maintains `__EFMigrationsHistory` for the applied migration IDs and EF versions.

### Assignment lifecycle and audit

```mermaid
erDiagram
    Assignments ||..o{ AssignmentAuditLogs : records
    Assignments {
        char36 Id PK
        char36 ParticipationId
        char36 AssessorId
        bigint StartedAt
        bigint EndedAt "nullable"
        longtext AssignedBy
        longtext EndedBy "nullable"
        longtext EndReason "nullable"
        int ActiveMarker "stored generated column"
    }
    AssignmentAuditLogs {
        char36 Id PK
        char36 AssignmentId FK
        longtext Action
        longtext PerformedBy
        bigint PerformedAt
        longtext Reason "nullable"
        char36 SourceEventId "nullable"
    }
    AssignmentRevisions {
        char36 ParticipationId PK
        bigint Revision "EF concurrency token"
    }
```

### Publication and feedback

```mermaid
erDiagram
    OutboxMessages {
        char36 EventId PK
        char36 ParticipationId
        bigint Revision
        longtext EventType
        longtext Payload
        bigint CreatedAt
        bigint PublishedAt "nullable"
        int RetryCount
        longtext LastError "nullable"
        bigint NextAttemptAt "nullable"
        bigint PublicationFailedAt "nullable"
        bigint RetriedAt "nullable"
        bigint FeedbackReceivedAt "nullable"
        longtext FeedbackError "nullable"
    }
    FeedbackReceipts {
        char36 EventId PK
        char36 OriginalEventId
        char36 ParticipationId
        bigint Revision
        tinyint Succeeded
        bigint ProcessedAt
        bigint ReceivedAt
    }
```

GUIDs use ASCII `char(36)` with `ascii_general_ci` and MySqlConnector's `Char36` format. Timestamp columns use signed `bigint` UTC ticks since 0001-01-01. The converter preserves 100 ns precision, including values carried over from SQLite. The table definitions and column mappings are in the [EF Core migrations and model snapshot](../src/AssessorAssignment.Infrastructure/Persistence/Migrations).

| Table | Keys, indexes and invariants |
| --- | --- |
| `Assignments` | `Id` identifies one relationship. `ParticipationId` and `AssessorId` are external identifiers. A nonunique index supports assessor lookups. A unique index on `(ParticipationId, ActiveMarker)` enforces at most one active row per participation. |
| `AssignmentAuditLogs` | `Id` identifies the entry. `AssignmentId` is indexed and references `Assignments.Id` with restricted deletion. The application stores the action as an enum name and records the actor, time, optional reason and optional triggering source event ID. |
| `AssignmentRevisions` | `ParticipationId` is both the primary key and the per-participation serialization key. `Revision` is an EF Core concurrency token. The application interprets a missing row as revision zero. |
| `OutboxMessages` | `EventId` identifies an outgoing event. Nonunique indexes on `(ParticipationId, Revision)` and `(PublishedAt, NextAttemptAt)` support transfer lookup and publication. The writer emits one final-state event per committed revision. The composite lookup index allows duplicates at the database level. |
| `FeedbackReceipts` | `EventId` is the incoming feedback envelope ID and prevents duplicate receipt inserts. `OriginalEventId` correlates with the outgoing event. Participation and revision must also match before feedback affects the current transfer. Receipt storage allows feedback with no matching outbox row. |

`ActiveMarker` is the stored expression `IF(EndedAt IS NULL, 1, NULL)`. MariaDB permits multiple `NULL` entries in the unique index, so a participation can have many ended relationships. The domain model also requires an end time at or after the start time, a nonblank reason and an actor. It prevents ending the same relationship twice. These are application-level checks.

The student source owns domains, assessments, assessment sessions, participations, enrollments and student profiles. The assessor source owns profiles, certification and assessment qualifications. These facts are read via HTTP. The application stores external identifiers without local foreign keys, and the outbox payload captures the identifiers and assignment state needed for delivery. Browser selection, SignalR connections and session presence are runtime state. The simulated AssessmentConsumer holds its last processed assignment state in memory.

## Lifecycle and history

| Change | Assignment rows | Audit entry |
| --- | --- | --- |
| Create | Insert a new active relationship. | `Created` references the new assignment. |
| Replace or correct | End the incumbent and insert a new active relationship at the same recorded time. The ended row retains its assessor, dates and end metadata. | `Replaced` or `Corrected` references the new assignment and records the reason. |
| Terminate | End the active relationship. A later assignment creates a distinct new row. | `Terminated` references the ended assignment. Source-driven termination records the actor `system:source-revalidation` and the triggering `SourceEventId`. |

Each committed change increments the participation revision once and creates one `AssignmentStateChanged` outbox row. Termination publishes the resulting state with no active assignment. The participation revision survives termination and detects stale commands when a new relationship is created. A failed, skipped or unchanged command does not increment a revision or add an audit entry or event.

History reads the revision, relationships and audit entries in one MariaDB transaction. It orders relationships by start time and audit entries by recorded time, then by ID. It resolves current student and assessor information through the sources. A missing assessor profile is displayed as `Beoordelaar niet meer beschikbaar`. The stored IDs and actions preserve the assignment trail, while displayed profiles reflect the source at read time.

## Transactions and concurrent writes

1. The writer loads scoped participation and eligibility facts for the request before opening write transactions. Each distinct reachable participation is processed in its own transaction. The batch advances in request order.
2. The transaction inserts revision zero or performs a no-op update on the existing revision primary key. This acquires the InnoDB lock before the first consistent local read. Competing writes for the same participation wait on that key, including competing first assignments. Independent participations can commit concurrently.
3. After comparing the current revision and, where required, the active assignment ID, the writer stages the relationship change. Replacement saves the incumbent's end first so the unique index can accept the new active row. Both saves are in the same transaction.
4. The record changes, revision increment, audit entry and outbox insert commit together. Rejected and unchanged transactions release the lock without retaining a provisional revision row. Notification follows commit.

EF concurrency failures during a manual write return `revisionConflict`. For MariaDB lock timeout 1205 or deadlock 1213 while staging a row, the writer requires a confirmed rollback, clears tracked entities and makes at most two further attempts with jittered delays. Each attempt rechecks local state using the prepared source facts. On exhaustion, a manual row returns `temporaryWriteConflict` with refreshed local state and the batch continues. A source-triggered write leaves the delivery unsettled for redelivery. Cancellation, connection errors and uncertain commit or rollback outcomes interrupt the request. Previously committed rows remain recorded.

Source facts and local data are read at separate times. A source mutation can arrive after command preparation but before commit. If the event finds no relevant active relationship, that write can still commit. Roster reads can show the invalid state, and a subsequent applicable source event can revalidate it. Reads do not repair assignments.

[AssignmentPreparation](../src/AssessorAssignment.Infrastructure/Assignments/AssignmentPreparation.cs) checks the source snapshot and prepares the first command for each visible participation. [AssignmentWriter](../src/AssessorAssignment.Infrastructure/Assignments/AssignmentWriter.cs) preserves request order, duplicate outcomes and notifications. [AssignmentRowTransaction](../src/AssessorAssignment.Infrastructure/Assignments/AssignmentRowTransaction.cs) owns the lock, local validation, mutation, retry and commit. The [persistence tests](../tests/AssessorAssignment.Tests/Infrastructure/AssignmentPersistenceTests.cs), [concurrency tests](../tests/AssessorAssignment.Tests/Api/AssignmentTests.Concurrency.cs) and [write conflict tests](../tests/AssessorAssignment.Tests/Api/AssignmentTests.WriteConflicts.cs) cover the constraints and races.

The API and writer use the injected `TimeProvider` for technical time. Each mutation takes one timestamp for the relationship, audit and outbox record. The demo calendar affects the selection of upcoming sessions. [Clock tests](../tests/AssessorAssignment.Tests/Api/AssignmentTests.Clock.cs) compare the dashboard, roster, details and transfer at the same feedback deadline.

## Outbox and feedback writes

The publisher reads pending outbox rows and sends them outside a database transaction. It then locks those same rows to record the outcome. An unacknowledged send can be replayed with the same event ID. Outstanding earlier publication for a participation delays newer revisions for that participation.

Feedback and user-requested transfer retries lock the revision row before the current outbox row. Feedback records its envelope ID and updates a matching current transfer in one transaction. Duplicate envelopes are acknowledged without applying the result again. Successful feedback can supersede failure for the same event. Older or mismatched feedback stays recorded without changing the current transfer. The retry path reuses the event ID, revision and payload, resets publication and feedback fields, and retains existing feedback receipts and the cumulative publication retry count.

See [Messaging](contracts/messaging.md) for wire contracts, broker retry and delivery behavior, and the [feedback tests](../tests/AssessorAssignment.Tests/Messaging/FeedbackTests.cs) for the persistence and retry races. [MariaDB deployment](mariadb-deployment.md) covers migration commands and database identities.
