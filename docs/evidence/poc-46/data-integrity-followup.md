# Independent MariaDB integrity verification

The database lane ran against application revision
`231f335532f1f545491a184148c7510ec023275d` from the detached
`poc46-database` worktree. On 30 December 2026, the prebuilt .NET 10.0.405
Release artifacts used MariaDB 11.4.10 on loopback port 3346 in
`assessor-p46-database`. The lane generated an alphanumeric test password in
the command process and used disposable schemas on new named volumes.
Inputs were synthetic. The HTTP run started the real API and both simulated
source applications on dynamic loopback ports. Broker messaging was disabled.

## Database-backed assertions

| Area | Expected and observed result |
| --- | --- |
| Management and eligibility | A rejected replacement preserved the original assignment. Valid replacement opened the successor at the prior relationship's end time. Termination ended the active relationship without a successor. Groups of three and 20 persisted eligible rows, with recovery targeted to the one failed row in each group. |
| 299 plus one bulk recovery | Two tests injected MariaDB error codes 1205 and 1213 at the 150th row. Each produced 299 commits and one `temporaryWriteConflict` at revision 0. Only that participation was resubmitted. All 300 rows then held one assignment, revision, audit and outbox record each. Each scenario took 302 write attempts through the first batch and 303 through recovery, with one bundled notification on initial commit and a second after recovery. The [live browser run](browser-results.md) separately compared the original 299 identities and revisions. |
| Concurrency | A same-revision competing replacement or termination could not overwrite the winning replacement. An independent participation committed while the first transaction was held, in both same-domain and cross-domain cases. The tests also exercised stale revalidation after replacement and assessment qualification changes during bulk processing. |
| Transaction recovery | Repeated and interrupted writes, blocked replacement and source-driven termination, failed rollback and uncertain commit outcomes exercised controlled failure paths. A confirmed rollback allowed retry while the write path withheld retry after an uncertain commit or unconfirmed rollback. A rejected or safely rolled back row left no partial assignment, audit, revision or outbox changes. |
| Replayed command | The documented `Idempotency-Key` correlates the command with its response. The service revalidates the submitted revision. A stale resubmission returns `revisionConflict`, preserves the original assignment and event IDs and produces no additional records. A duplicate participation within one request is skipped, separately from the replay behavior. |
| Database constraints | The persistence cases confirmed the three migrations on an empty schema, retained records on migration, and rejected concurrent raw inserts of two active assignments for one participation through the unique database key. The closed relationship remained historical when a new one was allowed. |

These focused checks are a subset of the full .NET regression count. See the
[management cases](../../../tests/AssessorAssignment.Tests/Api/AssignmentTests.Management.cs),
[write conflict cases](../../../tests/AssessorAssignment.Tests/Api/AssignmentTests.WriteConflicts.cs),
[concurrency cases](../../../tests/AssessorAssignment.Tests/Api/AssignmentTests.Concurrency.cs)
and [create and replay cases](../../../tests/AssessorAssignment.Tests/Api/AssignmentTests.Create.cs).
The database constraint evidence is in the
[persistence cases](../../../tests/AssessorAssignment.Tests/Infrastructure/AssignmentPersistenceTests.cs).

## Full-content comparison

An [observational wrapper](observe_http_persistence.py) called the baseline
HTTP lifecycle with the dedicated database restart flag and retained the
results of its existing consistent-snapshot function. The baseline
assertions and input data were preserved. The run ended with 29 valid
assignments. Before and after stopping the API, restarting MariaDB and
starting the API again, all six ordered table contents compared equal and
the API session and roster results matched. Three cross-domain probes
returned 404. The mixed 300-entry API request here included 270 unknown IDs
and produced 27 processed, one unchanged and 272 failed. It exercises a
different input from the targeted bulk recovery above.

| Table | Initial | Before restart | After restart |
| --- | ---: | ---: | ---: |
| Assignments | 0 | 36 | 36 |
| AssignmentRevisions | 0 | 29 | 29 |
| AssignmentAuditLogs | 0 | 39 | 39 |
| OutboxMessages | 0 | 39 | 39 |
| FeedbackReceipts | 0 | 0 | 0 |
| __EFMigrationsHistory | 3 | 3 | 3 |

The [machine evidence](http-persistence.json) records the canonical
per-table SHA-256 values and the actual persisted lifecycle for one synthetic
participation. It includes four relationship IDs and five audit and outbox
event IDs through create, replacement, correction, termination and
reassignment at revisions 1–5. It retains assessor IDs, the executing demo
actor, start and end times, audit times and complete event payloads. For
replacement and correction the old end, new start, audit and event creation
share the transaction time. The termination closes the third relationship
at the associated audit and event time. The fourth remains active. All
sample event times fell on the technical UTC clock on 30 December. The
outbox stayed unpublished and the feedback table empty in Live HTTP. The
[rehearsal comparison](deployment.md#data-integrity-across-restarts) separately
records durable feedback and transfer confirmation with messaging enabled.

## Commands and timings

Use the [testing guide](../../testing.md#build-net-tests-and-live-http) at
the fixed revision. After reserving and verifying the dedicated Compose
project, export `COMPOSE_PROJECT_NAME=assessor-p46-database`,
`ASSIGNMENT_TEST_PORT=3346` and a generated `ASSIGNMENT_TEST_PASSWORD` in the
working shell. The wrapper requires that exact project name and port.
Confirm they are free before running it. Run the wrapper from the baseline
checkout because it imports that checkout's harness. Use the report
[path variables](README.md#reproduce-the-verification) and a new local
output path.

```powershell
docker compose -p assessor-p46-database -f infrastructure/docker-compose.mariadb-test.yml up -d --wait
$focused = @(
  'Management_', 'Persistent_lock_errors', 'Replacement_wins', 'Independent_participation',
  'Stale_revalidation', 'Revocation_during_second_bulk_row', 'Row_150', 'Only_blocked_rows',
  'Retry_after_confirmed_rollback', 'Blocked_replacement', 'Interrupted_write',
  'Unknown_commit_outcome', 'Unconfirmed_rollback', 'Blocked_automatic_termination'
) | ForEach-Object { "FullyQualifiedName~$_" }
dotnet test -c Release --no-build --filter ($focused -join '|') --logger 'trx;LogFileName=focused.trx' --results-directory .artifacts/data-integrity
python -u (Join-Path $evidenceRoot 'observe_http_persistence.py') .artifacts/data-integrity/phase2-observed.json
docker compose -p assessor-p46-database -f infrastructure/docker-compose.mariadb-test.yml down --volumes
```

For the second lane, initialize another empty volume in the same dedicated
project and use this filter before its teardown.

```powershell
$replay = @(
  'Create_RepeatedRequest', 'Create_AfterRestart', 'Create_ConcurrentRequestsAtSameRevision',
  'Create_OutboxInsertFails', 'Create_RevokedQualification', 'Create_OutsideUserDomain',
  'AssignmentPersistenceTests'
) | ForEach-Object { "FullyQualifiedName~$_" }
dotnet test -c Release --no-build --filter ($replay -join '|') --logger 'trx;LogFileName=replay.trx' --results-directory .artifacts/data-integrity
```

| Operation | Started CET | Elapsed | Exit | Result |
| --- | --- | ---: | ---: | --- |
| Start dedicated MariaDB | 02:41:47 | 10.97 s | 0 | Fresh volume, MariaDB ready. |
| Focused .NET lane | 02:41:58 | 31.07 s | 0 | 23 passed, zero failed or skipped. |
| HTTP observation with database restart | 02:42:29 | 19.29 s | 0 | One lifecycle passed with equal full records. |
| Teardown | 02:42:48 | 1.77 s | 0 | Project resource inventory empty. |
| Start second empty MariaDB volume | 02:43:17 | 8.14 s | 0 | Fresh volume, MariaDB ready. |
| Replay and schema .NET lane | 02:43:25 | 7.86 s | 0 | 12 passed, zero failed or skipped. |
| Final teardown | 02:43:33 | 2.08 s | 0 | Project resource inventory empty and port 3346 free. |

Wall times describe test execution. Other validation lanes were active.
The independent database work took about 2 min 16 s from initial checkout
inspection at 02:41:19 to final resource cleanup at 02:43:35 CET.
Raw output and TRX files stayed in the detached worktree's ignored
`.artifacts/data-integrity` directory. The cleanup scoped removal to the
named test project and verified its labeled containers, volumes and network
were absent.
