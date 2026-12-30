# Colleagues with the same session open · POC-36

> Historical record. See the [evidence index](../../README.md) for scope and reverification. [Baseline copy](https://github.com/JarnoGerrets/assessor-assignment-poc/blob/20fb6d2369aa18de3f083f29d12e77a2ec39fac5/docs/demo/presence.md).

## Try it locally

Use the [normal three PowerShell windows](https://github.com/JarnoGerrets/assessor-assignment-poc/blob/20fb6d2369aa18de3f083f29d12e77a2ec39fac5/README.md#start-from-powershell) with disposable data and the real API. In window 3, add one option to the API start command.

```powershell
dotnet run --project .\src\AssessorAssignment.Api --launch-profile http -- --Demo:TechnologyColleagues=true
```

The equivalent environment variable is `Demo__TechnologyColleagues=true`. The switch appends Bas and Jarno to the five users returned by `/api/users`. Both have stable fictional UUIDs and the existing Technology domain. Omit the option on restart to restore the usual five choices. Existing audit entries retain their actor labels. The standalone example adapter has no live connection.

1. Open [Toetsmomenten](http://localhost:5140/#toetsmomenten) in separate browser windows. Select Jarno in A and Bas in B. Open the same scheduled moment in both. Jarno sees “Bas heeft dit toetsmoment ook geopend.” Open the same URL with Demo Technology in C to see “Bas en Jarno hebben dit toetsmoment ook geopend.”
2. Open that moment in two more tabs as Jarno. Bas sees Jarno once until his last tab leaves. Try another date of the same assessment and a different domain. Neither receives the original list.
3. In A start a group assignment, choose two assessors, adjust a quantity, expand the distribution and change an individual choice. Leave and return in B. Only the status changes in A. Now assign one of the proposed participants in B. The actual change removes the affected participant and requires review.
4. Restart the central service on the same database. During loss of connectivity the app clears the names. The current view rejoins automatically. Closing a tab removes its registration once SignalR detects the disconnect. A hidden tab still counts.

## Reload and independent tabs

Use four tabs in one browser profile on the same origin. Select Demo Technology, Demo Business, Bas and Jarno respectively. Open the same Technology session in the first, third and fourth tabs and a Business session in the second. Reload each tab. The three colleagues should each see the other two names, and the Business tab should keep its own roster. Duplicate the Bas tab and switch the copy to Business. Bas remains selected in the original tab and is counted once.

The tab remembers only `assessorAssignment.demoUserId` in `sessionStorage`. On reload the application checks the ID against the current directory before connecting. Reconnects use the active user. Restart the API without the colleagues option and reload the Bas and Jarno tabs. Both fall back to the first of the five available users and replace the old preference when storage is writable. See [storage and fallback behaviour](https://github.com/JarnoGerrets/assessor-assignment-poc/blob/20fb6d2369aa18de3f083f29d12e77a2ec39fac5/docs/frontend.md#demo-identity-per-tab-poc-39).

## What the status means

It says who has a session open. It provides no information about activity or availability. It never reserves work. There are no activity timestamps, presence records in MariaDB, broker events, polls or changes to the assignment transactions.

| Screen | Registration |
|---|---|
| S01, S02 and Beoordelaars | None |
| S03 and S06 | Join once the scoped screen is displayed. Keep the visit during the switch to details. |
| S04, S05 and S07 | Keep the current visit. A polite, atomic status in the dialog heading stays outside the scrolling form. The underlying label is hidden while the dialog is open. |
| S08 | Leave on entry to the historical result. A transfer retry stays on S08. Opening a live assignment or change dialog from recovery rejoins for that edit. Returning to S03 or S06 restores presence. |

[The client](../../../../src/AssessorAssignment.Api/wwwroot/js/presence.js) observes only top-level screen and dialog replacements because several views share the same URL. It changes the status text and visibility independently of `Changed`, filtering, focus and proposal reconciliation. It never schedules a business refresh. Existing reconnect and focus handling can still refresh business data.

## Authority and ordering

* The existing [AssignmentHub](../../../../src/AssessorAssignment.Api/Live/AssignmentHub.cs) resolves the demo UUID with the same directory and configuration as HTTP. A user switch disposes the old handler and connection. Invalid identities cannot register. A demo identity can be selected by anyone. Production would require authenticated identities and authorization.
* `SetSession(sessionId, visit)` replaces the connection's previous visit. Before admitting a new session the server calls `GetSessionAsync` using its own domain and checks both identifiers. Unknown and forbidden sessions return the same negative result without a peer list. Leaving uses a null ID. Existing peers undergo no additional source checks.
* [SessionPresence](../../../../src/AssessorAssignment.Api/Live/SessionPresence.cs) keeps one entry per connection in memory. A short lock protects changes and snapshot creation. Authorization and sends run outside the lock. A later navigation, leave or disconnect invalidates a delayed lookup. Visits and per-connection snapshot versions let the browser ignore late messages.
* Each authorized tab receives only the other employees’ display names for its domain and session. The registry deduplicates by user ID. The hub sends no peer IDs, counts, student or assessor details. Additional tabs of the same user receive their own snapshot. Only the first arrival and last departure of that user change the lists for others.
* A lost connection clears stale names. The ordinary live warning and **Aanwezigheid tijdelijk onbekend** leave work available. After `Ready` the browser requests the current visit again. SignalR keepalive and timeouts govern removal. A network partition can leave a name visible to peers until disconnect detection.
* This PoC assumes one central API instance. Restarting it clears the registry. Multiple replicas would need a shared view of connection ownership and disconnects.

## Reproduce the live check

Use .NET 10, Python 3, Node 24, Chrome or Edge and Docker Desktop. Follow the [emulator prerequisites](https://github.com/JarnoGerrets/assessor-assignment-poc/blob/20fb6d2369aa18de3f083f29d12e77a2ec39fac5/docs/service-bus-setup.md#isolated-acceptance-run) including Microsoft terms. Reserve ports 3336, 5673 and 5301 and unused Compose project names. Start a fresh PowerShell session in the repository root.

```powershell
$env:COMPOSE_PROJECT_NAME = 'poc36-db'
$env:ASSIGNMENT_TEST_PORT = '3336'
$env:ASSIGNMENT_TEST_PASSWORD = [guid]::NewGuid().ToString('N')
$env:POC06_SQL_PASSWORD = 'Poc36!' + [guid]::NewGuid().ToString('N')
docker compose -f infrastructure/docker-compose.mariadb-test.yml up -d --wait
docker compose -p poc36-bus -f infrastructure/docker-compose.student-test.yml up -d
dotnet build -c Release
dotnet test -c Release --no-build
node --test tests/frontend/*.test.mjs
.\tools\Validate-HttpContract.ps1
npm.cmd ci --prefix tools --ignore-scripts --no-audit --no-fund
Invoke-RestMethod http://127.0.0.1:5301/health
```

Once healthy, run [the identity check](../../../../tools/live_identity.mjs) and [the presence scenario](../../../../tools/live_presence.mjs). Each uses a fresh schema, the central API and both publishers. The identity check records HTTP headers, socket IDs, presence joins, source and roster query counts, and time to visible content. It also exercises directory failures, blocked storage, delayed responses and an API restart with the optional users disabled. On a checkout including both #102 and #103, add `--navigation` to the identity command to test the legacy and targeted hashes. The 300-row presence scenario reuses the controlled student HTTP source from the regular live suite. The tests write screenshots to `.artifacts/live`. Remove only the two disposable Compose projects after testing.

```powershell
node tools/validate_live_browser.mjs --identity
$env:LIVE_PRESENCE = '1'
node tools/validate_live_browser.mjs
Remove-Item Env:LIVE_PRESENCE
docker compose -p poc36-bus -f infrastructure/docker-compose.student-test.yml down -v
docker compose -f infrastructure/docker-compose.mariadb-test.yml down -v
```

## Measurements on 24 December 2026

Four independent Chromium contexts covered Jarno, Bas, Demo Technology and Demo Business. The run included another session of the same assessment, three Jarno tabs, a direct URL, user and domain switches, a forced WebSocket interruption, an API restart and a direct hub request with a false display name and domain. Both denied requests returned false with zero presence notifications.

Three visits by Bas produced six status frames in Jarno's open group dialog. Jarno sent **zero additional HTTP requests**. The test compared all 300 choices, the 151/149 quantities, selected assessors, search and filter controls, focus, selection range, scroll position and confirmation controls on each transition. The form observer recorded zero mutations. A subsequent real assignment by Bas triggered the normal roster and candidate reads, reduced the group to 299 and blocked submission until review.

A separate test client isolated three joins and three leaves from the requests Bas needs to display his own roster. Each join used one domain-scoped session lookup. Leaves used none. Across all six operations there were zero other source reads, assignment queries, writes or `Changed` frames. The observed times including the Playwright checks were 28, 33, 31, 27, 22 and 26 ms in alternating join and leave order. The timings include test overhead and depend on the local setup.

During another visit we left the dashboard and assessor overview open in two other Technology contexts. Neither received a presence frame or sent a business GET.

## Screenshots

| Screen | 1366 × 768 | 1536 × 864 | 1920 × 1080 |
|---|---|---|---|
| S03 alone | [1366](../../screenshots/presence/alone-1366.png) | [1536](../../screenshots/presence/alone-1536.png) | [1920](../../screenshots/presence/alone-1920.png) |
| S03 one colleague | [1366](../../screenshots/presence/one-1366.png) | [1536](../../screenshots/presence/one-1536.png) | [1920](../../screenshots/presence/one-1920.png) |
| S03 two colleagues | [1366](../../screenshots/presence/several-1366.png) | [1536](../../screenshots/presence/several-1536.png) | [1920](../../screenshots/presence/several-1920.png) |
| S04 individual | [1366](../../screenshots/presence/individual-1366.png) | [1536](../../screenshots/presence/individual-1536.png) | [1920](../../screenshots/presence/individual-1920.png) |
| S04 group | [1366](../../screenshots/presence/group-1366.png) | [1536](../../screenshots/presence/group-1536.png) | [1920](../../screenshots/presence/group-1920.png) |
| S05 replacement | [1366](../../screenshots/presence/replace-1366.png) | [1536](../../screenshots/presence/replace-1536.png) | [1920](../../screenshots/presence/replace-1920.png) |
| S06 details | [1366](../../screenshots/presence/details-1366.png) | [1536](../../screenshots/presence/details-1536.png) | [1920](../../screenshots/presence/details-1920.png) |
| S07 termination | [1366](../../screenshots/presence/terminate-1366.png) | [1536](../../screenshots/presence/terminate-1536.png) | [1920](../../screenshots/presence/terminate-1920.png) |
