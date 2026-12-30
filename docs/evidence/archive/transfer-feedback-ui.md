# Transfer feedback in S03, S06 and S08

> Historical record. See the [evidence index](../README.md) for scope and reverification. [Baseline copy](https://github.com/JarnoGerrets/assessor-assignment-poc/blob/20fb6d2369aa18de3f083f29d12e77a2ec39fac5/docs/transfer-feedback-ui.md).

After leaving S08, follow **Dashboard → Aandachtspunten** and open the underlined transfer reason for a session. S03 filters the current roster to affected participations, including failed terminations. See the [POC-40 walkthrough, measurements and screenshots](demo/transfer-issues.md).

[POC-27](https://github.com/JarnoGerrets/assessor-assignment-poc/issues/39) uses the [existing HTTP contract](https://github.com/JarnoGerrets/assessor-assignment-poc/blob/20fb6d2369aa18de3f083f29d12e77a2ec39fac5/docs/http-api.md#6-external-processing-and-controlled-recovery). The frontend branch starts at main `640f0e2`. Full HTTP operation requires [#79](https://github.com/JarnoGerrets/assessor-assignment-poc/pull/79), including #80. Before that integration main can register assignments and show pending states. It lacks the feedback listener and transfer recovery routes.

## Interactive demo

Run `python tools/preview_frontend.py` and open [DEMO-BULK with mixed outcomes](http://127.0.0.1:8765/?adapter=examples&feedback=Mixed#toetsmomenten/fb000000-0000-4000-8000-000000000002).

1. Open **Details** for DEMO-002 or DEMO-003. Expand **Toewijzingshistorie**. Choose **Opnieuw aanbieden**. Cancel once, then confirm. The event is offered again and the next read shows the simulated confirmation. Check the original assessor, history and audit.
2. Return and select DEMO-006 through DEMO-010. Choose **Toewijzen**, select an assessor and confirm. S08 reports five local registrations. Expand **Resultaten per deelnemer**. Only two external transfers allow selection.
3. Select one transfer or use **Alle herstelbare selecteren**. Try **Selectie wissen**. Confirm both once. Check the separate totals, individual results and unchanged local registration.
4. Replace `Mixed` with `Normal`, `Failure`, `Silent`, `Publication` or `Awaiting` for a uniform simulated result. Omit `feedback` for the original pending fixture. A reload resets example data. The separate `tools=s08` contract gallery remains read-only.

## Status and recovery

| Backend observation | Dutch label | Operator guidance |
|---|---|---|
| notApplicable | Niet van toepassing | No outgoing event |
| pendingPublication | Wacht op verzending | Wait |
| awaitingFeedback | Wacht op bevestiging | Wait |
| confirmed | Bevestigd | No action |
| failed / publicationFailed | Verzending mislukt | Automatic retry |
| failed / externalProcessingFailed | Verwerking mislukt | Local registration is safe. Review the rejection |
| unconfirmed | Bevestiging uitgebleven | Processing may already have succeeded |

[Transfer state](../../../src/AssessorAssignment.Api/wwwroot/js/transfer.js) uses server timestamps and `retryAllowed`. S06 keeps the current assignment and shows the latest status in Amsterdam time, including after termination. Feedback leaves open history, audit and controls in place. S08 binds only processed rows to the returned participation ID, revision and original event ID. The local summary, confirmed assessor choices and local recovery actions remain tied to the command. A newer revision displays **Inmiddels gewijzigd**. A missing or mismatched event cannot confirm the original or enable recovery.

[Both screens](../../../src/AssessorAssignment.Api/wwwroot/js/transfer-view.js) use the existing native confirmation dialog. A review can shrink as data changes. New failures require fresh selection. Up to four workers each check the scoped transfer immediately before POST. Every POST uses the original revision and event ID, the active demo user and a fresh UUID key. The server serializes competing requests. A conflict or uncertain answer triggers a read. No manual POST is automatically replayed. Each outcome stays on its own row. Aborting navigation stops pending client work. A request already committed on the server can still complete.

The existing SignalR connection filters session changes. Each refresh uses one roster GET. The screen updates changed cells and external counts in place. For 100 or more processed rows the client groups notifications for 2.6 seconds, just beyond the server's 2.4-second dispatch window. A single catch-up read covers feedback received before S08 opened. An earlier live read cancels it. Reconnection and tab visibility trigger reconciliation. Superseded reads and prior screen lifetimes are aborted. There is no recurring browser poll or persistent source cache.

## Measurements on 23 December 2026

The isolated run used the separate #79 build at `f24febb`, the POC-27 assets, MariaDB 11.4.10, the Service Bus Emulator and AssessmentConsumer in Normal mode. The standard fixture is too small, so the existing live test supplied 300 controlled HTTP participations. It forwarded session impact lookups to StudentPublisher. The assessor service was AssessorPublisher. The default feedback window was 60 seconds.

| Measure | Observed |
|---|---:|
| Locally processed / failed | 300 / 0 |
| Confirmed / failed / unconfirmed at completion | 300 / 0 / 0 |
| Submit to local command response | 12.045 s |
| Submit to 300 confirmations visible | 29.854 s |
| Including candidate selection | 30.204 s |
| Central API requests from the active browser | 6 (1 candidate GET, 1 POST, 4 roster GETs) |
| Requests to student / assessor sources | 26 / 6 |
| SignalR Changed frames for active / other Technology session / Business | 9 / 9 / 0 |
| Extra browser API requests on the other two screens | 0 / 0 |

Counts start after initial navigation, before opening S04, and include 3.2 seconds after the final visible confirmation. They exclude static assets, hub negotiation and test-only database and consumer verification. Each domain connection receives its own copy of a notification. Session filtering occurs in the browser. The nine Technology broadcasts produced 18 received frames. The first 1.5-second grouping trial took 8 browser API calls and 36 source calls with 7 broadcasts. Timings and dispatch counts vary with local load. These observations describe individual runs.

## Checks and boundaries

- The main-based Release build passed 277 .NET tests with the existing xUnit2031 warning. The restart test checked 29/29 valid assignments. Contract validation covered 62 files and 54 HTTP exchanges. All 62 Node tests and four preview browser suites passed. Desktop checks covered 1366×768, 1536×864 and 1920×1080.
- The original live regression exercised broker and API connectivity, reconnect, sleep and resume, delayed HTTP, user changes, 1,000 source events and local recovery of row 150 after a 299/300 result. The final database checks covered 300 active relationships, audits, revisions and outbox records.
- The #79 run checked Failure, Silent with a four-second server window, recovery in Normal, a late confirmation while the other browser had its dialog open, a newer revision on S08, termination, and two competing browser POSTs (200 and 409). The consumer retained a single current state for each participation.
- For a real group of four rejections the browser selected three. One POST completed normally. Playwright discarded another response after a real commit and simulated HTTP 503 for the third. Two transfers became confirmed. The failed and unselected rows retained their previous transfer state. History, revision and original event IDs were compared for all four.
- The adapter and controlled tests cover publication errors, scope denial, response loss, cancellation and bounded parallelism. Publication failure was simulated in the UI. The real broker stayed online during the feedback run. The server remains the authority for retries. Version 1 has no attempt ID, so a delayed rejection may resemble a new failure before confirmation.
- Repeat the integrated suite on main after #79 lands, using that branch's migration and messaging instructions. S08 is an in-memory result and ends when the operator leaves it.

## Reproduction

Follow the [frontend checks](https://github.com/JarnoGerrets/assessor-assignment-poc/blob/20fb6d2369aa18de3f083f29d12e77a2ec39fac5/docs/frontend.md#validation) and [isolated live test setup](phase-4.md) for the existing Playwright installation, Chrome, test database and dedicated emulator. Use separate disposable schemas. Run the suites sequentially. For a separate #79 source tree, copy the POC-27 wwwroot into that **temporary tree** before building so the .NET static asset manifest resolves the new modules. The test verifies the loaded version.

```powershell
# Preview running on the default port
node tools/validate_transfer_browser.mjs

# With isolated test services and the normal Release build
node tools/validate_live_browser.mjs

# With the feedback-capable Release build
$env:LIVE_ROOT = '.artifacts/poc27/backend'
$env:LIVE_TRANSFERS = '1'
node tools/validate_live_browser.mjs
```

Omit `LIVE_ROOT` once the integrated API is built in this checkout. Unset `LIVE_TRANSFERS` to run the original suite. The [live scenarios](../../../tools/live_transfers.mjs) report observed requests and durations.

## Screenshots

| Screen | Evidence |
|---|---|
| S06 | [Pending](../screenshots/poc27-s06-pending-1366.png) · [Awaiting](../screenshots/poc27-s06-waiting-1536.png) · [Automatic retry](../screenshots/poc27-s06-publication-1366.png) · [Rejection](../screenshots/poc27-s06-failure-1366.png) |
| S06 recovery | [Confirmation](../screenshots/poc27-s06-confirm-1366.png) · [Confirmed with history](../screenshots/poc27-s06-retried-1536.png) · [Terminated and unconfirmed](../screenshots/poc27-ended.png) |
| S08 | [Individual](../screenshots/poc27-s08-single-1366.png) · [Mixed group](../screenshots/poc27-s08-mixed-1920.png) · [Group confirmation](../screenshots/poc27-s08-review-1366.png) · [After recovery](../screenshots/poc27-s08-retried-1536.png) |
| S08 live API | [300 confirmed](../screenshots/poc27-bulk.png) · [Superseded](../screenshots/poc27-superseded.png) · [Partial recovery](../screenshots/poc27-partial.png) |
