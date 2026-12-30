# D06 · Assignment exchange on the local Service Bus

> Historical record. See the [evidence index](../../README.md) for scope and reverification. [Baseline copy](https://github.com/JarnoGerrets/assessor-assignment-poc/blob/20fb6d2369aa18de3f083f29d12e77a2ec39fac5/docs/demo/exchange.md).

An employee saves an assignment once. The result screen separates the local decision from delivery to the assessment application. This walkthrough follows one student across two assessments, shows how to recover a missing reply, and verifies that a source change ends only the affected relationship.

## What to show

Use Demo Technology, Assessor 001 (EMP-0001) and the [synthetic data](../../../../mocks/SimulationData). Keep the result in one window and **Details** for the same participation in a second window. The details window updates through SignalR without manual refresh.

| Step | Action | Expected outcome | Observed in both runs |
|---|---|---|---|
| A | Assign STU-0002 on ASM-002 in Normal | Both screens show **Bevestigd** | Revision 1, active in both systems, one successful receipt |
| B | Assign the same student's ASM-001 resit in Failure | Local success and **Verwerking mislukt** | Revision 1 retained, negative receipt, no consumer assignment for the resit. Retry in Normal processed it once and confirmed it |
| C | Assign STU-0003 on ASM-002 in Silent | **Bevestiging uitgebleven** and recovery available | Consumer already active at revision 1. Zero receipts before retry. Normal ignored the duplicate and sent a positive reply |
| D | Withdraw STU-0002 from the resit | Only the resit ends | Revision 2, **Uitgetekend**, no active assessor, termination confirmed. Re-enrolment left revision 2 closed |
| E | Explicitly assign that resit again, then revoke EMP-0001 × ASM-001 | Keep both ASM-002 relationships | New assignment at revision 3, confirmed end at 4. Restoring the qualification left revision 4 closed |

**Failure** gives evidence of rejection. **Silent** means the central API has no reply by the deadline. The consumer's actual state in C shows why creating a new assignment would be inappropriate. In both cases choose **Opnieuw aanbieden** after returning to Normal.

[Confirmed result](../../screenshots/exchange/A.png) · [Confirmed details](../../screenshots/exchange/A-details.png) · [Rejection](../../screenshots/exchange/B.png) · [Recovered rejection](../../screenshots/exchange/B-recovered.png) · [Missing reply](../../screenshots/exchange/C.png) · [Recovered duplicate](../../screenshots/exchange/C-recovered.png) · [Withdrawal](../../screenshots/exchange/D.png) · [Qualification revoked](../../screenshots/exchange/E.png)

## Message flow

```mermaid
sequenceDiagram
    actor UI as Chromium S03/S04/S06/S08
    participant API as Central API
    participant DB as MariaDB
    participant Bus as Service Bus Emulator
    participant C as AssessmentConsumer
    participant Source as StudentPublisher or AssessorPublisher
    alt Manual decision
        UI->>API: Confirm assignment in S04
    else Source mutation
        Source->>Bus: student-events or assessor-events
        Bus->>API: Source notification
        API->>Source: Read current scoped facts
    end
    API->>DB: Commit relationship, revision, audit and outbox together
    API-->>UI: Local result or SignalR change
    API->>Bus: Outbox sends AssignmentStateChanged
    Bus->>C: assignment-events / assessment-consumer
    alt Normal or Failure
        C->>Bus: AssignmentProcessingResult with original event ID
        Bus->>API: assignment-feedback / assignment-service
        API->>DB: Record receipt and update transfer
    else Silent
        C->>C: Apply once without replying
        API->>API: Observe deadline after publication
    end
    API-->>UI: SignalR Changed
    UI->>API: Read current scoped roster
    opt Controlled recovery after switching to Normal
        UI->>API: Retry original event and expected revision
        API->>Bus: Republish the same envelope
        Bus->>C: Same participation and revision
        C->>Bus: Confirm processing or ignored duplicate
        Bus->>API: Successful feedback
        API-->>UI: SignalR change and roster refresh
    end
```

## Acceptance and scope

The [repository requirement matrix](https://github.com/JarnoGerrets/assessor-assignment-poc/blob/20fb6d2369aa18de3f083f29d12e77a2ec39fac5/docs/http-api.md) supplies the following links. The demonstration exercises the listed aspects of each requirement.

| Requirement | Evidence |
|---|---|
| FO-AC03 | D and E end the exact resit with a reason. The original assignment remains in history |
| FO-AC05 | A–E distinguish local commit, publication, consumer state and correlated feedback |
| FO-AC06 | B and C preserve identity on replay. D and E reread eligibility and preserve unaffected rows |
| FO-AC08 | D and E preserve both ended records with separate audit entries, system actor, time, reason and source EventId |

[First assignment](first-run.md) covers POC-16. The [publisher](../assignment-publisher.md), [consumer tests](../../../../tests/AssessorAssignment.Tests/Consumer/ConsumerStateTests.cs), [feedback](../assignment-feedback.md), [transfer UI](../transfer-feedback-ui.md) and [mutations](mutations.md) cover POC-24 through POC-28. [Source revalidation tests](../../../../tests/AssessorAssignment.Tests/Api/AssignmentTests.Events.cs) cover POC-29. [ExchangeTests](../../../../tests/AssessorAssignment.Tests/Messaging/ExchangeTests.cs) joins the persisted payload, consumer decision and feedback handler under controlled conditions in CI. The [browser scenario](../../../../tools/live_exchange.mjs) uses the real local broker, HTTP hosts, consumer and two independent Chromium contexts. It has no intercepted HTTP responses or injected events.

## Reproduce both runs

The measured application and test code is commit `a9a5e2f7a66dd072c5e90c1f0d7e5b0bee820ab8` from the branch based on main `28a884c`. Subsequent documentation includes the evidence. Run from the repository root in a fresh PowerShell session with Docker Desktop running Linux containers. The local run used .NET SDK 10.0.405, Python 3.13.9, Node 24.14.1, Playwright Core 1.58.2, Chromium 160.0.8195.44, Docker Engine 29.10.1, Compose 5.8.1 and MariaDB 11.4.10. Emulator and SQL Server 2022 image IDs started with `5a96d893b245` and `aa8b3d8c1fcf`. The Compose tags can change.

Review the [Microsoft emulator prerequisites](https://github.com/JarnoGerrets/assessor-assignment-poc/blob/20fb6d2369aa18de3f083f29d12e77a2ec39fac5/docs/service-bus-setup.md#isolated-acceptance-run) before starting. Use unused project names, ports 3333, 5673 and 5301, an empty broker and no other consumers on these ports. Use installed Chrome or Edge, or set `CHROME_PATH`. Generate temporary passwords in the current shell. The broker helper uses only the emulator endpoint.

```powershell
$ErrorActionPreference = 'Stop'
docker compose ls -a
$env:COMPOSE_PROJECT_NAME = 'poc33-db'
$env:ASSIGNMENT_TEST_PORT = '3333'
$env:ASSIGNMENT_TEST_PASSWORD = [guid]::NewGuid().ToString('N')
$env:POC06_SQL_PASSWORD = 'Poc33!' + [guid]::NewGuid().ToString('N')
docker compose -f infrastructure/docker-compose.mariadb-test.yml up -d --wait
docker compose -p poc33-bus -f infrastructure/docker-compose.student-test.yml up -d
dotnet build AssessorAssignment.sln -c Release
if ($LASTEXITCODE) { throw 'Build failed' }
npm.cmd ci --prefix tools --ignore-scripts --no-audit --no-fund
$until = (Get-Date).AddSeconds(120)
do {
    try { $health = Invoke-RestMethod http://127.0.0.1:5301/health -TimeoutSec 3 }
    catch { $health = $null }
    if ($health.status -eq 'healthy') { break }
    Start-Sleep -Seconds 2
} while ((Get-Date) -lt $until)
if ($health.status -ne 'healthy') { throw 'Emulator unavailable' }
python -u tools/validate_exchange.py
if ($LASTEXITCODE) { throw 'D06 failed' }
Get-Content .artifacts/live/exchange-runs.json -Raw
```

[The runner](../../../../tools/validate_exchange.py) checks for an empty broker before the first run and after each run with [BusProbe](../../../../tools/BusProbe.cs). It starts fresh hosts and creates and drops a separate schema on each pass. The second pass starts with revision zero, original source facts, no consumer activity and no local assignments. It checks equivalent outcomes and disjoint transaction IDs. Screenshots from the last pass are under `.artifacts/live/exchange-*.png`.

The harness passes `--AssignmentFeedback:TimeoutSeconds=4` through `central(true, 4)`, following [#88](https://github.com/JarnoGerrets/assessor-assignment-poc/pull/88). It verifies that the unconfirmed timestamp is exactly 4,000 ms after the stored publication time. The existing browser limit is 20 seconds. The API default remains 60 seconds. Regular live tests keep their 600-second default and their separate eight-second case.

## Present the demo manually

Use the running disposable Compose projects after the automated hosts have stopped. Reserve ports 5140, 5163, 5181 and 5182. Keep the original setup shell for the API. In that shell and each of three new repository-root PowerShell windows, load the test broker setting from the existing helper.

```powershell
$env:SERVICE_BUS_CONNECTION_STRING = python -c "import sys; sys.path.insert(0,'tools'); from validate_events import BUS; print(BUS)"
if ($LASTEXITCODE) { throw 'Broker setting unavailable' }
```

Run one of the following commands in each new window.

```powershell
# Window 2
dotnet run -c Release --no-build --project mocks/StudentPublisher --no-launch-profile -- serve --urls=http://127.0.0.1:5181
# Window 3
dotnet run -c Release --no-build --project mocks/AssessorPublisher --no-launch-profile -- serve --urls=http://127.0.0.1:5182
# Window 4
dotnet run -c Release --no-build --project mocks/AssessmentConsumer --launch-profile http
```

In the original shell use a fresh schema. Keep it for the entire presentation.

```powershell
$schema = python tools/test_database.py create
if ($LASTEXITCODE -or $schema -notmatch '^poc_test_[0-9a-f]{32}$') { throw 'Schema creation failed' }
$env:ConnectionStrings__DefaultConnection = python -c "import sys; sys.path.insert(0,'tools'); from test_database import connection; print(connection(sys.argv[1]))" $schema
if ($LASTEXITCODE) { throw 'Database setting unavailable' }
dotnet run -c Release --no-build --project src/AssessorAssignment.Api --launch-profile http -- --AssignmentFeedback:TimeoutSeconds=4
```

In a fifth shell define the controls. Run `Show-ExchangeState` after each decision. Inspect the event ID, revision and status of the latest activity. In the API console wait for `Completed <topic> message <eventId>` matching each source POST before continuing. An immediate reversal could make the listener read the restored facts.

```powershell
$consumer = 'http://localhost:5163/api'
$resit = '3aab019d-61a0-d17b-28e3-996e779fb2da'
$employee = '72b0aaa0-c725-e98e-7994-baa900ff8162'
$assessment = 'da57e677-3f09-6d36-1a16-a025c1a3eb45'
$enrollment = "http://127.0.0.1:5181/simulation/participations/$resit/enrollment"
$qualification = "http://127.0.0.1:5182/simulation/assessors/$employee/qualifications/$assessment"
function Set-ExchangeMode($Mode) {
    Invoke-RestMethod "$consumer/mode/$Mode" -Method Post
}
function Set-ExchangeFlag($Uri, [bool]$Enabled) {
    $body = @{ enabled = $Enabled } | ConvertTo-Json
    Invoke-RestMethod $Uri -Method Post -ContentType application/json -Body $body
}
function Show-ExchangeState {
    $state = Invoke-RestMethod "$consumer/state"
    $state | Select-Object mode,received,processed,failed,ignored,activeAssignments
    $state.activity | Format-Table eventId,participationId,revision,status
    $state.assignments | Format-List
}
Show-ExchangeState
```

Start with zero received messages. Open [Toetsmomenten](http://localhost:5140/#toetsmomenten) twice. Use **Demo Technology** in both windows. For each new assignment open the same moment in both windows, select **Details** for the target in the second, then check the student's row in the first. Click **Toewijzen**, select **Assessor 001** and confirm. Leave S08 open until the expected external status appears. Check S06 and the consumer before the next action.

1. **A** · Run `Set-ExchangeMode Normal`. Assign STU-0002 on ASM-002, Database Design, 15 December 2026 at 10:00. Keep this control relationship for the remainder of the demo.
2. **B** · Run `Set-ExchangeMode Failure`. Assign STU-0002 on the ASM-001 Java Programming resit of 4 January 2027 at 10:00. Check the local success, the negative status and the missing consumer row. Run `Set-ExchangeMode Normal`, click **Opnieuw aanbieden** in S08 and confirm. Check **Bevestigd** in both windows.
3. **C** · Run `Set-ExchangeMode Silent`. Assign STU-0003 on the same ASM-002 moment as A. After the deadline inspect the active consumer assignment. Switch back with `Set-ExchangeMode Normal` and repeat the recovery action. The ignored counter increases while the processed count stays constant.
4. **D** · Reopen STU-0002's ASM-001 resit in **Details**. Run `Set-ExchangeFlag $enrollment $false`. Expand **Toewijzingshistorie** and **Wijzigingsoverzicht**. Check **Participation withdrawn** and the confirmed transfer of the ended state. Run `Set-ExchangeFlag $enrollment $true`. Verify that the student is enrolled again without an active assessor.
5. **E** · Create a fresh assignment for that resit and wait for confirmation. Run `Set-ExchangeFlag $qualification $false`. Check **Assessment qualification revoked** in the audit. Both ASM-002 assignments must still be active. Run `Set-ExchangeFlag $qualification $true` and verify that the resit remains unassigned.

### Fictitious keys

| Case | ParticipationId | SessionId | AssessmentId |
|---|---|---|---|
| A | `898fb7cc-de2e-fa9b-a537-eadb13e93cd3` | `237d0400-a552-528f-c5c3-b0015773b838` | `20a56a22-9105-ff63-e556-241ad95daf46` |
| B, D, E | `3aab019d-61a0-d17b-28e3-996e779fb2da` | `a84bdec6-4d71-0327-872f-1dfbfdd0fe4e` | `da57e677-3f09-6d36-1a16-a025c1a3eb45` |
| C | `18f27933-f57a-c7d2-3120-cac3d1082eeb` | Same as A | Same as A |

EMP-0001 has AssessorId `72b0aaa0-c725-e98e-7994-baa900ff8162`. The [two run records](exchange-runs.json) list every assignment, audit, outgoing event, source change, feedback ID and the synthetic student keys. The assessment comes from the source session. A termination envelope carries the participation and revision with null active assignment and assessor IDs. The audit links the original assignment to the source change.

## Results from 24 December 2026

Both passes reached the same business outcome with distinct generated IDs. The source returned an event ID for each of the four flag changes. The test matched it with the central listener completion and checked the two termination audits against their triggering events. Both records identify `system:source-revalidation` and preserve the original assignment. Re-enrolment and restored qualification left the SQL and consumer snapshots unchanged.

| Final check | Run 1 | Run 2 |
|---|---:|---:|
| Relationships, active / ended | 2 / 2 | 2 / 2 |
| Revisions for the control, silent case and resit | 1, 1, 4 | 1, 1, 4 |
| Audit entries / distinct outbox events | 6 / 6 | 6 / 6 |
| Deliveries / functional applications | 8 / 6 | 8 / 6 |
| Rejections / ignored duplicates | 1 / 1 | 1 / 1 |
| Feedback receipts, succeeded / failed | 6 / 1 | 6 / 1 |
| Final confirmed outbox rows | 6 | 6 |
| Outstanding / dead-lettered messages | 0 / 0 | 0 / 0 |

The broker topology has four subscriptions and no standalone queues. The probe checked `assignment-service` on `student-events`, `assessor-events` and `assignment-feedback`, plus `assessment-consumer` on `assignment-events`, including all four dead-letter queues.

### Local timing

Each cell gives **run 1 / run 2** in milliseconds since the outbox creation timestamp, or the retry timestamp for recovery. The creation timestamp belongs to the local transaction. It precedes the final commit acknowledgement. Publication is the recorded acknowledgement, which can arrive after consumer handling. Handling uses the consumer activity entry, receipt uses MariaDB, and visibility uses the first completed Playwright check of both screens for assignments or S06 for terminations. These measurements include local scheduling and browser overhead.

| Operation | Publication | Handled | Feedback received | Visible |
|---|---:|---:|---:|---:|
| A | 532 / 420 | 765 / 468 | 949 / 632 | 2149 / 1685 |
| B | 37 / 34 | 52 / 56 | 95 / 98 | 1353 / 1364 |
| B-recovered | 28 / 42 | 46 / 57 | 78 / 93 | 1329 / 1315 |
| C | 37 / 26 | 53 / 44 | — / — | 5474 / 4962 |
| C-recovered | 30 / 24 | 43 / 34 | 72 / 70 | 1322 / 1310 |
| D | 46 / 46 | 63 / 67 | 92 / 108 | 1428 / 1430 |
| E-start | 35 / 32 | 47 / 42 | 83 / 66 | 1360 / 1369 |
| E | 47 / 27 | 65 / 37 | 107 / 66 | 1440 / 1384 |

Technical retries reused the original event, payload, assignment, revision and audit. Failure produced a negative receipt followed by a positive one. Silent produced only the final positive receipt. The four-second deadline runs from publication. Display follows the live notification and scoped read.

## Recovery and limits

Keep the same schema during a demonstration. If delivery stalls, check emulator health and the four hosts before retrying. Publication failures follow the [publisher schedule](../assignment-publisher.md). A rejected or unconfirmed current revision supports [controlled retry](../assignment-feedback.md). Reuse the offered retry action. If a newer revision has superseded the result, return to the current participation. The version 1 contract has no separate attempt ID. A late reply can overlap a retry.

The consumer and both sources hold state in memory. Restarting the consumer loses its duplicate protection. Restarting a source resets its fixture. Preserve the running hosts between the steps. This experiment assumes one central API, a local emulator, selectable demo identities and synthetic records. It makes no production latency or exactly-once transport guarantee.

Stop only the manual hosts with Ctrl+C. Inspect the broker after the listeners stop. Run the schema command only for the manual schema created in this shell. The automated test drops its own schemas. The final commands remove the disposable demonstration projects and their volumes. To start over, repeat the setup with new empty projects.

```powershell
dotnet run --file tools/BusProbe.cs -- check
if ($LASTEXITCODE) { throw 'Inspect remaining messages before cleanup' }
if ($schema -match '^poc_test_[0-9a-f]{32}$') {
    python tools/test_database.py drop $schema
    Remove-Item Env:ConnectionStrings__DefaultConnection
}
docker compose -p poc33-bus -f infrastructure/docker-compose.student-test.yml down -v
docker compose -p poc33-db -f infrastructure/docker-compose.mariadb-test.yml down -v
```
