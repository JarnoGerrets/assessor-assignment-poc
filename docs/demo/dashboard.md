# S01 dashboard · POC-31

## Try the screen

1. Start the [live application](../../README.md) and open the root URL as Demo Technology. Alternatively run `python tools/preview_frontend.py` from the repository root and visit [the example adapter](http://127.0.0.1:8765/?adapter=examples). The latter shows **Demodatum** from the scenario clock. Its initial Technology totals are 4, 5, 29 and 3. They include the existing DEMO-BULK group. The [contract example](../examples/dashboard-response.json) describes a separate post-bulk snapshot.
2. Follow **Nog toe te wijzen**. S02 lists the sessions containing these participations. Combine **Selectie** with a code or name and assignment status, open a row and use Back. **Wissen** removes all three filters. Changing user clears them too.
3. Assign one enrolled participant without an assignment in S03. Return to Dashboard. Active increases by one and missing decreases by one. Terminate it and check the reverse. Example commands change the same in-memory state as S02/S03. A reload resets that simulation. Only Technology and Business have example data.
4. Open **Aandachtspunten** for the separate reasons per session. A fully assigned session may still have a transfer problem. **Volledig toegewezen** only describes the assignments. It grants no release permission.
5. Follow a forthcoming row directly to its S03 participation list or **Alle toetsmomenten** to unfiltered S02. With live messaging, leave S01 open while making a change in a second window. Compare another domain in a third window.

## What the cards count

The server resolves `X-Demo-User-Id` to a domain. `GET /api/dashboard` accepts no query parameters. The [HTTP contract](../http-api.md) and existing session counts also apply to completed and cancelled sessions. Only the forthcoming list has a time and status restriction.

| Card | Unit and calculation | S02 query |
|---|---|---|
| Toetsmomenten | `sessionCount` counts all scoped sessions, including empty ones | No selection |
| Actieve toewijzingen | `activeAssignmentCount` counts local relationships without an end time. This includes invalid relationships and withdrawals still awaiting termination | `selection=active` |
| Nog toe te wijzen | `missingAssignmentCount` sums enrolled participations minus valid assignments per session. An invalid assignment leaves a gap. Withdrawals contribute zero | `selection=missing` |
| Aandachtspunten | `attentionSessionCount` counts distinct sessions with one or more reasons below | `selection=attention` |

`validAssignmentCount` counts active relationships for enrolled participations with a certified assessor qualified for that exact assessment. Cards two and three count individual records. Each matching session appears just once in S02. The dashboard and filtered lists share [DashboardSession](../../src/AssessorAssignment.Api/Responses/DashboardResponse.cs).

Only the attention selection includes `attentionReasons`. The union covers missing valid assignments (`missing`), incomplete facts (`unavailable`), invalid active relationships (`invalid`), failed publication or processing (`failed`) and expired feedback waits (`unconfirmed`). An empty session alone contributes nothing. [TransferObservation](../../src/AssessorAssignment.Infrastructure/Queries/Models/TransferObservation.cs) supplies the status calculation for both S01 and TransferMapper. Only the outbox record matching the current participation revision qualifies, including a termination. Older failures, pending publication and feedback still within the waiting period do not count. A confirmation clears the transfer reason.

An incomplete session makes the aggregate valid and missing counts null. Known totals remain visible. **Niet beschikbaar** prevents a misleading drill-down from an unknown total. A complete empty domain returns zeroes. A failed required HTTP call takes the existing source error path (502, 503 or 504). The screen distinguishes a source error from a central API failure, hides diagnostics and offers retry.

## Reading and refreshing

- [SessionQueries](../../src/AssessorAssignment.Infrastructure/Queries/SessionQueries.cs) reads scoped sessions with enrolled participation IDs in one Student call. Two projected MariaDB SELECTs share a transaction for a nonempty dashboard. They read active ID pairs and potential current transfer problems, excluding payloads and error text. HTTP calls run outside that transaction. The GET performs no writes or reassessments.
- A single optional scoped Student `session-links/lookup` resolves outstanding keys outside the enrolled lists. This covers withdrawals and failed terminations. Only links to the user's sessions contribute. One Assessor `qualifications/lookup` covers distinct incumbent/assessment pairs when needed. No profiles, source cache, new source routes or schema changes are required.
- One server UTC `asOf` controls feedback expiry and forthcoming sessions. Take at most three complete sessions with status `scheduled` strictly after that time, ordered by `startsAt` for scheduled tests or `deadline` for submissions, then by SessionId. Display Europe/Amsterdam time and S02/S03 progress. A one-shot timer reads again at the first expiry. Long waits are split locally. Historical examples stay on their visible simulation clock.
- S01 uses the [existing domain group](../phase-4.md). Session, participation and assignment changes invalidate S01. Roster-only changes have no effect. Eligibility changes affecting incumbents already produce relevant reassessment or assignment hints. Feedback, deadline and recovery hints include the participation even after termination. No extra hub connection is needed.
- The initial Ready read covers the gap between loading and joining the group. Repeated S01 change hints share a queue with a three-second minimum interval, one read running and at most one waiting. An earlier 300-row trial produced 11 reads for 11 hints. The queue retains the existing shorter delay for other screens, reconnect and tab return. Hidden tabs resume on visibility. User switches cancel pending work and discard late responses. There is no periodic poll.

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

Once the health endpoint reports healthy, run `node tools/validate_live_browser.mjs --dashboard`. The [scenario](../../tools/validate_dashboard_browser.mjs) starts the hosts, creates a disposable schema and writes screenshots under `.artifacts/dashboard`. To remove only the two disposable projects and their volumes after testing, run the following in the same shell.

```powershell
docker compose -p poc31-bus -f infrastructure/docker-compose.student-test.yml down -v
docker compose -p poc31-test -f infrastructure/docker-compose.mariadb-test.yml down -v
```

## Recorded run · 23 December 2026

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

### Screenshots after transfer recovery

[1366 × 768](../images/s01-dashboard-1366.png) · [1536 × 864](../images/s01-dashboard-1536.png) · [1920 × 1080](../images/s01-dashboard-1920.png)

![Technology with 315 active assignments, 70 gaps and four sessions requiring attention](../images/s01-dashboard-1366.png)

The three rows fit at each viewport. Keyboard checks cover card order, focus, Enter, navigation, Back and reset. The card and row text colours have at least 6.5 to 1 contrast on white, page and hover backgrounds. The blue focus outline has at least 5.5 to 1 contrast on those backgrounds.
