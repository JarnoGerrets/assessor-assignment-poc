# Issue #20 validation — 2026-12-18

> Historical record. See the [evidence index](../README.md) for scope and reverification. [Baseline copy](https://github.com/JarnoGerrets/assessor-assignment-poc/blob/20fb6d2369aa18de3f083f29d12e77a2ec39fac5/docs/assessor-listener-integration.md).

Historical import test only. See [phase 3](phase-3.md) for current evidence.

Result: **PASS**. Implemented on `feature/poc-08-assessor-listener`, based on
PR #49 / `feature/poc-06-student-listener` at
`5932cde95e1dfe1e9f328f2fb6ed3b09a40f8ca0`. No dependency on PR #48.
Neither parent branch nor existing development data was changed.

## Automated verification

- `dotnet build --configuration Release`: passed, no errors. The first compilation
  reported the existing xUnit2031 warning in DatasetIntegrityTests; no new warning.
- `dotnet test --configuration Release --no-build`: **104 passed, 0 failed,
  0 skipped**, 3m17s. This includes all 83 baseline tests and 21 new assessor cases.
- New cases cover independent true/false flags, composite pairs, preservation of
  unrelated qualifications/active assignments, all missing-reference combinations,
  cross-topic recovery, restart, duplicate/stale/equal-time conflict handling,
  fixture replay after newer mutations, mandatory fields and employee uniqueness.
- SQLite triggers exercise atomic rollback on processing-metadata failure without
  acknowledgement; lost acknowledgement/redelivery is tested for both event types.
  Both registered handlers also process and replay the full dataset concurrently
  through separate scoped DbContexts against the same temporary SQLite database.
- The existing migrations match the model; no migration or transport-contract
  change was needed. `git diff --check` passed.

## Live conditions

Reused `infrastructure/docker-compose.student-test.yml` with the distinct project
`poc08-assessor-listener-test`, loopback AMQP port 5673 and health port 5301. Used
two fresh SQLite files under ignored `.artifacts/live-assessor/normal/` and
`.artifacts/live-assessor/assessor-first/`. Applied only InitialCreate and
SourceEventInbox using EF CLI 10.0.16. Broker health and API health returned 200.

Ran the actual Release API assembly with both hosted listeners and the actual
StudentPublisher/AssessorPublisher assemblies. No mocks replaced the live broker
or persistence. The configured topics have broker duplicate detection disabled.

1. **Normal order:** published the complete student dataset, observed 900 Applied,
   then published the complete assessor dataset. Published both datasets again.
   A further complete replay verified full settlement after correcting test
   sequencing as described below.
2. **Assessor first:** started from an empty database and empty subscriptions.
   Published 100 assessor events. Observed 25 Applied, 75 Pending, 25 assessors,
   zero assessments and zero qualification rows. Both subscriptions were empty:
   pending events had been durably acknowledged. Stopped/restarted the API with
   the same database and observed the same 75 Pending. Published all 900 student
   events; student-side assessment creation recovered every qualification.
   Published both complete datasets again and waited for full settlement.

## Observed database results

Each final snapshot below had these identical counts, after initial convergence
and after completed replay, for **both** publication orders:

| Record / outcome | Count |
| --- | ---: |
| Educational domains | 5 |
| Students | 250 |
| Assessments | 15 |
| Assessment sessions | 30 |
| Participations | 600 |
| Assessors | 25 |
| Assessor qualifications | 75 |
| Certified AND qualified assessor/assessment pairs | 40 |
| Uncertified assessors | 5 |
| Unqualified pairs | 20 |
| Unique Applied source events | 1000 |
| Source positions | 1000 |
| Pending / Invalid / Conflict / Stale | 0 |
| Duplicate employee numbers / composite pairs | 0 |
| Assignments / audit logs / revisions / outbox messages | 0 |

Full row-content SHA-256 hashes of all 13 source, inbox, position, assignment and
outbox tables were identical across publication orders and completed replays,
including after final shutdown. The aggregate SHA-256 of those table hashes is
`8fb0f230a6126b36c38e4a14a6999bba1388d7aa5a287ef9cedef4316b068ccb`.
SQLite integrity_check returned `ok`; foreign_key_check returned no violations.

An independent Service Bus SDK probe used non-destructive AMQP peeks on **both**
subscriptions and their dead-letter subqueues. Final counts were zero before and
after stopping each accepted scenario, ruling out receiver locks hiding messages.
The assessor-first pending checkpoint also had empty subscriptions while stopped.
API shutdown used Windows CTRL_BREAK_EVENT: exit code 0, 104 ms for the final
normal-order run and 98 ms for the final assessor-first run; no force-kill.

No application processing errors, critical errors or unhandled exceptions appeared
in the accepted API logs. HTTP-only health checks produced the existing HTTPS-port
redirection warning. Only this test project's containers/network were removed;
databases, publisher/API logs, JSON snapshots, broker peeks and comparison scripts
remain locally in `.artifacts/live-assessor/`. Test results are in
`.artifacts/test-results/poc08.trx`.

## Procedure correction and limits

One preliminary assessor-first run was excluded: the second normal replay still
had student messages when the test switched databases. This was caught by the
post-stop broker probe and unexpected pending event types. Its evidence is retained
in `assessor-first-aborted/`. Repeated the complete normal replay, required empty
subscriptions while stopped, then ran assessor-first against another fresh database.
The accepted comparisons above exclude the preliminary run.

Writer coordination is process-local and intended for this single-instance PoC;
future additional instances or HTTP writers need a common concurrency policy.
Source timestamps/fixture versioning retain the parent branch's controlled PoC
assumptions. Fault injection is automated rather than performed against the live
broker. Assignment revalidation remains the documented #41 extension point and is
not implemented here.
