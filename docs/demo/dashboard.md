# S01 dashboard · POC-37

## Try the screen

1. Start the [live application](../../README.md) and open the root URL as Demo Technology. Alternatively run `python tools/preview_frontend.py` from the repository root and visit [the example adapter](http://127.0.0.1:8765/?adapter=examples). The latter shows **Demodatum** from the scenario clock. Its initial Technology totals are 4, 5, 29 and 3. They include the existing DEMO-BULK group. The [contract example](../examples/dashboard-response.json) describes a separate post-bulk snapshot.
2. Follow **Nog toe te wijzen**. With the original Technology sources and an empty database, check the four cards in order (6 / 0 / 85 / 5). S02 lists five scheduled sessions with 85 open participations in total. Combine **Selectie** with a code or name and assignment status, open a row and use Back. **Wissen** removes all three filters. Changing user clears them too.
3. Assign one enrolled participant without an assignment in S03. Return to Dashboard. For the standard dataset active rises to 1 and missing falls to 84. Terminate it and check the reverse. Example commands change the same in-memory state as S02/S03. A reload resets that simulation. Only Technology and Business have example data.
4. Open **Aandachtspunten** for the separate reasons per session. In the standard dataset, verify five distinct scheduled sessions. Use **Wissen** to see all six, including the completed first ASM-001. Its progress remains 0 of 29 and new assignments are blocked. A fully assigned session may still have a transfer problem. **Volledig toegewezen** only describes the assignments. It grants no release permission.
5. Follow a forthcoming row directly to its S03 participation list or **Alle toetsmomenten** to unfiltered S02. With live messaging, leave S01 open while making a change in a second window. Compare another domain in a third window.

## What the cards count

The server resolves `X-Demo-User-Id` to a domain. `GET /api/dashboard` accepts no query parameters. The [HTTP contract](../http-api.md) preserves progress for every status. Workload uses the session status. Only the forthcoming list also tests the date.

| Card | Unit and calculation | S02 query |
|---|---|---|
| Toetsmomenten | `sessionCount` counts all scoped sessions, including empty ones | No selection |
| Actieve toewijzingen | `activeAssignmentCount` counts local relationships without an end time. This includes invalid relationships and withdrawals still awaiting termination | `selection=active` |
| Nog toe te wijzen | `missingAssignmentCount` sums enrolled participations minus valid assignments for sessions with status `scheduled`, including submissions. An invalid assignment leaves a gap. Withdrawals contribute zero | `selection=missing` |
| Aandachtspunten | `attentionSessionCount` counts distinct sessions with one or more reasons below | `selection=attention` |

`validAssignmentCount` counts active relationships for enrolled participations with a certified assessor qualified for that exact assessment. Cards two and three count individual records. Each matching session appears just once in S02. The dashboard and filtered lists share [DashboardSession](../../src/AssessorAssignment.Api/Responses/DashboardResponse.cs).

Only the attention selection includes `attentionReasons`. A known gap gives `missing` only on a scheduled session. Gaps on completed and cancelled sessions affect neither the workload nor the attention count. All statuses can independently flag incomplete facts (`unavailable`), invalid active relationships (`invalid`), failed publication or processing (`failed`) and expired feedback waits (`unconfirmed`). An empty session alone contributes nothing. [TransferObservation](../../src/AssessorAssignment.Infrastructure/Queries/Models/TransferObservation.cs) supplies the status calculation for both S01 and TransferMapper. Only the outbox record matching the current participation revision qualifies, including a termination. Older failures, pending publication and feedback still within the waiting period do not count. A confirmation clears the transfer reason. The session disappears from the attention list as soon as its last reason clears. A domain with only completed sessions and no independent problems shows zero workload and zero attention, even with partial progress.

An incomplete session makes the aggregate valid count null. Only incomplete scheduled sessions make workload unknown. A completed or cancelled session cannot contribute work even when its progress is unknown. Its `unavailable` reason still counts once. Known totals remain visible. **Niet beschikbaar** prevents a misleading drill-down from an unknown total. A complete empty domain returns zeroes. A failed required HTTP call takes the existing source error path (502, 503 or 504). The screen distinguishes a source error from a central API failure, hides diagnostics and offers retry.

## Reading and refreshing

- [SessionQueries](../../src/AssessorAssignment.Infrastructure/Queries/SessionQueries.cs) reads scoped sessions with enrolled participation IDs in one Student call. Two projected MariaDB SELECTs share a transaction for a nonempty dashboard. They read active ID pairs and potential current transfer problems, excluding payloads and error text. HTTP calls run outside that transaction. The GET performs no writes or reassessments.
- A single optional scoped Student `session-links/lookup` resolves outstanding keys outside the enrolled lists. This covers withdrawals and failed terminations. Only links to the user's sessions contribute. One Assessor `qualifications/lookup` covers distinct incumbent/assessment pairs when needed. No profiles, source cache, new source routes or schema changes are required.
- One server UTC `asOf` controls feedback expiry and forthcoming sessions. Take at most three complete sessions with status `scheduled` strictly after that time, ordered by `startsAt` for scheduled tests or `deadline` for submissions, then by SessionId. Display Europe/Amsterdam time and S02/S03 progress. A one-shot timer reads again at the first expiry. Long waits are split locally. Historical examples stay on their visible simulation clock.
- S01 uses the [existing domain group](../phase-4.md). Session, participation and assignment changes invalidate S01. Roster-only changes have no effect. Eligibility changes affecting incumbents already produce relevant reassessment or assignment hints. Feedback, deadline and recovery hints include the participation even after termination. No extra hub connection is needed.
- S01 waits up to 800 ms for the initial Ready message before its first read. A failed connection releases the read immediately. A later Ready triggers catch-up if the read already started. Repeated S01 change hints share a queue with a three-second minimum interval, one read running and at most one waiting. An earlier 300-row trial produced 11 reads for 11 hints. The queue retains the existing shorter delay for other screens, reconnect and tab return. Hidden tabs resume on visibility. User switches cancel pending work and discard late responses. There is no periodic poll.

## Repeat the live browser test

Use .NET 10, Python 3, Node 24, Chrome or Edge and Docker Compose. Use a fresh PowerShell session, unused project names and free ports 3331, 5673 and 5301. The emulator Compose file accepts the Microsoft EULAs. Run it only if you agree. Start with empty subscriptions. Run from the repository root.

```powershell
$env:COMPOSE_PROJECT_NAME = 'poc31-test'
$env:ASSIGNMENT_TEST_PORT = '3331'
$env:ASSIGNMENT_TEST_PASSWORD = [guid]::NewGuid().ToString('N')
$env:POC06_SQL_PASSWORD = 'Ab!9' + $env:ASSIGNMENT_TEST_PASSWORD
docker compose -f infrastructure/docker-compose.mariadb-test.yml up -d --wait
docker compose -p poc31-bus -f infrastructure/docker-compose.student-test.yml up -d
dotnet build -c Release
npm.cmd install --prefix .artifacts/live-tools --ignore-scripts --no-audit --no-fund playwright-core@1.58.2
Invoke-RestMethod http://127.0.0.1:5301/health
```

Once the health endpoint reports healthy, run these commands sequentially.

```powershell
node tools/validate_live_browser.mjs --dashboard-standard
node tools/validate_live_browser.mjs --dashboard
```

The standard run uses the existing `tools/BusProbe.cs` through the .NET SDK. The [scenario](../../tools/validate_dashboard_browser.mjs) starts the hosts, creates a disposable schema and writes screenshots under `.artifacts/dashboard`. To remove only the two disposable projects and their volumes after testing, run the following in the same shell.

```powershell
docker compose -p poc31-bus -f infrastructure/docker-compose.student-test.yml down -v
docker compose -p poc31-test -f infrastructure/docker-compose.mariadb-test.yml down -v
```

## POC-37 live checks · 28 December 2026

Both runs used the central API, a fresh MariaDB schema, both HTTP publishers, the isolated Service Bus emulator and AssessmentConsumer. The standard run passed the original rosters through unchanged. Technology has three assessments with 29 + 9 enrolled each. The first ASM-001 session is complete with 0 of 29 assigned. This leaves 114 − 29 = **85** open participations.

| Technology | Sessions | Active | Previous workload | Current workload | Attention |
|---|---:|---:|---:|---:|---:|
| Standard | 6 | 0 | 114 | 85 | 5 |
| One valid assignment | 6 | 1 | 113 | 84 | 5 |
| After termination | 6 | 0 | 114 | 85 | 5 |
| Separate bulk fixture before assignment | 6 | 0 | 385 | 356 | 5 |
| 300 confirmed | 6 | 300 | 85 | 56 | 4 |
| 15 more, after transfer recovery | 6 | 315 | 70 | 41 | 3 |

For the first three rows the historical gap stayed at 29. The separate bulk run replaced one **scheduled** roster of 29 with 300 synthetic participants, giving 85 − 29 + 300 = 356. After the bulk POST both filters returned the same four scheduled sessions. After 14 further assignments, 42 participations still needed a valid assignment. The next assignment completed a roster but its transfer failed, leaving 41 open participations and four attention rows. A silent retry reduced attention to three, expiry raised it to four and confirmation restored three. Business stayed at 6 / 0 / 114 / 6 because all six sessions were scheduled.

| Measurement | Observed after the attention correction |
|---|---|
| Startup | 1,351 ms to cards. Users and two dashboard GETs, 2 Student calls, 0 Assessor calls, 4 dashboard SELECTs |
| Bulk submit | 1 POST, 7,771 ms to response, 8,080 ms to updated cards, 29,138 ms to all 300 confirmations |
| Submit through 3.6 s after feedback | Dashboard A received 11 Changed frames and made 9 dashboard GETs. Operator B received 11 and made 6 GETs. Business C received 0 and made 0 |
| Same window across hosts | 44 Student calls, 16 Assessor calls, 18 tagged dashboard SELECTs |
| One dashboard GET with 300 active | 1 Student call, 1 Assessor call, 2 SELECTs |

The full window includes command processing, feedback and grouped refreshes in both Technology browsers. The 18 tagged SELECTs correspond to nine dashboard reads. The separate read matched the single-read reference. Frame grouping and elapsed times vary with local load. This run overlapped the .NET suite.

The standard run also checked withdrawal, re-enrolment, tab return, replacement after failed processing and loss of qualification. StudentPublisher has no status mutation route. For the final checks only, the proxy changed a session's returned status and the existing BusProbe sent matching `AssessmentSessionUpserted` events. Completion, reopening and cancellation updated both open filters to four, five and four rows. After reopening again, a failed transfer kept the session visible in **Aandachtspunten** when it closed at 1 of 29. Confirming the retry removed that row automatically while preserving the original progress. Removing the scheduled time then exercised the unavailable state and its disabled workload link.

### Screen checks

| Screen | Capture |
|---|---|
| S01 standard | [1366 × 768](../images/poc37-standard-1366.png) |
| Five planned sessions including submissions | [1366 × 768](../images/poc37-missing-1366.png) |
| Five scheduled attention rows | [1920 × 1080](../images/poc37-attention-1920.png) |
| Two reasons on a single scheduled session | [1536 × 864](../images/poc37-multiple-1536.png) |
| All six sessions including the completed first ASM-001 | [1920 × 1080](../images/poc37-all-1920.png) |
| Completed session with a failed transfer | [1536 × 864](../images/poc37-completed-failure-1536.png) |
| Unknown workload and retry | [1366 × 768](../images/poc37-unknown-1366.png) |
| Incomplete session in S02 | [1920 × 1080](../images/poc37-unavailable-1920.png) |
| After bulk and recovery | [1366 × 768](../images/s01-dashboard-1366.png) · [1536 × 864](../images/s01-dashboard-1536.png) · [1920 × 1080](../images/s01-dashboard-1920.png) |

![Technology with 85 open participations and five attention rows](../images/poc37-standard-1366.png)

Checked all nine views at each resolution. The warning, retry button and upcoming rows fit the dashboard. S02 displays multiple reasons on separate lines without horizontal overflow. Scroll vertically for the lower rows at shorter heights. Keyboard checks cover card order, focus, Enter, Back and reset.

## Historical POC-31 run · 23 December 2026

This earlier measurement counted gaps at **every** session status for both workload and attention. The following numbers use that earlier definition throughout.

Three independent Chromium contexts shared a live central API, MariaDB, StudentPublisher, AssessorPublisher, Service Bus emulator and AssessmentConsumer. One test proxy replaced a Technology session's 29 enrolments with 300 synthetic rows for the bulk operation. Other sessions, dates and domains used the publishers' data. The repository dataset is unchanged. The feedback timeout was 12 seconds in this test and defaults to 60 seconds.

| Measurement | Observed |
|---|---|
| A, navigation until cards visible | 460 ms. Startup including Ready used 3 business GETs (users and two dashboard reads), 2 Student calls, 0 Assessor calls and 4 dashboard SELECTs |
| B, submit in S04 until response parsed | 5,734 ms for one successful POST processing 300 participations |
| A, submit until correct cards visible | 7,442 ms. Technology went from 6 / 0 / 385 / 6 to 6 / 300 / 85 / 5 in card order |
| Submit until all feedback handled | 25,460 ms. Verified 300 confirmed transfers, 300 valid assignments and 300 active at the consumer |
| Bulk window, including 3.6 s after feedback | A received 10 Changed frames and issued 7 GETs, all dashboard. B received 10 frames and issued 0 GETs on S08. Business C received 0 frames and issued 0 GETs (6 / 0 / 114 / 6) |
| Bulk window across the hosts | 28 Student proxy requests, 8 Assessor requests including command processing, 14 tagged dashboard SELECTs |
| Separate dashboard GET with 300 active | 1 Student call, 1 Assessor call, 2 SELECTs |

Browser counts exclude static assets and hub negotiation. SQL counts use tagged EF commands and exclude writes, transaction control and background work. Timings and frame grouping vary. This is a local integration measurement. It does not establish capacity across several simultaneous peak loads. Local records lack domain IDs, so the projected active and current transfer reads can span domains. The optional batched link lookup grows with unmatched keys. Source HTTP calls and MariaDB cannot provide one atomic distributed snapshot.

After the measurement, 15 additional assignments exercised partial and complete progress. The consumer failed one delivery, withheld feedback on retry, then confirmed a new retry. Attention returned to four. The test also closes a socket and interrupts the Student proxy. Controlled browser responses cover late delivery across a user switch, expiry with a fixed clock, incomplete data and an internal error. The API tests use controlled source facts and time with MariaDB for all five domains.
