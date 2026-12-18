# Student source ingestion (issue #18)

Issue #20 now shares the listener lifecycle, settlement and pending recovery with
the assessor listener. Both topics use one ServiceBusClient and one process-wide
writer/recovery gate. Recovery dispatches all seven event types, including assessor
qualifications unlocked by student assessments. See [assessor-listener.md](assessor-listener.md)
for the current coordination, registration and fixture conventions; the #18
implementation and validation notes below describe its original baseline.

`StudentListener` consumes `student-events` / `assignment-service`. The application
does not reference SimulationData. `StudentProjection` validates and maps the five
existing Upserted contracts into the existing AssignmentDbContext entities. Students
have no exclusive domain; attempts and resits retain their own participation IDs,
and withdrawal is a stored status. Persistence uses the same transport enum types,
so no conversion to Domain.SessionStatus is required.

## Configuration and database ownership

Set `SERVICE_BUS_CONNECTION_STRING` using the existing publisher convention.
`AddStudentMessaging` registers one DI-owned ServiceBusClient, scoped handlers and
the hosted listener. No connection means messaging is disabled (offline API/EF tools).
The processor uses manual completion, one concurrent callback, no prefetch, a scope
per delivery and SDK lock renewal defaults. Shutdown stops the processor before
disposing it; DI disposes the shared client.

Main at `55969df` has AddInfrastructure and EF migrations but **no database startup
initialisation procedure**. This ticket does not add a competing migration lifecycle.
Apply the existing EF migrations explicitly before launching the listener. StartAsync
checks connectivity and pending migrations, then recovers pending events before any
broker processing starts. An uninitialised/outdated database prevents startup.

**Coordination with Bas:** agree where application database migration/startup will
ultimately live. Retain the readiness gate when integrating that work. This branch
adds migration `20261218150017_SourceEventInbox` and updates the model snapshot;
check for concurrent migrations before merging. At implementation time, latest main
already contained #16/#17 persistence, and the only open PR was #48 (HTTP contracts).
No dependency on that PR or concurrent database/startup PR was found. This note is a
coordination handoff; no message has been sent to Bas.

## Transactions, settlement and ordering

`SourceEventReader` reuses EventEnvelope/EventJson, checks schema 1 and mandatory
fields, and rejects unsupported events, missing IDs/text and unknown enum values.
Malformed/schema-invalid messages are dead-lettered with `InvalidSourceEvent` and
a short reason. Processing failures log broker identifiers and exception types,
without payloads or SQL parameter values. Infrastructure errors escape to the SDK
for abandonment/redelivery. Cancellation never causes successful completion.

`SourceEventStore` atomically saves the source upsert, inbox outcome and source
position. Completion happens after commit and any triggered recovery. Failed commit
never completes. A lost acknowledgement after commit is safe: the inbox deduplicates
redelivery. Event ID reuse with different canonical envelope content is invalid.

The source position is keyed by event type and entity ID. UTC ticks are stored as
integers to avoid SQLite DateTimeOffset comparison limitations. Older events become
`Stale`, newer events apply. Different IDs at the same timestamp become `Conflict`:
the existing committed state wins and direct deliveries are dead-lettered. Conflicts
are never silently overwritten; replay of the losing event has the same outcome.
The inbox retains `Applied`, `Stale`, `Conflict`, `Invalid` and `Pending` separately.
Uniqueness conflicts such as a student number assigned to another ID are permanent
invalid source data, without replacing the existing student.

StudentPublisher's initial dataset uses `StudentFixtureEvents`: SHA-256-derived IDs
from `student-fixture:v1:{event type}:{entity ID}` using the existing Identifiers
namespace, and the fixed occurrence time `2026-01-01T00:00:00Z`. Repeated publication
has identical event metadata. Changing fixture content requires a deliberate fixture
version convention; this helper must never be used for source mutations. Future
mutations (#40) need new event IDs and newer occurrence times.

This is a **controlled PoC convention**, not a validated production versioning
protocol. It assumes a single authoritative source for each entity and trustworthy
timestamps. Equal-time conflicts need operator/source correction with a newer event.

## Missing references and recovery

Missing domain, assessment, student or session references produce a durable Pending
inbox row with event identity, original occurrence time, canonical full envelope
payload and blocking reason. Only after storage can the broker delivery complete.
No placeholders or disabled foreign keys are used. Repeated pending deliveries reuse
the same primary key.

After applied source changes (including duplicate applied parents), recovery scans
pending student events in timestamp/event-ID order. Each attempt rechecks ordering
and runs in its own transaction. Another pass runs only if a source record applied;
blocked-only passes stop. The same scan runs on listener startup, so a crash between
parent commit and recovery does not strand a chain. Stale pending events terminate
as Stale; equal-time conflicts terminate as Conflict and remain inspectable in the
inbox because their broker deliveries were already acknowledged. Permanently invalid
recovered events likewise retain Invalid and their reason locally.

## Schema and extension points

The additive migration creates only:

| Table | Purpose |
| --- | --- |
| SourceEvents | Event-ID primary key, type/entity ID, UTC ticks, canonical payload, outcome and blocking/error reason; index on Outcome/EventType |
| SourceEventPositions | Composite type/entity-ID primary key, last applied event ID and UTC ticks |

The initial migration, source entities, assignment tables and foreign keys are not
rewritten. Inbox retention/cleanup is outside this PoC.

For #20 reuse connection registration, SourceProcessorOptions, SourceEventReader,
SourceEventStore and settlement rules, with assessor-specific parsing/mapping and
its own event-type recovery filter. There is no generic message bus framework.
Before enabling concurrent listeners against SQLite, coordinate writer concurrency;
the current single callback setting applies to this listener only.

The comment in `StudentProjection.ApplyAsync` marks #41's extension point: after
mapping a valid source change, before saving/committing, enqueue durable revalidation
work in the same transaction. The current implementation **does not revalidate**,
terminate/replace assignments or publish outbound assignment events. Existing active
assignments remain untouched by cancellation/withdrawal updates.

## Local validation

Automated tests use real temporary SQLite files and migrations, exercising the
broker-independent handler including settlement callbacks. They do not prove SDK
redelivery, lock renewal, shutdown or live broker behaviour.

```powershell
dotnet build --configuration Release
dotnet test --configuration Release --no-build
```

For live acceptance, first ensure Docker Desktop's Linux engine is running. Use the
isolated test compose file below; it reuses the repository broker configuration but
has its own project, network, containers and ports. It does not touch the development
broker or database. Start from the repository root in a fresh PowerShell session:

```powershell
$env:POC06_SQL_PASSWORD = 'Poc06!' + [guid]::NewGuid().ToString('N')
docker compose -f infrastructure/docker-compose.student-test.yml up -d
# Wait until this returns HTTP 200; inspect compose logs if it does not become ready.
Invoke-WebRequest http://localhost:5301/health
$testDbPath = Join-Path ([IO.Path]::GetTempPath()) ('poc06-' + [guid]::NewGuid() + '.db')
$env:ConnectionStrings__DefaultConnection = "Data Source=$testDbPath;Foreign Keys=True"
# Install EF 10 tooling in a temporary tool directory if not already available.
$efToolsPath = Join-Path ([IO.Path]::GetTempPath()) ('poc06-tools-' + [guid]::NewGuid())
dotnet tool install dotnet-ef --version '10.0.*' --tool-path $efToolsPath
& (Join-Path $efToolsPath 'dotnet-ef.exe') database update --project src/AssessorAssignment.Infrastructure --startup-project src/AssessorAssignment.Api
$env:SERVICE_BUS_CONNECTION_STRING = 'Endpoint=sb://localhost:5673;SharedAccessKeyName=RootManageSharedAccessKey;SharedAccessKey=SAS_KEY_VALUE;UseDevelopmentEmulator=true;'
Write-Host "Isolated SQLite database: $testDbPath"
dotnet run --project src/AssessorAssignment.Api --configuration Release --no-launch-profile -- --urls http://localhost:5189
```

In another terminal set the same SERVICE_BUS_CONNECTION_STRING and run
`dotnet run --project mocks/StudentPublisher --configuration Release`.
Wait for the inbox to contain 900 Applied rows and no Pending rows. Query the
designated SQLite file using a SQLite client (do not substitute the development DB):

```sql
SELECT 'domains', COUNT(*) FROM EducationalDomains
UNION ALL SELECT 'students', COUNT(*) FROM Students
UNION ALL SELECT 'assessments', COUNT(*) FROM Assessments
UNION ALL SELECT 'sessions', COUNT(*) FROM AssessmentSessions
UNION ALL SELECT 'participations', COUNT(*) FROM Participations;
SELECT Status, COUNT(*) FROM Participations GROUP BY Status;
SELECT Outcome, COUNT(*) FROM SourceEvents GROUP BY Outcome;
SELECT COUNT(*) FROM SourceEventPositions;
```

Expect 5 / 250 / 15 / 30 / 600, Enrolled=570, Withdrawn=30, Applied=900,
Pending=0 and 900 source positions. Publish again, wait for the broker queue to
drain (stable database counts alone do not prove the second delivery completed),
and repeat the queries. Source primary keys and the inbox event-ID primary key
must remain unique. Inspect the test broker subscription to confirm no active or
dead-letter messages remain for this valid dataset.

Stop the API with Ctrl+C, then stop only the designated test environment:
`docker compose -f infrastructure/docker-compose.student-test.yml down`.
Keep the explicitly designated test database for inspection. No development data
needs to be deleted. At implementation time Docker's engine was unavailable;
this live workflow was **not executed**.

## Implementation verification (2026-12-18)

Release solution build passed with one existing xUnit2031 warning in
DatasetIntegrityTests. All 83 tests passed (0 failed/skipped; 1 minute 31 seconds).
The handler/SQLite dataset test verified the expected 5/250/15/30/600 counts,
570 enrolled, 30 withdrawn, 45 independent resits, 900 applied inbox entries and
no pending events after repeated publication. Replaying the fixture after a newer
mutation preserved that mutation. Tests also cover all five newer upserts,
out-of-order dependency chains, pending deduplication/restart/stale recovery,
invalid JSON/schema/payloads, equal-time conflicts, transaction rollback without
settlement, failed acknowledgement followed by redelivery, cancellation, database
startup gating, additive migration and existing assignment behaviour.

The isolated Compose file passed `docker compose config --quiet`; the diff passed
`git diff --check`. No production or development database/broker was modified.
Live broker settlement, lock renewal, graceful shutdown and actual publication
through the emulator remain unverified. Database startup coordination with Bas
and production source versioning remain open as described above.
