# Phase 5 · MariaDB and concurrent assignments

> Historical record. See the [evidence index](../README.md) for scope and reverification. [Baseline copy](https://github.com/JarnoGerrets/assessor-assignment-poc/blob/20fb6d2369aa18de3f083f29d12e77a2ec39fac5/docs/phase-5.md).

> Use [current startup](https://github.com/JarnoGerrets/assessor-assignment-poc/blob/20fb6d2369aa18de3f083f29d12e77a2ec39fac5/README.md#start-from-powershell) for a fresh environment. The SQLite cutover and original measurements below apply to the documented migration. Current storage includes FeedbackReceipts.

[Issue #74](https://github.com/JarnoGerrets/assessor-assignment-poc/issues/74) · [PR #76](https://github.com/JarnoGerrets/assessor-assignment-poc/pull/76) · [Local startup](https://github.com/JarnoGerrets/assessor-assignment-poc/blob/20fb6d2369aa18de3f083f29d12e77a2ec39fac5/README.md#start-from-powershell)

## Supported stack

Tested on Windows with .NET SDK 10.0.405, runtime and EF Core 10.0.16, [Microting.EntityFrameworkCore.MySql 10.0.16](https://www.nuget.org/packages/Microting.EntityFrameworkCore.MySql/10.0.16), MySqlConnector 2.6.2 and the official `mariadb:11.4.10` Linux image. [Microsoft's provider catalogue](https://learn.microsoft.com/en-us/ef/core/providers/) lists Oracle's provider for MySQL. [Pomelo](https://github.com/PomeloFoundation/Pomelo.EntityFrameworkCore.MySql) directs EF Core 10 users to Microting. The [maintainer's release source](https://github.com/microting/Pomelo.EntityFrameworkCore.MySql/blob/9cdce727d129b39f0a42a615301a8232337cb2be/README.md) lists MariaDB 11.4 LTS in its test matrix. The [published metadata](https://api.nuget.org/v3-flatcontainer/microting.entityframeworkcore.mysql/10.0.16/microting.entityframeworkcore.mysql.nuspec) requires EF Core Relational 10.0.16 through 10.0.999. All selected packages are stable. The application still uses EF Core and scoped contexts.

| Environment | Loopback port | Identity and data |
|---|---:|---|
| Development | 3315 | `assignment_app` on `assignments`, named volume `assignment-data` |
| Tests | 3316 | `assignment_test`, grants limited to `poc_test_*`, independent Compose project and volume |
| Existing emulator | 5672, 5300 | SQL Server for emulator state only |
| Isolated emulator | 5673, 5301 | [Separate acceptance project](https://github.com/JarnoGerrets/assessor-assignment-poc/blob/20fb6d2369aa18de3f083f29d12e77a2ec39fac5/docs/service-bus-setup.md#isolated-acceptance-run) |

[Setup](../../../setup.ps1) adds missing random passwords to ignored `infrastructure/.env`. The two official database containers generate their own root passwords. Keep logs and local files private. Use alphanumeric passwords and optional `ASSIGNMENT_PORT` and `ASSIGNMENT_TEST_PORT` overrides as in [.env.example](../../../infrastructure/.env.example). Keep the original credentials with a persistent volume. Changing initialization variables on an existing volume does not rotate passwords. Each .NET test fixture and process suite creates and drops only its own randomly named test schema. CI creates a new password per job. The Docker healthcheck requires a working connection and initialized InnoDB.

## Database invariants and concurrency

The [EF migration](../../../src/AssessorAssignment.Infrastructure/Persistence/Migrations) creates only assignments, revisions, audit and outbox plus EF history. Development runs it on startup. For a fresh database start the API as in the README. Outside Development apply migrations before starting any listeners. With the database environment loaded, use the following commands.

```powershell
dotnet tool install dotnet-ef --tool-path .artifacts/ef10 --version 10.0.16
.\.artifacts\ef10\dotnet-ef database update --project src/AssessorAssignment.Infrastructure --startup-project src/AssessorAssignment.Api
```

- GUIDs use ASCII `char(36)` with explicit `GuidFormat=Char36`. Audit references assignment ID with restricted deletion. Source IDs remain external. There are indexes on assessor, audit assignment, publication time and participation with outbox revision.
- Every timestamp maps to signed `bigint` UTC ticks since 0001-01-01. This retains 100 ns precision and nullable values. Imported offsets are normalized to UTC. The serialized payload remains unchanged.
- The stored column `ActiveMarker = IF(EndedAt IS NULL, 1, NULL)` and the unique index on `(ParticipationId, ActiveMarker)` allow one active row and many historical rows. The leading column supports participation lookups. A test bypasses the writer and races two inserts on separate connections. MariaDB rejects the second with error 1062.
- [AssignmentWriter](../../../src/AssessorAssignment.Infrastructure/Assignments/AssignmentWriter.cs) fetches fresh scoped participation and distinct eligibility facts before starting database work. Each request or delivery owns its own scoped context. A bulk request still processes its rows sequentially and coalesces committed sessions.
- Each transaction first inserts revision zero or performs a no-op update on the existing revision primary key. This obtains an InnoDB exclusive row lock before the first consistent read. A competing first insert waits on the same key. The winner's committed revision, active ID and local rules decide the next result. A rejected or unchanged row rolls back, including any provisional zero. No lock spans source HTTP, rows or notification delivery.
- A replacement or correction closes the incumbent before inserting its successor within the same transaction. The original EF revision token protects the increment. Audit, revision, relationship and one final-state outbox entry commit together. A stale manual request returns the current state and `revisionConflict`. Lock timeout 1205 and deadlock 1213 allow two delayed retries of the whole row after rollback. Other failures, including uncertain commit outcomes, propagate. Refresh before resubmitting outstanding rows.
- [Revalidation](../../../src/AssessorAssignment.Infrastructure/Assignments/AssignmentRevalidation.cs) captures the active ID and revision together and fetches source facts without a transaction. The same writer verifies both under lock. A stale event attempt fails for the existing bounded redelivery path. Redelivery re-evaluates the current incumbent and scope. No historical or valid replacement is terminated by a stale decision. SignalR publishes assignment hints after commit. Source-only hints still inform browsers of external changes independently of a write. In-process hub routing assumes a single API instance.

**Remaining race.** A withdrawal or revocation can be processed after a bulk source read but before the matching row commits. The event can see no relationship. The next roster read shows the active assignment as invalid. Another current event check can close it. A GET never repairs data. There is no scheduled reconciliation. The tests pause source preparation or the second transaction, deliver the event, observe the invalid row, then deliver again and verify the history. See [event recovery](phase-3.md#delivery-and-limits).

## Recoverable row failures

[AssignmentWriter](../../../src/AssessorAssignment.Infrastructure/Assignments/AssignmentWriter.cs) handles MariaDB 1205 (lock wait timeout) and 1213 (deadlock) only while staging a change in an open transaction. A timeout can undo just the last statement. The writer explicitly rolls back the entire transaction, including any earlier close, and clears the change tracker. A second or third attempt uses a new transaction and the original prepared source facts. It rechecks local state under the participation lock. No retry issues an additional source request.

| Outcome | Action |
|---|---|
| A retry succeeds | Commit one change, count one processed row and include its session in the normal batch hint. |
| All three attempts roll back successfully on a manual command | Read the current local revision, active ID and transfer in a fresh snapshot. Return one failed `temporaryWriteConflict` row with its original index and scoped student, then continue. |
| Automatic termination exhausts retries | Propagate the database exception to the Service Bus handler. The event stays unacknowledged for normal redelivery and dead-letter handling. |
| Cancellation, connection loss, rollback failure, commit error or another unexpected exception | Stop the command. Do not retry an uncertain commit or report it as a safely failed row. Refresh authoritative state before further action. Earlier confirmed commits retain their notifications. |

[MariaDB tests](../../../tests/AssessorAssignment.Tests/Api/AssignmentTests.WriteConflicts.cs) inject each error on the outbox insert for the 150th participation. The HTTP 200 response contains 300 ordered results with 299 processed, one failed at zero-based index 149, zero unchanged and zero skipped. Both runs use 302 write attempts, two source requests and one bundled hint. Checks compare the complete set of committed IDs, revisions, audits and outbox rows before and after a confirmed retry. Additional cases cover scattered, edge and all-row failures, duplicates, recovery on retry, rollback after an intermediate close, uncertain outcomes and automatic redelivery.

The [live S08 browser test](../../../tools/validate_live_browser.mjs) now submits 300 rows from the [S04 group dialog](https://github.com/JarnoGerrets/assessor-assignment-poc/blob/20fb6d2369aa18de3f083f29d12e77a2ec39fac5/docs/frontend.md#s04-group-assignment-poc-22) using the browser-generated request. The API, MariaDB trigger, response and S08 recovery path are real. S08 offers only the failed participation. It fetches the latest roster and candidates and waits for confirmation. The second POST contains just that participation with a fresh key. The roster then shows 300 of 300 assigned. See the [HTTP contract](https://github.com/JarnoGerrets/assessor-assignment-poc/blob/20fb6d2369aa18de3f083f29d12e77a2ec39fac5/docs/http-api.md) for the distinction between a recoverable row and a technical interruption.

## Controlled cutover

1. Stop publishers, drain pending deliveries and pause writers and listeners. Keep the prior binaries and environment. Record row counts, current revisions and pending transfers. Use a disposable rehearsal target first. The importer accepts the phase 2 `ExternalAssignmentReferences` or phase 3/4 `RemoveSourceProjections` schema. Resolve old pending inbox entries with the prior version before retrying. Earlier schemas need the [legacy upgrade](phase-3.md#upgrade) on a separate copy.
2. Run the backup command against the stopped SQLite database. It uses SQLite's online backup API, opens the input read-only, refuses an existing destination and checks integrity and foreign keys. Keep an additional protected off-machine copy. Use a different filename for each rehearsal.
3. Start MariaDB, leave the central API offline and point the importer to a fresh, empty application database. The commands below assume the local configuration from setup. Check that the selected target is correct. Never point a rehearsal at an existing development dataset.

```powershell
python tools/backup_sqlite.py C:\backups\stopped-source.db C:\backups\phase5-copy.db
if ($LASTEXITCODE) { throw 'Backup failed' }
. .\infrastructure\database.ps1
docker compose -f infrastructure/docker-compose.yml up -d --wait mariadb
dotnet run -c Release --project tools/SqliteImport -- C:\backups\phase5-copy.db
if ($LASTEXITCODE) { throw 'Import failed. Keep the API stopped.' }
```

4. [SqliteImport](../../../tools/SqliteImport/Program.cs) checks the source, applies DDL separately because MariaDB commits DDL implicitly, checks four InnoDB tables and rejects nonempty targets. It copies only explicitly listed columns in FK order. One serializable transaction compares every destination value by primary key before committing. A failure rolls back all inserted data. The initialized schema can remain. Memory use scales with the largest table.
5. Check the four reported counts against the backup. Inspect revision chains, one active relationship at most, audit event IDs, published and pending counts and any existing retries. For a second check connect with `docker compose -f infrastructure/docker-compose.yml exec mariadb mariadb -uassignment_app -p assignments` and enter the password interactively.

```sql
SELECT ParticipationId FROM Assignments WHERE EndedAt IS NULL GROUP BY ParticipationId HAVING COUNT(*) > 1;
SELECT COUNT(*) AS orphaned FROM AssignmentAuditLogs a LEFT JOIN Assignments s ON a.AssignmentId=s.Id WHERE s.Id IS NULL;
SELECT COUNT(*) AS audits, COUNT(SourceEventId) AS automatic FROM AssignmentAuditLogs;
SELECT COUNT(*) AS messages, COUNT(PublishedAt) AS sent, SUM(RetryCount) AS retries FROM OutboxMessages;
SELECT r.ParticipationId FROM AssignmentRevisions r LEFT JOIN OutboxMessages o USING (ParticipationId)
GROUP BY r.ParticipationId, r.Revision HAVING COUNT(o.EventId) <> r.Revision OR COUNT(DISTINCT o.Revision) <> r.Revision OR MAX(o.Revision) <> r.Revision;
```

6. Expect no duplicate active IDs or orphaned audits. Investigate revision differences against the source before opening writes. Start the API without messaging, inspect a known history and transfer state, restart it and compare again. Resume listeners and publishers after acceptance.
7. For recovery before reopening writes, stop the new API, keep the target for diagnosis, restore a verified SQLite backup under a new filename and use the prior release with its original SQLite connection configuration. Never reuse an old WAL with a restored file. If new writes have already committed, first freeze both sides and preserve the MariaDB volume. Reconcile those commits and any published events before reverting. There is no reverse importer. Avoid volume removal or schema reset.

The local rehearsal used a backup of the populated phase 4 live HTTP test. All 36 assignment rows (29 active), 29 revision rows, 39 audits and 39 pending messages compared equal after conversion and again after a container restart. [Migration tests](../../../tests/AssessorAssignment.Tests/Infrastructure/LegacyImportTests.cs) additionally exercise non-UTC offsets, seventh digits, SourceEventId, sent and failed transfers, retry metadata, nonempty targets, pending legacy events and rollback on the last table. No existing development database was migrated or reset.

## Reproduction and measurements

Run [setup](../../../setup.ps1) once. Run the tests below sequentially in a separate PowerShell window. The optional restart flag interrupts **all** clients of the isolated MariaDB test service. Use it only with exclusive access to that service. The [workflow](../../../.github/workflows/ci.yml) runs it on an isolated runner after the .NET tests finish.

```powershell
. .\infrastructure\database.ps1
docker compose -f infrastructure/docker-compose.mariadb-test.yml up -d --wait
dotnet build -c Release
dotnet test -c Release --no-build
$env:PLANNING_RUNS = '3'
dotnet test -c Release --no-build --filter FullyQualifiedName~PlanningPeakTests --logger 'console;verbosity=detailed'
Remove-Item Env:PLANNING_RUNS
python tools/validate_phase2.py --restart-test-database
.\tools\Validate-HttpContract.ps1
node --test tests/frontend/*.test.mjs
```

For the baseline, export commit [f73905f](https://github.com/JarnoGerrets/assessor-assignment-poc/commit/f73905f) into a separate directory and run the same Release build and filtered benchmark there. It contains the workload and test queue synchronization on top of the untouched PR #75 application at `e5ecf17`. For a locked default Release output, set `$env:BaseOutputPath='bin/phase5/'` before building and testing. Then add `--bin tests/AssessorAssignment.Tests/bin/phase5/Release/net10.0` to Python process checks and pass that directory as the first argument of the live browser script. This was the local validation layout. The [isolated broker instructions](https://github.com/JarnoGerrets/assessor-assignment-poc/blob/20fb6d2369aa18de3f083f29d12e77a2ec39fac5/docs/service-bus-setup.md#isolated-acceptance-run) and [browser checks](phase-4.md#reproduction) apply unchanged after loading database credentials.

### Planning peak on 23 December 2026

[PlanningPeakTests](../../../tests/AssessorAssignment.Tests/Api/PlanningPeakTests.cs) runs the actual scoped writers with typed HTTP clients over deterministic synthetic responses. All rows are eligible and distinct. The first student lookup pauses until the other writers are started. All times use the same stopwatch from launch. Wait measures time to the first Business source request. Business completion includes that wait. These are service times with in-process source transport. They exclude browser rendering, WAN latency, database creation and verification. Each group has a fresh database. One single-row warmup precedes three measured runs. SQLite used the existing unpooled temporary file fixture. MariaDB used pooled loopback TCP connections to Docker Desktop. Storage, pooling and locking all changed, so timings cannot isolate the cost of each change.

| Workload | SQLite total ms | MariaDB total ms | Business wait ms before / after | Business complete ms before / after | Committed / failed | Source calls | Assignment hints |
|---|---:|---:|---:|---:|---:|---:|---:|
| One | 40.08 | 17.84 | n/a | n/a | 1 / 0 | 2 | 1 |
| Technology 300 | 7069.24 | 4307.16 | n/a | n/a | 300 / 0 | 2 | 1 |
| Technology 300 + Business 1 | 7895.61 | 4614.68 | 7876.87 / 1.27 | 7895.56 / 17.57 | 301 / 0 | 4 | 2 |
| Two domains of 300 | 14363.03 | 5325.86 | 6841.65 / 1.70 | 14362.94 / 5303.47 | 600 / 0 | 4 | 2 |
| Five domains of 60 | 6665.74 | 1296.15 | 1353.38 / 2.26 | 2675.75 / 1162.02 | 300 / 0 | 10 | 5 |

Times are medians. Counts are per run. Hints measure queue entries before SignalR dispatch. No independent workload had a revision conflict. The instrumented MariaDB series recorded zero deadlocks, lock timeouts or retries. All five medians improved in this sample. Single-request totals varied from 24.14 to 130.15 ms on SQLite and 17.31 to 37.65 ms on MariaDB. The ranges overlap. The original, uninstrumented MariaDB series included a 63.02 ms single request and a median Business completion of 19.72 ms during the bulk. The [raw observations](phase-5-measurements.csv) include both series.

### Correctness and recovery

| Scenario | Observed result |
|---|---|
| Independent requests in one domain or across domains | A second connection committed while the first held its revision lock. Only the second result was visible before release. |
| Two first requests, two replacements, replace vs terminate | One winner and one current revision conflict in each race. Only the winner added one audit, revision, message and assignment hint. |
| Manual change vs event | A committed withdrawal rejected the stale manual request. In reverse order a stale qualification check failed and redelivery preserved the valid replacement. |
| Withdrawal and revocation during bulk | The next roster exposed the late invalid relationship. A fresh check closed it once. The withdrawn student's other attempt remained active. |
| Rollback, duplicate requests and duplicate delivery | Failed rows left no partial state or hint. Earlier committed rows survived. Redelivery and duplicate commands produced no duplicate outbox entry. |
| Lock errors | Single-row injections of error numbers 1205 and 1213 each exercised three attempts, two source calls, zero commits and zero hints. These are simulated errors. No naturally occurring deadlocks were observed. |
| Restart and migration | The imported snapshot survived a database restart. A separate live HTTP run restarted the API and test database between reads, then compared complete snapshots and the roster. |

The [transaction tests](../../../tests/AssessorAssignment.Tests/Api/AssignmentTests.Concurrency.cs) use connection IDs and explicit barriers. [Persistence tests](../../../tests/AssessorAssignment.Tests/Infrastructure/AssignmentPersistenceTests.cs) verify InnoDB, the audit FK and the generated unique key separately. The [live HTTP test](../../../tools/validate_phase2.py) verifies the four business tables, history, payloads, revisions, absence of source profiles and 29/29 valid assignments.

Local Release checks passed on the parent (228 tests) and this branch (244 tests, zero skipped). The original SQLite-only schema upgrade tests ran on the parent. The replacement tests cover MariaDB and the import boundary. There is one existing xUnit2031 warning in DatasetIntegrityTests. Setup, Compose validation, four typed HTTP tests, 62 JSON files, 54 catalogued exchanges, 39 frontend tests and all three existing headless browser suites passed.

The isolated [Service Bus chain](../../../tools/validate_events.py) passed including test broker restart, one deliberate failed delivery, redelivery, 900 student and 100 assessor events, empty dead-letter queues and 11 explicit probe acknowledgements. Automated outbox dispatch remains outside this phase. The [SignalR suite](../../../tools/validate_live_browser.mjs) passed selection and form preservation, conflicts, rollback, scoped updates across five browser contexts, automatic closures and reconnect. A controlled 300-row commit batch produced one assignment hint and one roster GET in the observing session. During the separate 1,000-event replay the test observed 13 domain sends, 18 received frames and 11 browser GETs. Those counts depend on batching and timing.
