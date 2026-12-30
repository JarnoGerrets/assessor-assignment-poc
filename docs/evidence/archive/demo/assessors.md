# Beoordelaars · POC-32

> Historical record. See the [evidence index](../../README.md) for scope and reverification. [Baseline copy](https://github.com/JarnoGerrets/assessor-assignment-poc/blob/20fb6d2369aa18de3f083f29d12e77a2ec39fac5/docs/demo/assessors.md).

## Demo

1. Open `/#beoordelaars` in the central API as Demo Technology. Choose **ASM-001 – Java Programming** under **Bevoegd voor** and select **Actieve toewijzingen** to put the lowest count first. Select the heading again to reverse the order. The arrow and `aria-sort` indicate the current direction.
2. Enter part of a name or personnel number and press Enter or **Toepassen**. The test selector follows the search results. The chosen assessment stays selected even when it loses its last match. **Wissen** restores the full list and name order.
3. Tab to a list of codes and press Enter or Space to show every code and name. Each count covers all active relationships within the selected domain, including any still active on another assessment. A zero is shown explicitly. These totals carry no capacity or workload judgement.
4. In another browser, assign or replace a participant on a Technology roster. Watch the change without reloading. Use [the source simulation](mutations.md) for profile, certification and qualification changes. Only the source can change those facts.

[Keyboard focus and qualifications at 1366 × 768](../../screenshots/assessors-1366.png) · [Combined filters at 1536 × 864](../../screenshots/assessors-1536.png) · [Expanded row at 1920 × 1080](../../screenshots/assessors-1920.png) · [No matches](../../screenshots/assessors-empty.png)

For a local preview run `python tools/preview_frontend.py` and open [example mode](http://127.0.0.1:8765/?adapter=examples#beoordelaars). Alex Example has HTTP-PORT and HTTP-SYS in Technology and HTTP-BUS in Business. Assign someone in DEMO-BULK, then return to Beoordelaars in the same tab. The simulation derives counts from the active assignment of each scoped participation, including replacements, corrections and endings. Reloading resets it.

## Data and live updates

The [overview endpoint](https://github.com/JarnoGerrets/assessor-assignment-poc/blob/20fb6d2369aa18de3f083f29d12e77a2ec39fac5/docs/http-api.md) from [PR #85](https://github.com/JarnoGerrets/assessor-assignment-poc/pull/85) scopes the request by `X-Demo-User-Id`. Only certified assessors with a current qualification appear. The adapter sends one `GET /api/assessors` with optional trimmed `q`. Sorting and qualification filtering reuse the response, which contains all matches without pagination. An incomplete list, duplicate identifiers or duplicate codes within a row produce a retryable error. A domain change cancels requests and clears the view before rendering new data.

The existing connection and queue handle reconnects, tab visibility, backoff and batched changes. On direct entry the first read waits for domain registration for up to 800 ms. A later Ready repairs a possible gap. Assignment batches trigger one scoped hint per affected domain per dispatcher flush. A mixed roster/source batch can also carry `assessors: true`. A staff-only update without affected sessions uses `kind: "assessors"`. The other views ignore it. Ordinary student-only and publication hints with session IDs skip the assessor list.

Profile changes use scoped assessment links. For qualification changes without matching session links, LiveImpact checks the domain catalogue once per unresolved batch. This covers the last revocation and assessments without any sessions. On overload or source failure the existing identifier-free fallback can request additional reads. No client data cache or polling is involved.

## Reproduce the checks

Use .NET 10, Python 3, Node 24, Chrome or Edge and Docker Desktop. Select unused project names, reserve local ports 3332, 5673 and 5301 and use empty subscriptions. Follow the [emulator prerequisites](https://github.com/JarnoGerrets/assessor-assignment-poc/blob/20fb6d2369aa18de3f083f29d12e77a2ec39fac5/docs/service-bus-setup.md#isolated-acceptance-run) including Microsoft terms. Run in a fresh PowerShell session at the repository root.

```powershell
$env:COMPOSE_PROJECT_NAME = 'poc32-db'
$env:ASSIGNMENT_TEST_PORT = '3332'
$env:ASSIGNMENT_TEST_PASSWORD = [guid]::NewGuid().ToString('N')
$env:POC06_SQL_PASSWORD = 'Poc32!' + [guid]::NewGuid().ToString('N')
docker compose -f infrastructure/docker-compose.mariadb-test.yml up -d --wait
docker compose -p poc32-bus -f infrastructure/docker-compose.student-test.yml up -d
dotnet build -c Release
dotnet test -c Release --no-build
node --test tests/frontend/*.test.mjs
.\tools\Validate-HttpContract.ps1
npm.cmd ci --prefix tools --ignore-scripts --no-audit --no-fund
Invoke-RestMethod http://127.0.0.1:5301/health
```

Once healthy, run the [three-context scenario](../../../../tools/live_assessors.mjs). It uses a disposable schema and writes screenshots under `.artifacts/live`. After the run remove only these disposable projects.

```powershell
$env:LIVE_ASSESSORS = '1'
node tools/validate_live_browser.mjs
Remove-Item Env:LIVE_ASSESSORS
docker compose -p poc32-bus -f infrastructure/docker-compose.student-test.yml down -v
docker compose -f infrastructure/docker-compose.mariadb-test.yml down -v
```

## Local observations on 24 December 2026

A displayed Technology assessors with search EMP-00, filter ASM-002 and ascending assignment totals. B submitted a 300-person group through S04. C displayed Business assessors. Both publishers, the central API, MariaDB, SignalR and the Azure Service Bus Emulator ran locally. A test proxy supplied 300 synthetic participations on one existing session and answered the corresponding bulk lookups. The standard largest roster has 29 enrolled participants. No consumer is needed for local counts.

| Observation | Result |
|---|---|
| A, click to first visible list from a connected page | 485 ms, 1 API GET, 1 Student and 2 Assessor requests, 1 overview SELECT |
| B, confirmation to processed response | 5,530 ms, 1 POST, 300 processed |
| A, confirmation to both correct counts | 6,366 ms, 150 + 150, verified by grouping active MariaDB rows |
| Changed frames received by A / B / C | 2 / 2 / 0 |
| Browser API GETs by A / B / C during the batch | 1 / 1 / 0 |
| A table refreshes measured by MutationObserver | 1 |
| Whole batch through 1.8 s after correct display | 9 Student requests, 4 Assessor requests, 1,510 EF commands including writes and background activity, 1 overview SELECT |
| One subsequent overview with 300 relationships | 1 GET, 2 Student and 2 Assessor requests, 1 SELECT |

The scenario counts browser API requests separately from hub traffic. It counts Student requests at the proxy, Assessor requests at the publisher and database commands in the API log. The overview query projects assessor and participation IDs from active assignments. The batch window excludes opening the dialog and selecting candidates. These are local observations from one run. Timing and the number of publication hints vary.

The five live domains each returned three eligible assessors. Example mode uses smaller HTTP fixtures with the same response shape, seven in Technology, one in Business and empty lists elsewhere. The tests compare the same eligibility, distinct codes and count semantics across these different populations. Live name changes, certification changes and revoking and restoring two qualifications used the actual simulation endpoints. An assessment without sessions is covered by a .NET source fixture. Browser interception simulated unavailable sources, an unreachable API, malformed data and delayed HTTP. The tab visibility event was simulated and the WebSocket was actually disconnected. The screenshots and keyboard checks cover desktop Chromium.
