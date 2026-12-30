# Phase 3 – source changes and the assignment database

> Historical record. See the [evidence index](../README.md) for scope and reverification. [Baseline copy](https://github.com/JarnoGerrets/assessor-assignment-poc/blob/20fb6d2369aa18de3f083f29d12e77a2ec39fac5/docs/phase-3.md).

> Historical migration and broker evidence. The current [MariaDB schema](phase-5.md) also stores feedback receipts. Use the [startup guide](https://github.com/JarnoGerrets/assessor-assignment-poc/blob/20fb6d2369aa18de3f083f29d12e77a2ec39fac5/README.md#start-from-powershell) for new runs.

[Issue #72](https://github.com/JarnoGerrets/assessor-assignment-poc/issues/72) completes [#69](https://github.com/JarnoGerrets/assessor-assignment-poc/issues/69) and [#71](https://github.com/JarnoGerrets/assessor-assignment-poc/issues/71) within [PR #70](https://github.com/JarnoGerrets/assessor-assignment-poc/pull/70). See the [diagram and PowerShell startup](https://github.com/JarnoGerrets/assessor-assignment-poc/blob/20fb6d2369aa18de3f083f29d12e77a2ec39fac5/README.md), [targeted mock commands](demo/mutations.md) and [broker test](https://github.com/JarnoGerrets/assessor-assignment-poc/blob/20fb6d2369aa18de3f083f29d12e77a2ec39fac5/docs/service-bus-setup.md).

## Ownership before and after

| Before phase 1 | After phase 3 |
|---|---|
| A fixture replay populated central projections. Local source rows and foreign keys were prerequisites. | Both sources serve current, domain-scoped HTTP facts from their own running processes. Only the mocks reference SimulationData. |
| Source updates replaced local profiles and statuses. Dependency recovery required full envelopes and ordering positions. | Events identify possible impact. Current HTTP facts determine the decision. There is no import, scheduled synchronization, response cache or local fallback. |
| Assignment relationships referenced projected assessors and participations. | GUIDs survive without source rows. Each successful manual or automatic change commits history, revision, audit and one outbound state together. |

StudentPublisher owns domains, students, assessments, sessions and enrolment. AssessorPublisher owns staff, certification and qualification. [The HTTP clients](https://github.com/JarnoGerrets/assessor-assignment-poc/blob/20fb6d2369aa18de3f083f29d12e77a2ec39fac5/docs/source-apis.md) reject incomplete, mismatched and out-of-scope responses. User requests derive the domain from the central demo directory. Session and roster progress are calculated on read. [Phase 2](phase-2.md) describes the bulk request budgets. No user request or open browser is needed to run the optional listeners.

## Incoming messages

The topic-specific listeners share one ServiceBusClient. SourceListener checks schema readiness, uses a scoped context per delivery and sets one concurrent callback per topic with no prefetch or auto-completion. StudentMessageHandler and AssessorMessageHandler validate the version 1 contract via SourceEventReader. SourceMessageHandler separates settlement from [AssignmentRevalidation](../../../src/AssessorAssignment.Infrastructure/Assignments/AssignmentRevalidation.cs).

| Upserted contract | Work after validation |
|---|---|
| DomainUpserted | No assignment rule. [Phase 4](phase-4.md#external-changes) refreshes the affected domain. |
| StudentUpserted | No profile stored or assignment changed. Phase 4 resolves the affected rosters by StudentId. |
| AssessmentUpserted | Definition change only. No automatic termination. |
| AssessmentSessionUpserted | If any assignment is active, read just this session in the configured domains until found. Count active enrolled participants. A changed time, completion or cancellation alone has no approved termination rule. |
| ParticipationUpserted | Filter active relationships by ParticipationId. A confirmed withdrawal ends that attempt. New enrolment, re-enrolment or a changed resit flag cannot create a relationship. |
| AssessorUpserted | Select active relationships for this assessor. Check current certification and exact assessment eligibility in bulk. |
| AssessorQualificationUpserted | Start with the same assessor filter, then restrict to the exact assessment from current participation facts. Check that pair. |

An assessor must be certified and qualified. An explicit false on either required flag proves loss. An absent pair alone, an invisible profile or a missing student does not. Assignment IDs are global within this PoC. Assignments have no stored domain or assessment. For background work the central service checks only unresolved participation IDs via batch lookups in the configured demo domains. Resolved IDs leave the work set. An empty set skips HTTP. No full-source scan or guessed domain is required.

The single-process AssignmentWriteGate covers manual preparation through the last independent row transaction and each revalidation. A notification during bulk work therefore sees committed results. This trades writer throughput for a simple ordering guarantee. Reads remain available. No SQLite transaction spans a source request. Before a change the writer checks the active assignment ID and expected revision inside the transaction. It uses the same termination path and event factory for automatic and manual changes. Audit stores system:source-revalidation, UTC time, the source reason and SourceEventId. Revisions increment once. The outbound envelope carries new EventId, type, schema, timestamp, source and the seven contract fields for participation, student, session, active assignment, assessor, requirement met and revision. The two active IDs become null on termination. No reason, actor or profile is sent.

## Delivery and limits

- SourceEvents previously retained complete envelopes, outcomes and blocked dependencies. SourceEventPositions retained the most recent timestamp and event per projection key. Neither has a remaining role. SourceEventStore, dispatcher, processor, recovery gate, projections, EF mappings and import helpers are removed. There is no replacement inbox or event log table. SourceEventId on a real audit entry links decisions to a trigger. It is not a deduplication key since one event can affect multiple assignments.
- Unordered, repeated and delayed signals recheck current facts. A committed termination no longer matches the active filter. A new assignment is checked against current facts even on a replay. No timestamp or payload flag can override HTTP. Reinstatement requires an explicit new command.
- Complete follows validation and all required commits. Invalid JSON, unsupported type or version and missing required fields go directly to the dead-letter queue. Unresolved references are logged with IDs for review. Outages, ambiguous facts and local write failures leave the affected relationship unchanged. Known rows can commit independently. Retry uses a bounded delay, Abandon and broker redelivery. The configured subscriptions allow five deliveries. Inspect the subscription dead-letter queue after exhaustion, fix the source or contract and reissue a current signal. A lost lock or failed acknowledgement can cause redelivery after commit. No full input body is logged or stored centrally.
- The broker retains unacknowledged deliveries across application restarts subject to lock, TTL and delivery limits. The emulator reconnect test restarts it with empty queues. It provides no evidence of queue durability across emulator resets. Stop publishers first, drain or recover outstanding deliveries, then restart. Signals missed while messaging is disabled or lost during an emulator reset need a fresh trigger. HTTP reads remain current. There is no automatic offline reconciliation.
- There is no distributed snapshot across source services and SQLite. A mutation after an HTTP read can race a commit. Later notifications recheck the active state. For multiple API instances the process gate alone is insufficient. Production would require separate coordination and a durable publisher strategy. The trusted loopback mocks are for synthetic use only.

## Upgrade

1. Stop regular writers and publishers. Drain both subscriptions and inspect dead letters. Preserve any unresolved keys for targeted reissue against current HTTP state. Stop the old API. Make a consistent SQLite backup using the SQLite backup API or a cold copy after checkpointing and closing every connection. Verify the backup with integrity_check and foreign_key_check. Keep it separate from the upgrade candidate. Never test on the only copy.
2. On the copy check __EFMigrationsHistory. If SourceEvents exists, inspect the following metadata before upgrading.

```sql
SELECT EventId, EventType, EntityId, Outcome, Reason
FROM SourceEvents
WHERE Outcome NOT IN ('Applied', 'Stale');
```

3. Review Invalid and Conflict outcomes and their dead letters. Pending messages were already acknowledged under the old protocol. Resolve dependencies using the previous release on an isolated copy, record affected keys for a fresh source notification and verify the outcome before proceeding. If resolution is impossible, keep the old database and investigate. Do not clear the inbox or manufacture source rows. Repeat the check. The new migration blocks Pending and unknown outcomes with a named SQLite CHECK before its first drop.
4. Use the README window 3 command with the **candidate copy** as $db, messaging disabled and the Development profile. The historical EF chain remains intact. ExternalAssignmentReferences removes the external FKs first. The new 20261222222500_RemoveSourceProjections drops SourceEventPositions and SourceEvents, then AssessorQualifications and Participations, AssessmentSessions, Students, Assessors, Assessments and EducationalDomains. Children precede parents. The four application tables need no rebuild in this step.
5. Check migrations, row contents, the five explicit application indexes, the unique active filter, audit FK and integrity before switching connection strings. Enable listeners on only one instance, reissue any reviewed changes and verify their effects. Keep the backup until acceptance under local retention policy. The migration is forward only. Down deliberately refuses to imply that deleted source data can be recovered. Restore the matching old release and backup for rollback, accounting for writes since the backup. A failure during an earlier migration may leave earlier completed steps in place. Check migration history before retrying.

## Measured validation

The clean phase 2 build at 716e991 ran 223 .NET tests. After the change 216 passed with zero skips. The old 30 StudentTests and 21 AssessorTests covered projection upserts, dependency recovery, position collisions and inbox persistence as well as settlement. QueryTests lost the obsolete participation-to-student FK test. FirstAssignmentTests now checks the same API workflow without corrupting removed projections. Mutable test rows remain confined to the HTTP double. Replacements comprise 36 event cases, three listener cases and six new migration cases. The live test covers both actual subscriptions and the full replay.

All 14 persistence cases passed. The test matrix included a fresh file, populated InitialCreate and SourceEventInbox files, populated and empty ExternalAssignmentReferences projections, and IDs without any source row. Whole business rows matched including historical and current assignments, times and offsets, two audits, revision 2 and published and pending outbox messages. Integrity and FK checks, model parity, concurrency token, indexes, duplicate-active rejection and re-assignment passed. Pending work blocked the upgrade. A missing table forced failure midway and earlier drops rolled back. Downgrade was refused. All migration trials used disposable files.

Release build passed with the existing xUnit2031 warning. The setup script, both Compose definitions, 34 Node tests, three headless Chromium suites, 62 JSON files, 54 HTTP exchanges and four typed contract tests passed. Browser checks use examples and controlled transports. The .NET suite uses both Kestrel sources and controlled HTTP responses, including 300 successful rows in two requests, no transaction during HTTP, concurrent manual changes, withdrawal during preparation, failed outbox writes, interrupted multi-row revalidation and lost completion after commit.

| Live scenario | Observed result |
|---|---|
| 1. No import | Three assignments, including a two-row bulk request, and the same progress after API restart. |
| 2. Withdrawal | The listener independently closed one of three active relationships. The other two remained active. |
| 3. Re-enrolment | No automatic revival. An explicit new assignment succeeded at revision 3. |
| 4. Revocation | One pair affected two assignments. The other assessor remained active. Restoration did not reopen history. After a clean emulator restart, certification loss ended the remaining relationship and restoration left it ended. |
| 5. Duplicate and delayed | The same old withdrawal was delivered twice after re-enrolment and reassignment. Current HTTP enrolment won. |
| 6. Outage | A loopback proxy returned 503 while the real student host changed state and published. One failed delivery attempt left data unchanged. Redelivery after recovery closed one relationship. Repeated publication caused no second change. |
| 7. Full replay | 900 and 100 additional events. All business rows compared equal before and after replay. No profile markers or unexpected tables. Both subscriptions and dead-letter queues were empty. |
| 8. Separate HTTP-only run | 29/29 valid after restart, seven historical relationships. Mixed batch of 300 used two calls, with 27 processed, one unchanged and 272 rejected. Targeted retry, duplicate handling, three foreign-domain 404s and exact outbound shape passed. |

The broker run completed 907 student and 104 assessor messages, with one additional failed attempt across the two topics. Six creations and five automatic terminations produced 11 audit entries and 11 pending outbox records. The terminations comprised two withdrawals, two qualification losses and one certification loss. Final revisions were 2, 3 and 6. The separate HTTP run produced 32 creations, three replacements, one correction and three manual terminations.

| Table | Stored data and necessity | Broker | HTTP only | Retention |
|---|---|---:|---:|---|
| Assignments | IDs, actors, start, end and reason for active and historical relationships | 6 (1 active) | 36 (29 active) | Keep history for audit |
| AssignmentRevisions | Latest concurrency token per participation | 3 | 29 | Retain across termination to reject stale commands |
| AssignmentAuditLogs | One decision per change, linked assignment, actor, time, reason and optional trigger ID | 11 | 39 | Retain with history |
| OutboxMessages | Event ID, participation, revision, final state payload and publication metadata for reliable handoff | 11 | 39 | Keep pending work. Define post-confirmation cleanup with #36 and #38 |
| __EFMigrationsHistory | Applied schema versions | 4 | 4 | EF managed, database lifetime |
| __EFMigrationsLock | Temporary SQLite migration exclusion | 0 | 0 | EF releases after migration |

## Integration boundaries

- #40 covers the [six repeatable source actions](demo/mutations.md), unknown ID rejection, stable fixture replay, fresh IDs and restoring the original state. #41 covers targeted closure, review of unknown facts, independent attempts, history, system audit, recalculated progress and queuing the final state. Actual delivery depends on #36. Neither backlog issue was closed.
- Before injection the real AssessmentConsumer had received zero messages. The isolated test probe sent the 11 persisted payloads to assignment-events. Normal mode processed 11 and retained one active state. The probe received 11 successful correlated replies on assignment-feedback. All 11 central records remained pending. Automatic dispatch and retries (#36), the complete Failure/Silent and ordering matrix (#37), and central feedback correlation and controlled recovery (#38) remain separate work.
- Integrate #65, #67 and #68 after #70. Their branches were not modified. Keep domain checks, bulk lookups, hidden profile handling and revision checks. Live history routes remain separate.
- A future SignalR change can notify after a validated source signal even with no matches, after a successful writer commit including automatic terminations, and after a committed transfer status change. Scope notifications by authorized domain, send minimal identifiers, reread over HTTP, handle reconnection and sleep and preserve selection. No hub, browser polling or refresh was added.

## Repeat the checks

```powershell
dotnet build -c Release
dotnet test -c Release --no-build
node --test tests/frontend/*.test.mjs
.\tools\Validate-HttpContract.ps1
python tools/validate_phase2.py
python tools/preview_frontend.py
```

With the preview running, in another shell run the following. Use an installed Chromium browser as described in the [frontend guide](https://github.com/JarnoGerrets/assessor-assignment-poc/blob/20fb6d2369aa18de3f083f29d12e77a2ec39fac5/docs/frontend.md). Follow [isolated acceptance](https://github.com/JarnoGerrets/assessor-assignment-poc/blob/20fb6d2369aa18de3f083f29d12e77a2ec39fac5/docs/service-bus-setup.md) for the broker run.

```powershell
node tools/validate_frontend_browser.mjs
node tools/validate_assignment_browser.mjs
node tools/validate_results_browser.mjs
```
