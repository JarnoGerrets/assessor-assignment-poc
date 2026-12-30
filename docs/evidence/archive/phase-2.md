# Phase 2 — live source reads and local assignment transactions

> Historical record. See the [evidence index](../README.md) for scope and reverification. [Baseline copy](https://github.com/JarnoGerrets/assessor-assignment-poc/blob/20fb6d2369aa18de3f083f29d12e77a2ec39fac5/docs/phase-2.md).

> Historical SQLite procedure. Use the [current MariaDB instructions](https://github.com/JarnoGerrets/assessor-assignment-poc/blob/20fb6d2369aa18de3f083f29d12e77a2ec39fac5/README.md#start-from-powershell) on main. The commands below refer to the recorded revision.

[Issue #71](https://github.com/JarnoGerrets/assessor-assignment-poc/issues/71) · [PR #70](https://github.com/JarnoGerrets/assessor-assignment-poc/pull/70) · [Source contracts and configuration](https://github.com/JarnoGerrets/assessor-assignment-poc/blob/20fb6d2369aa18de3f083f29d12e77a2ec39fac5/docs/source-apis.md)

This is a historical report at [716e991](https://github.com/JarnoGerrets/assessor-assignment-poc/tree/716e991). For the current schema, event handling and commands see [phase 3](phase-3.md) and the [README](https://github.com/JarnoGerrets/assessor-assignment-poc/blob/20fb6d2369aa18de3f083f29d12e77a2ec39fac5/README.md).

## Start without an import

Use the .NET 10 SDK. Open three PowerShell windows at the repository root. Start the student and assessor servers in the first two, leaving both running.

```powershell
dotnet run --project .\mocks\StudentPublisher -- serve
```

```powershell
dotnet run --project .\mocks\AssessorPublisher -- serve
```

In window three, use a unique SQLite file. The Development launch profile applies all migrations before serving requests. The empty broker argument disables the listeners even if the shell has an emulator connection.

```powershell
Invoke-RestMethod http://127.0.0.1:5181/health
Invoke-RestMethod http://127.0.0.1:5182/health
$db = Join-Path $env:TEMP ("assignment-" + [guid]::NewGuid() + ".db")
$env:ConnectionStrings__DefaultConnection = "Data Source=$db;Foreign Keys=True"
$env:Sources__Student__BaseAddress = 'http://127.0.0.1:5181/'
$env:Sources__Assessor__BaseAddress = 'http://127.0.0.1:5182/'
dotnet run --project .\src\AssessorAssignment.Api --launch-profile http -- --SERVICE_BUS_CONNECTION_STRING=
```

Open [the application](http://localhost:5140/) in the default HTTP mode. Choose Demo Technology and a scheduled session. For a persistence check stop the central API with Ctrl+C and repeat only the last command in window three. Reusing the same `$db` preserves assignments. The health endpoint checks the host. A business read checks source connectivity.

## Ownership and requests

The browser calls the central API. The demo user header resolves to one domain in the central directory. The old SQL `DomainScope` joins have been replaced by domain-bound source requests. The student source scopes each participation by session and assessment, including for students in several domains. The assessor source scopes staff through relationships in that domain. No response cache, fixture reference in central code, local fallback or new profile store is involved.

| Central operation | Source facts and local processing | Student HTTP | Assessor HTTP |
| --- | --- | ---: | ---: |
| Users | Central directory | 0 | 0 |
| Sessions, before assignment | Sessions, domain, assessment, times and enrolled IDs. One active assignment query | 1 | 0 |
| Sessions, after assignment or restart | Same plus distinct active assessor/assessment pairs | 1 | 1 |
| Nonempty session roster | One session, its participants with profiles and statuses, then one candidate list. Three local reads for active assignments, revisions and current transfers | 2 | 1 |
| Available individual candidates | Scoped participation and assessment candidates, excluding incumbent | 1 | 1 |
| Group change candidates | One roster and its assessment candidates. Two local reads for all active IDs and revisions | 1 | 1 |
| Create, reassign, replace or correct | Distinct participation lookup followed by proposed pairs. Same for bulk and retry with duplicates | 1 | 1 |
| Terminate, including bulk | Participation lookup only | 1 | 0 |
| Foreign roster, candidate or group candidate route | Stop at the scoped student source | 1 | 0 |

These are measured business requests per central request in the process test below. Health probes used to synchronize logs are excluded. An empty roster or absent targets skip the assessor call. Group changes use one central GET per selection or purpose change. The new route avoids issuing one GET per selected row. The UI intersects candidates for the selected rows only and checks each revision and active ID. No distribution algorithm changed.

The central application counts valid assignments only for enrolled rows with both positive flags. Revocation invalidates the assignment. An unresolved relationship makes progress unavailable. The roster cross-checks the session and enrolled IDs against the participation response. Mismatches fail the request. An explicit missing student profile remains a row with unavailable validity. An invisible incumbent retains the assignment and its original IDs in SQLite. Public responses redact the assessor ID and employee number and use a neutral display name. Repair and termination need no eligibility check on the outgoing assessor.

## Write order and errors

1. Validate demo context, idempotency key and command shape. Use the first command for each participation to prepare the request. Fetch fresh scoped facts and evaluate source rules before any local transaction. Every selected target must exist and be certified and qualified for the exact assessment. A visible assessor without the specific relationship retains the existing `assessorNotQualified` rejection. An unknown or invisible assessor yields `assessorNotFound`.
2. Walk the original input in order. Unknown or foreign participations yield redacted `resourceNotFound` rows. Duplicates are skipped even if the first row failed. For each visible row begin a SQLite transaction, read the current revision and active relationship, then apply local rules and the prepared source decision with the existing error precedence. Repeated creates only qualify as unchanged at the expected revision with the same eligible incumbent. Ending an assignment remains possible after withdrawal.
3. On success, close the previous relationship as needed, save any new relationship, append one audit entry, increment the revision once and enqueue one final `AssignmentStateChanged` in the same transaction. The payload contains the existing envelope and external identifiers from the scoped participation. No profiles are copied. Clear tracked entities between rows. A failed replacement rolls back the intermediate close. Existing revision tokens, the filtered unique index and local conflict rereads protect concurrent changes.
4. Return ordered row results including the current transfer and `rowIndex`. A technical source failure during preparation prevents all writes. A later local failure or cancellation can leave earlier rows committed. Refresh before retrying only outstanding rows. A correlation key does not replay a response.

The former endpoint-wide database snapshot filter is gone. Local reads that require multiple statements take short snapshots outside all network waits. Source facts are reused only within the request. SQLite and the two independent HTTP services have no shared snapshot or distributed commit. Source changes can occur between source calls or after validation, including during a long batch. Subsequent reads use the latest facts. A new write always validates again.

See [central HTTP changes](https://github.com/JarnoGerrets/assessor-assignment-poc/blob/20fb6d2369aa18de3f083f29d12e77a2ec39fac5/docs/http-api.md#phase-2-implementation) for error codes. Source exceptions never forward response bodies. Cancellation propagates. At this commit the listeners still populated their own tables. Without a broker, reads and writes work and the outbox stays pending. The test does not claim delivery, external processing or feedback.

## Database migration

`20261222212756_ExternalAssignmentReferences` drops four external foreign keys. These are `Assignments.ParticipationId`, `AssignmentRevisions.ParticipationId` and `OutboxMessages.ParticipationId` to `Participations`, plus `Assignments.AssessorId` to `Assessors`. All ID columns remain required. The audit-to-assignment RESTRICT relationship and six relationships internal to the old source schema remain. The active participation index remains unique where `EndedAt IS NULL`. The assessor, audit and two outbox indexes, primary keys and revision concurrency token remain.

Back up any database before upgrading and stop other writers. SQLite copies and swaps the three tables and recreates their indexes, with FK enforcement temporarily suspended for the swap. This is a multi-step rebuild. Downgrade requires every referenced local participation and assessor to exist. The migration enables FK checks before copying back. An unmatched ID rejects the downgrade with SQLite 787 before the swap, even when the connection started with FK enforcement off. Keep the upgraded database or restore a compatible backup. Never seed placeholder rows.

[Persistence tests](../../../tests/AssessorAssignment.Tests/Infrastructure/AssignmentPersistenceTests.cs) use disposable files. All three migrations applied to a fresh file with no pending model changes. The InitialCreate case preserved seven source rows and one active assignment. The SourceEventInbox case preserved eight source rows, two assignments (one ended), two audits, one revision at 2 and two outbox messages (one published). Whole-row comparisons included IDs, timestamps, offsets and payloads. Both upgrades retained the five application indexes, reduced FK count from 11 to 7, passed integrity and FK checks and supported downgrade with matching IDs. Duplicate active rows were rejected. No prior migration was changed.

## Reproducible validation

The Release build on 22 December 2026 passed with the existing xUnit2031 warning in DatasetIntegrityTests. The baseline had 202 .NET and 32 frontend tests. The phase 2 run passed 223 .NET tests with zero skips, 34 frontend tests and all three Chromium suites. The central example checker verified 62 JSON files and 54 exchanges. All four typed HTTP contract tests passed. The added group route is covered by endpoint, process, frontend and browser tests outside the original example catalogue.

```powershell
dotnet build -c Release
dotnet test -c Release --no-build
node --test tests/frontend/*.test.mjs
.\tools\Validate-HttpContract.ps1
python tools/validate_phase2.py
```

The [process test](../../../tools/validate_phase2.py) uses standard Python 3, dynamic loopback ports, three real Kestrel processes, a temporary working directory and a temporary migrated database. It starts neither publisher in event mode. It checks every table, the exact outbound shape, profile markers, revision chains and integrity. The central process is stopped and restarted on the same file. The saved rows compared equal after restart. A foreign user received 404 for all three scoped probes.

The live fixture contained 29 enrolled participants and one withdrawal in the selected session. The mixed batch of 300 distinct IDs included 270 unknown IDs. It returned 27 processed, 1 unchanged and 272 failed (270 unknown, one stale and one withdrawn) in two source requests. A targeted retry succeeded and its duplicate was skipped. The final state was **29/29 valid**, 29 active and seven historical assignments. The 39 audit entries comprised 32 creations, three replacements, one correction and three terminations.

| SQLite table | Before | After restart | Functional role | Needed in target | Phase 3 removal |
| --- | ---: | ---: | --- | --- | --- |
| EducationalDomains | 0 | 0 | Legacy import only | No | Yes |
| Students | 0 | 0 | Legacy import only | No | Yes |
| Assessors | 0 | 0 | Legacy import only | No | Yes |
| Assessments | 0 | 0 | Legacy import only | No | Yes |
| AssessmentSessions | 0 | 0 | Legacy import only | No | Yes |
| Participations | 0 | 0 | Legacy import only | No | Yes |
| AssessorQualifications | 0 | 0 | Legacy import only | No | Yes |
| Assignments | 0 | 36 | Active and historical relationships | Yes | No |
| AssignmentRevisions | 0 | 29 | Concurrency | Yes | No |
| AssignmentAuditLogs | 0 | 39 | Write audit | Yes | No |
| OutboxMessages | 0 | 39 | Outgoing events and transfer state | Yes | No |
| SourceEvents | 0 | 0 | Listener inbox | Review | Decide with listeners |
| SourceEventPositions | 0 | 0 | Listener ordering | Review | Decide with listeners |
| __EFMigrationsHistory | 3 | 3 | EF schema administration | Yes | No |
| __EFMigrationsLock | 0 | 0 | EF migration lock | Yes | No |

A separate controlled HTTP transport supplied **300 valid participations** to the real typed clients. The central API processed all 300 with two outbound HTTP requests. Group candidate lookup also used two for 300. The transport checks that no EF transaction is open on any call. Other tests change enrolment, session, profile, certification and qualification after selection, inject timeouts, outages, bad replies and cancellation, and verify rollback, concurrent creates and stale revisions. The [historical import regression](https://github.com/JarnoGerrets/assessor-assignment-poc/blob/716e991/tests/AssessorAssignment.Tests/Api/FirstAssignmentTests.cs) delivers 1,000 events, contradicts all seven local projections and still obtains the correct results from both live HTTP hosts.

## Integration boundary and phase 3

The branch at cutover includes the existing command loop, individual candidates, roster, session overview and user discovery. PRs #65, #67 and #68 were open. The distribution UI, additional batch policy and live S06 detail/history routes in those PRs are outside this change. The existing example and controlled browser flows still cover S06. Live history and audit are verified directly against the isolated database. When integrating other branches, retain the scoped HTTP lookups, redaction and local-only transactions.

[Phase 3](phase-3.md) supersedes this schema and the old import tests. The process test now checks the absence of all nine removed tables.
