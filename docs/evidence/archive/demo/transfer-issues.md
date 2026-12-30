# Finding a failed transfer after leaving S08

> Historical record. See the [evidence index](../../README.md) for scope and reverification. [Baseline copy](https://github.com/JarnoGerrets/assessor-assignment-poc/blob/20fb6d2369aa18de3f083f29d12e77a2ec39fac5/docs/demo/transfer-issues.md).

[POC-40](https://github.com/JarnoGerrets/assessor-assignment-poc/issues/95) connects dashboard attention reasons to the current participations. A locally valid assignment can still be waiting for external processing. **Toegewezen** describes the local relationship, **Geldig** its validity and **Verwerking mislukt** the consumer's response. Successful rows need no extra label.

## Try it in the browser

1. Run `python tools/preview_frontend.py` and open the [mixed example dashboard](http://127.0.0.1:8765/?adapter=examples&feedback=Mixed#dashboard). Use the default Technology user.
2. Choose **Aandachtspunten** and search for **DEMO-BULK**. The session can have several reasons. The ordinary row opens all 31 participations. The underlined **Overdracht mislukt** and **Bevestiging uitgebleven** links both open [the three current problems](http://127.0.0.1:8765/?adapter=examples&feedback=Mixed#toetsmomenten/fb000000-0000-4000-8000-000000000002/overdrachtsproblemen). Use Tab and Enter to follow a link. Returning to S02 restores the applied filters, search and originating row when available.
3. In S03, search for **DEMO-002**, select **Toegewezen** and **Amina van den Berg**. Toggle **Alleen overdrachtsproblemen** with Space to keep the other filters. **Wissen** clears all filters. Selecting all applies to visible enrolled participants. Previously selected hidden participants stay counted separately.
4. Open **Details** for DEMO-002 and choose **Opnieuw aanbieden**. Review the confirmation before submitting. Return to the participants. A combined search with no match offers filter guidance. Once the session has no known problems, **Alle deelnemers tonen** clears the filters. The preview simulates feedback in memory and resets on reload.

| S03 label | Current transfer | Action |
|---|---|---|
| Verzending mislukt | `failed` with `publicationFailed` | Automatic outbox retry |
| Verwerking mislukt | Other `failed` | Review the rejection in S06 |
| Bevestiging uitgebleven | `unconfirmed` | Check whether the consumer has already processed the event |

The browser matches participation ID and revision. It uses the server's deadline. Pending, waiting, confirmed, inapplicable, superseded and missing observations stay out of this filter. Absence of a label gives no guarantee of delivery. S06 shows the current observation, time and explanation. [Existing recovery safeguards](../transfer-feedback-ui.md#status-and-recovery) require the current event, revision, authorization and `retryAllowed`. A withdrawal can require delivery of a termination even when there is no active assessor. **Details** remains available independently of selection or assignment rights.

The hash suffix `/overdrachtsproblemen` belongs to one session. It survives reload, while the application's existing demo-user initialization still applies. The regular route has no suffix. In live mode the existing SignalR connection refreshes the roster on relevant changes, timeout, reconnect and tab return. The filter reapplies locally. When a focused row disappears the next row, previous row or filter receives focus. Presence changes alone do not reload the roster.

## Reproduce the live check

Use the [isolated database and browser setup](../phase-4.md) with a Release build, Chrome and Playwright Core 1.58.2. Run `node tools/validate_transfer_browser.mjs` with the preview server running for the simulated checks. The live test starts its own hosts. Use a fresh, dedicated Service Bus Emulator with empty subscriptions. Messages left by another test can change the consumer totals even with a fresh MariaDB schema.

```powershell
# From the repository root, with free test ports 3340, 5673 and 5301
$env:ASSIGNMENT_TEST_PASSWORD = [guid]::NewGuid().ToString('N')
$env:ASSIGNMENT_TEST_PORT = '3340'
$env:COMPOSE_PROJECT_NAME = 'poc40-demo-db'
$env:POC06_SQL_PASSWORD = 'Aa!' + [guid]::NewGuid().ToString('N')
docker compose -f infrastructure/docker-compose.mariadb-test.yml up -d --wait
docker compose -p poc40-demo-bus -f infrastructure/docker-compose.student-test.yml up -d
dotnet build -c Release
# Wait for the emulator health endpoint on port 5301 to report healthy.
node tools/validate_live_browser.mjs --transfer-issues
```

[The test](../../../../tools/live_transfer_issues.mjs) creates and drops a disposable schema. Use a separate Compose project name and free ports if the demo projects already exist. For a second isolated emulator, set `POC40_BUS_PORT` to its mapped AMQP port. To compare the ordinary list, point `POC40_BASELINE` to an extracted copy of main's `src/AssessorAssignment.Api/wwwroot`. Playwright then serves those JS and CSS files in a separate tab against the same API. Screenshots go to `.artifacts/live` and `.artifacts/frontend`.

## Observations on 28 December 2026

The run used the central API, MariaDB, StudentPublisher, AssessorPublisher, Service Bus Emulator, AssessmentConsumer, SignalR and independent Chromium contexts. The production API, schema, consumer and source contracts are unchanged.

- **A — Single rejection.** A Student HTTP proxy supplied 300 synthetic enrolled participations for one scheduled session. S04 submitted all 300. A test-only trigger deferred dispatch for LIVE-149 until 299 were accepted. The real consumer rejected that one event in Failure mode. S08 showed 299 confirmations and one rejection. S01 → S02 → S03 found exactly LIVE-149 with a valid local assignment. S06 retried in Normal mode. All 300 were confirmed. The dashboard count fell by one, and the active relationships, revisions, audit and event identity were preserved.
- **B — Concurrent states.** The disposable schema simulated a publication error by setting outbox failure metadata and deferring the next attempt. An actual consumer rejection and a 12-second feedback timeout appeared alongside it. Confirmed and still-waiting rows remained hidden. Releasing the deferred attempt let the real publisher and consumer complete it automatically. A separate delayed delivery with the consumer stopped cleared after consumer restart without a retry POST.
- **C — Termination.** A live source withdrawal superseded an open retry review. The consumer rejected the automatic termination. The withdrawn participant was visible with selection disabled. Recovery kept revision 2, the event ID, the history and the inactive state. Closed and cancelled session variants used simulated client responses in the preview.
- **D — Two colleagues.** Bas recovered the transfer while Demo Technology kept the filtered list open. The row disappeared, the selection became hidden, the search and assessor remained set, and focus returned to the filter. Business received no change or request. The test also closes a real WebSocket and dispatches a browser visibility event.

| Measurement | Standalone branch | Local combination with #99, #100 and #101 |
|---|---:|---:|
| Ordinary 300-row list after recovery, main assets / updated assets | 321 / 193 ms | 279 / 177 ms |
| S02 link to visible match among 300 | 505 ms | 70 ms |
| Local filter through two animation frames | 49 ms | 11 ms |
| S06 confirmation click to visible confirmation | 2,533 ms | 1,408 ms |
| Colleague's click to disappearance in S03 | 1,393 ms | 1,376 ms |
| S03 browser GET / additional requests for local filtering | 1 / 0 | 1 / 0 |
| Student requests including presence / Assessor requests / roster SQL queries | 3 / 1 / 3 | 3 / 1 / 3 |
| S06 opening GETs / retry POSTs per recovery | 2 / 1 | 2 / 1 |
| Bulk Changed frames per Technology browser / Business | 7 / 0 | 5 / 0 |
| Recovery Changed frames per Technology browser / Business | 1 / 0 | 1 / 0 |
| Extra browser reads on another session / another domain | 0 / 0 | 0 / 0 |

These are single observations under variable local load. The comparison uses the full confirmed list because main lacks the filter. Both versions use one browser request. Of the three Student reads, two load the session and its participants, and one checks presence access. The three roster queries read active assignments, revisions and current outbox records. S06 opens the roster and history, then rechecks the transfer before retry. In D the observing browser refreshed the roster once. The existing connection delivers same-domain hints even when a different session ignores them.

## Visual checks

Chromium captured 1366×768, 1536×864 and 1920×1080. The label sits below the name, so it leaves validity and assignment columns intact. Long labels can wrap on narrower rows. The search hint fits after widening the field. The checked tables had no horizontal overflow. The native checkbox, underlined links and text labels remain usable without color.

| Screen | Example |
|---|---|
| S02 | [Multiple attention reasons](../../screenshots/poc40-s02-issues-1366.png) |
| S03 | [Ordinary rows and failures](../../screenshots/poc40-s03-original-1920.png) · [One of 300](../../screenshots/poc40-one-1366.png) |
| S03 filters | [Three problem types](../../screenshots/poc40-mixed-1366.png) · [Combined filters](../../screenshots/poc40-s03-combined-1536.png) |
| S03 and S06 | [Withdrawal](../../screenshots/poc40-ended-1366.png) · [Recovery](../../screenshots/poc40-details-1536.png) · [Resolved](../../screenshots/poc40-resolved-1366.png) |
