# Frontend foundation — POC-03

Implements [issue #15](https://github.com/JarnoGerrets/assessor-assignment-poc/issues/15) against the [HTTP contract](http-api.md) merged in PR #48. Assets live under `src/AssessorAssignment.Api/wwwroot`, using HTML, CSS and native JavaScript modules. There is no npm installation, frontend framework or build step.

## Live screens

[Session presence](demo/presence.md) shows colleagues in S03 through S07. The same SignalR connection delivers a separate status update to the current screen and open dialog. This feature requires the real API. The walkthrough includes the optional Technology users, lifecycle, screenshots and measurements with 300 participants.

[S01 Dashboard](demo/dashboard.md) is the default screen. `js/dashboard.js` reads the scoped dashboard through the same client as S02, with shared progress indicators, domain changes, SignalR refresh and an explicit example clock. See the [walkthrough](demo/dashboard.md) for measurements and screenshots at 1366, 1536 and 1920 pixels.

[POC-27 transfer feedback and recovery](transfer-feedback-ui.md) describes the current S06 and S08 behaviour, interactive examples, screenshots and measurements. Earlier validation records below refer to their respective development phases.

[Phase 4](phase-4.md) describes the default same-origin SignalR client, current S06 data from the roster, selection and confirmation rules, and the isolated browser test. The preview and example flows below remain useful for testing the UI independently.

[Beoordelaars](demo/assessors.md) uses `client.getAssessors(q)` and the existing user context. Search runs on the server. Filtering by assessment and sorting run on the current response. The walkthrough covers the live scope, shared example state, screenshots and measurements.

## Preview

From the repository root, with Python 3 installed:

```powershell
python tools/preview_frontend.py
```

Open <http://127.0.0.1:8765/> for the default **HTTP** mode. Without an API connection, this intentionally displays a loading error with a retry button.

Open <http://127.0.0.1:8765/?adapter=examples> to enable **example mode**. The yellow notice identifies it. The preview serves the unchanged contract fixtures from `docs/examples`. User discovery reads `users-response.json` and the adapter initializes assignment state from the baseline source facts in `scenarios.json`. The source facts contain sessions for Technology and Business. The remaining domains display a message that example data is unavailable.

When a real API is available, the preview can proxy GET requests on the same origin:

```powershell
python tools/preview_frontend.py --api-url http://localhost:5000
```

Replace the origin with the API's actual listening address. The proxy preserves `X-Demo-User-Id`, HTTP status and JSON errors. Use the API's HTTPS origin if its HTTP listener redirects to HTTPS; local certificate trust must be configured separately. The preview binds only to `127.0.0.1`, exposes the frontend and JSON examples, and does not expose a repository directory listing. Stop it with Ctrl+C. `--port` changes its port. It is an isolated development tool, not production static hosting, authentication or a business endpoint implementation.

## Scope and design

The reference was the supplied `Windesheim_demo_v2.html`, found locally in Downloads. The shell retains its purple/yellow palette, Segoe UI typography, 88px header, 232px sidebar, navigation icons, spacing, rounded content panels and upper-right user selection. `images/windesheim.png` and `images/campus.png` are the two original embedded PNGs extracted without modification. The full demo, its seed records, detailed screens and localStorage persistence are not included.

The three main links are **Dashboard** (`#dashboard`, default S01), **Toetsmomenten** (`#toetsmomenten`, S02) and **Beoordelaars** (`#beoordelaars`), in that order. Tab moves through the native links with visible focus. Enter opens the destination and moves focus to the content. The active section has the only `aria-current="page"`. The header, document title and load announcement use the current screen title. A skip link and native user selector remain available.

### Assignment navigation (POC-38)

Open a session from S02 to reach **Toewijzingen** at `#toetsmomenten/{sessionId}`. Toetsmomenten stays active throughout the session.

| Screen | Session context |
|---|---|
| S03 | Participants, current assignments and selection for the chosen session |
| S04 | Assign individually or distribute a group. The group summary uses the shared participants icon and keeps existing assignments. |
| S05 | Replace an assessor or correct a relationship |
| S06 | Participation details, history and transfer recovery |
| S07 | End one or more assignments |
| S08 | Processing results and recovery for outstanding rows |

Use the details return button to go back to participants. Use **Terug naar toetsmomenten** or the active **Toetsmomenten** link to return to S02 with the applied search and filters. Browser Back and Forward follow the session hashes. Changing users clears the session, filters and selections. Dialogs and results keep their own headings within the assignment screen.

An old `#toewijzingen` bookmark opens S02. On initial load, reload and hash changes, `history.replaceState` rewrites that entry in place without a second navigation. Unknown pages still open Dashboard and malformed session IDs open S02. Initial user discovery preserves the requested session. Direct S01, S02 and S03 loads use the same bounded wait for live registration as Beoordelaars. HTTP proceeds immediately on connection failure or after 800 ms if registration is delayed, with the usual catch-up on reconnect.

**Design check for [#93](https://github.com/JarnoGerrets/assessor-assignment-poc/issues/93).** Both locally supplied copies of Functional Design v1.3 name Toewijzingen in the main menu (§6.2.1). Section 6.3 defines S03 within a selected session and directs the user there from S02. Both `Windesheim_demo.html` and `Windesheim_demo_v2.html` use a current exam ID. [#15](https://github.com/JarnoGerrets/assessor-assignment-poc/issues/15) describes the earlier shell. [#21](https://github.com/JarnoGerrets/assessor-assignment-poc/issues/21), [#23](https://github.com/JarnoGerrets/assessor-assignment-poc/issues/23), the screen descriptions here and the [HTTP mapping](http-api.md) support session-based work. None requires a separate cross-session assignment overview. POC-38 changes the menu described in §6.2.1 while retaining S03. Include this difference in the final screen comparison under [#46](https://github.com/JarnoGerrets/assessor-assignment-poc/issues/46). The source documents remain outside the repository.

The frontend browser suite exercises keyboard navigation, legacy URLs, reload, history, filters, S03–S08, dialog cancellation, errors and late responses. The assignment suite checks the rendered S04 summary path against `participantsIconPath`. The live presence suite checks independent colleagues, session changes, departures, API reads and SignalR registration. The combined check with [#102](https://github.com/JarnoGerrets/assessor-assignment-poc/pull/102) covered ordinary and targeted entry, clearing the transfer filter, S06 return and restoration of the S02 search, selection, focus and scroll position.

To repeat the combined check, start the preview on a checkout containing both changes and run `node tools/validate_frontend_browser.mjs --transfer-issues`. This option requires the targeted route from #102.

Reviewed at 1366×768, 1536×864 and 1920×1080 with the existing sidebar and no empty menu slot. Representative captures include [Dashboard](images/frontend-example.png), [S02](images/navigation-s02.png), [S03](images/navigation-s03.png), [S04](images/navigation-s04.png), [S06](images/navigation-s06.png) and [Beoordelaars](images/navigation-assessors.png).

The dropdown simulates identity. Discovery's `domainId` is display metadata; it is never sent as authorization. Actual scope enforcement belongs to the backend. There is no login, account management or SSO.

## Demo identity per tab (POC-39)

The only stored preference is the selected fictitious user's ID. For example, after selecting Demo Business the tab has this `sessionStorage` entry.

```text
assessorAssignment.demoUserId = 4ebcf281-dd97-5d80-a700-921b346341bc
```

The preference belongs to the current origin and tab session and survives F5. A duplicated tab or a tab with an opener can receive an initial copy. Later changes are independent. There is no cross-tab synchronization. The app adds no identity to the page URL and stores no domain, permissions, source records, assignments, filters or selections. Reloading resets the example simulation.

On startup the shell reads the hash and asks the current adapter for users. Only a matching ID can select an object from that response. If the ID is absent, invalid or retired, the first available user becomes the new preference. The selector and page context use that user before any scoped HTTP request, SignalR connection or presence registration. A direct `#toetsmomenten/{sessionId}` starts with that session in one transition. The first HTTP read waits up to 800 ms for live registration and starts immediately if the connection fails. Later reconnects can trigger a catch-up read.

An empty or failed directory response leaves the preference intact and starts no domain activity. Retry after an error uses a fresh directory. If storage access fails, the page still works in memory. A failed write triggers best-effort removal of the stale preference. If the browser also blocks removal, the previous value may remain until storage becomes available. Every load validates it again.

Switching users clears the previous session, filters, selections and dialogs, cancels outstanding requests and replaces the live connection. For an unavailable or out-of-scope session, both adapters show **Dit toetsmoment is niet beschikbaar voor de geselecteerde gebruiker.** Use **Terug naar toetsmomenten** to return to the current user's list. The application never tries another account to open the URL. The server continues to validate the demo header and enforce scope. This preference provides no authentication.

### Reproduce the reload

1. In the [preview](#preview), open `/?adapter=examples#toetsmomenten`, select Demo Business, open HTTP-BUS and press F5. On the central API use `/#toetsmomenten` and open ASM-004. The selector, session ID and roster should still match.
2. Visit `#dashboard`, `#beoordelaars` and `#toetsmomenten` in the same tab. Open a Technology session link while Business is active to check the neutral message and return link.
3. Run `node tools/validate_frontend_browser.mjs` with the preview running. Follow the [live test instructions](demo/presence.md#reproduce-the-live-check) for the four-tab scenario, API restarts and measurements.

On the original main revision `943289a`, refreshing a Business session issued three Technology requests and opened the wrong live connection. In the corrected live check the same session loaded in 139 ms, with one unscoped user discovery, one Business roster GET, one socket and one session registration. Both manual entry and reload used three Student calls (including session validation), one Assessor call and three roster queries. The test counts SQL for the participant IDs separately from background processing. Timing varies by environment. During API restarts the server totals can include concurrent reconnects from other tabs.

Reviewed on the standalone branch at 1366×768, 1536×864 and 1920×1080 with the menu from its main revision. See [Business after F5](images/identity-business.png), [restored Bas](images/identity-bas.png), [unavailable session](images/identity-unavailable.png) and [two colleagues](images/identity-colleagues.png).

## Extension points

| File | Responsibility |
|---|---|
| `wwwroot/index.html`, `css/app.css`, `images/` | Shared shell, original visual assets and common styles |
| `js/app.js` | Navigation, user discovery, selector and page lifecycle; inject/extend `loadPage` for later screens |
| `js/context.js` | Single active user/page, transient selections/data and request lifetime |
| `js/demo-identity.js` | Match the current directory and remember one optional tab preference |
| `js/client.js` | HTTP/example adapters, common error handling, header injection and stale-response protection |
| `js/example-assignments.js` | In-memory session and assignment state for example mode |
| `js/details.js` | Individual participation, current assessment responsibility, assignment history and audit |
| `js/components.js` | Loading, error/retry, empty and heading components; dialog cleanup |
| `tools/preview_frontend.py` | Isolated preview and optional GET proxy |

`createClient({ context })` defaults to HTTP. `getUsers()` sends no demo header. `request('/api/...', options)` captures the active user and adds `X-Demo-User-Id` for business requests. It refuses calls without a user, rejects external URLs, overrides a caller-supplied identity header, accepts an optional abort signal and preserves error status/problem details in `ApiError`. A failed HTTP call never invokes the example adapter. There is no relationship/source-record persistence in the frontend.

Every navigation or user change aborts the previous request lifetime and clears its selections and data before rendering. The shell closes open native dialogs and removes previous content immediately. `context.load(loader)` guards both success and failure against the captured lifetime, even when a transport ignores cancellation, and stores only current page data. Loaders receive the user, page, signal and client; they should return content, without writing directly to the live DOM. The shell commits that content only after the lifetime check. Long-running page work should use the provided signal and client. Native dialog elements should be used for subsequent dialogs so the shared cleanup applies.

## Validation

```powershell
node --test tests/frontend/*.test.mjs
python tools/check_http_examples.py
dotnet build AssessorAssignment.sln --configuration Release
dotnet test AssessorAssignment.sln --configuration Release --no-build
```

Node 24 runs the dependency-free frontend tests; CI runs these alongside the solution tests. They exercise all five context headers, discovery's header exception, missing context, HTTP errors without fallback, canonical example discovery, unsupported examples, cancellation and late successes/errors after switching or navigating.

With the preview running **without** `--api-url`, run the browser checks:

```powershell
node tools/validate_frontend_browser.mjs
node tools/validate_assignment_browser.mjs
node tools/validate_results_browser.mjs
```

The browser scripts use installed Chrome/Edge headlessly through the native DevTools protocol, without npm packages. Set `CHROME_PATH` if needed and `FRONTEND_URL` for another preview origin. The frontend suite checks all three destinations using Enter, Tab/focus outlines, five native-selector choices, example indicator, original images, desktop overflow, default HTTP errors without fixture requests, loading/error/retry, empty user discovery, dialog/selection/data cleanup, navigation during discovery, stale responses and the actual outgoing business-request header. Screenshots are saved to ignored `.artifacts/frontend/`. Controlled loaders and delayed transports validate the lifecycle without introducing business functionality into the production UI.

Validation on 19 December 2026: all six frontend tests, all browser checks and all 108 existing .NET tests passed (0 failed/skipped); 62 JSON files/54 exchanges passed contract validation; the Release solution build succeeded with the existing xUnit2031 warning in `DatasetIntegrityTests.cs`. An isolated local proxy check also verified canonical fixture serving, module MIME type, default HTTP errors, path isolation and upstream header/query/status/error preservation. Screenshots include `example-dashboard.png`, `example-fifth-user.png`, `example-desktop-1024.png`, `http-unavailable.png`, `loading.png` and `page-error.png`.

The [HTTP-unavailable state](images/frontend-http-error.png) also shows the current shell. Additional captures remain in `.artifacts/frontend/` and can be regenerated with the browser command above.

## Backend handoff

At the implementation baseline `b3cc83c`, `Program.cs` serves health/OpenAPI and configures existing infrastructure; it does not serve this shell or implement `/api/users` or the business routes. Static hosting and central API startup remain Bas's work. No changes were made to API startup, services, migrations, messaging or persistence.

Backend integration still needs same-origin frontend hosting and `GET /api/users` with the fixed user/domain mapping, followed by server-side scope enforcement for future business routes. Backend hosting should map `/` to `wwwroot/index.html` and serve its module/CSS/image assets. Example mode additionally needs the development-only `/examples/` mapping if used outside this preview; HTTP mode does not request example files. Frontend screenshots/tests demonstrate shell behavior and request isolation, not backend authorization or live business endpoints.


## S02 assessment sessions - POC-09

Implements [issue #21](https://github.com/JarnoGerrets/assessor-assignment-poc/issues/21), stacked on the frontend foundation in [PR #51](https://github.com/JarnoGerrets/assessor-assignment-poc/pull/51). The implementation follows the supplied `Windesheim_demo_v2.html` and the S02 screen concept in `MDO_Functioneel_Ontwerp_v1.3.docx`: existing shell, purple/yellow palette, filter fields, white table panel, tinted headings and status labels. Programme, educational period and a domain selector are omitted because the HTTP contract supplies no programme/period data and the active fictional user determines scope.

`js/moments.js` loads `GET /api/sessions` through `client.getSessions()`. `css/moments.css` styles the table, which shows the assessment code and name, type, domain, scheduled date and time or submission deadline, and assignment progress. These details distinguish moments that share an assessment. The chevron is a native link with a hit area across the row. Its accessible name includes the assessment, type, time and domain. SessionId is used internally in the route. Times and snapshot dates use Europe/Amsterdam.

Use Toepassen or Enter in the search field to combine a trimmed, case-insensitive code/name search (`q`), `readiness` and the optional dashboard `selection` with AND. Wissen clears all three. Back from S03 preserves them. Switching users clears them. Filtering preserves the session counts. **Nog toe te wijzen** selects scheduled sessions with known gaps, including submissions regardless of date. **Met aandachtspunten** shows each scheduled gap and all independent reasons under the assessment name. Completed and cancelled sessions appear here only for independent reasons. The unfiltered list retains their actual progress. The [example adapter](../src/AssessorAssignment.Api/wwwroot/js/example-assignments.js) derives both lists and card totals from the same in-memory overview. An unknown scheduled gap disables the workload link. An incomplete completed or cancelled session leaves that link available. Loading replaces previous rows immediately. Failures show an error and retry while retaining the applied filters. Empty results, missing counts (`Voortgang onbekend`), missing time (`Tijdstip onbekend`), incomplete source information and unavailable example domains have separate presentations.

The filter keeps its server readiness values and existing labels. S02 and S03 use the same progress component to present valid assignments out of the known number of enrolled participants. A partially assigned session shows a labelled progress bar. Zero assignments use neutral text and full assignment uses green text with a checkmark. Empty sessions, unavailable source data and unknown progress each have a separate message.

Opening a row navigates to `#toetsmomenten/{SessionId}`, now implemented as S03 below. The native return link and browser Back preserve the applied overview filters in memory. A reload starts with default filters. User switching clears filters, selected SessionId and old page data, replaces the current session URL, aborts pending requests and rejects late responses even if the transport ignores cancellation. Each subsequent HTTP request carries the current `X-Demo-User-Id`; frontend domain metadata does not authorize HTTP results.

### S02 verification and evidence

Run the validation commands above. The existing browser script now also exercises S02 at 1440px and 1024px, keyboard row opening, visible focus, code/name search, combined filters, reset, empty results, separate SessionIds and browser Back. Controlled HTTP transports render all four existing session snapshots (`sessions-response`, `sessions-after-bulk-response`, `sessions-fully-assigned-response`, `sessions-incomplete-response`) without changing production fixtures or exposing a second dataset. They check all five readiness states, accessible progress, missing counts/time, loading, errors/retry with filters retained, context header changes and late responses from the previous user. Missing-time coverage derives an incomplete case from the existing snapshot solely inside the test.

Retained screenshots: [baseline overview](images/s02-overview.png), [partial assignments](images/s02-partially-assigned.png), [fully assigned](images/s02-fully-assigned.png), [incomplete source](images/s02-incomplete-source.png), [empty results](images/s02-empty.png), [HTTP failure](images/s02-http-error.png), [session boundary](images/s02-session-boundary.png), [1024px overview](images/s02-desktop-1024.png). Additional generated screenshots remain in ignored `.artifacts/frontend/`.

Backend dependencies remain same-origin static hosting, `GET /api/users`, and scoped `GET /api/sessions` with `q`/`readiness`, stable ordering, counts, snapshot date and authoritative readiness per `http-api.md`. The backend must enforce the user/domain mapping and scope before returning session metadata/counts. Browser checks use fixtures and controlled transports; they do not prove live backend authorization or live API interoperability. No additional backend route is needed for this overview. Participant reads belong to #23 and its backend dependency.


Validation on 19 December 2026 for POC-09: 11/11 frontend tests, the complete browser checks, 62 JSON files/54 contract exchanges and 108/108 Release .NET tests passed (0 failed/skipped). Release build succeeded with only the pre-existing xUnit2031 warning in `DatasetIntegrityTests.cs`. Screenshots were visually reviewed against the supplied demo and FO S02; the display intentionally omits unsupported programme/period fields and uses the contract's fictional session records.

## S03 participants - POC-11

Implements [issue #23](https://github.com/JarnoGerrets/assessor-assignment-poc/issues/23), based on S02 in [PR #52](https://github.com/JarnoGerrets/assessor-assignment-poc/pull/52), which depends on the shell in [PR #51](https://github.com/JarnoGerrets/assessor-assignment-poc/pull/51). Required merge order: #51, #52, then the participants PR. Until those dependencies merge, the participants PR targets `feature/poc-09-assessment-sessions`; retarget to `main` and add `Closes #23` after its parents merge.

S03 shows the assessment, time or deadline, domain and the same progress component as S02 in a compact session summary. The accessible progress bar accompanies the numeric label for partial assignment. Search, filters and a compact action toolbar sit above the participant table. The toolbar shows one shared explanation for unavailable actions. Clicking a selectable participant row toggles its checkbox, and the **Details** button in the **Actie** column opens the individual participation. The return link and browser Back preserve S02 search and readiness filters.

The loader uses `client.getParticipations(SessionId)` for `GET /api/sessions/{id}/participations`, including the active `X-Demo-User-Id`. The contract supplies all unpaged rows and unfiltered session counts in one snapshot. Search/filtering runs locally over this snapshot with the contract's trimmed, case-insensitive substring/AND semantics; there are no duplicate per-filter HTTP reads or recalculated readiness counts. The client also supports the agreed `q`, `assignmentFilter` and `assessorId` HTTP queries for future callers. `assigned` means an active relationship, including invalid relationships; `notAssigned` means enrolled without an active relationship; `withdrawn` uses enrolment status. Assessor choices come from current relationships in the received snapshot.

Example-mode reads project current state for the requested session and fictional user's domain. At startup these reads match the canonical main session, resit and Business participant snapshots. Portfolio is present in the source facts and has zero participants. The HTTP adapter continues to use the configured API.

Rows and the reusable `createParticipantSelection` model use ParticipationId. StudentId, revision, active assignment identifiers and source fields remain in the internal snapshot for later commands, without visible technical columns. Nullable source identity, counts and time have explicit unknown labels; incomplete source information is announced. Session readiness is authoritative and distinct from release permission. Empty sessions, empty filtered results, loading and HTTP errors are separate states. The shell clears content and shared selection on navigation/user switch and rejects late responses even from a transport that ignores cancellation.

Select-all selects or clears only visible enrolled participants. Explicit selections outside that group remain selected, are counted and participate in action validation. Resetting filters preserves selection. Selectie wissen clears the complete selection. Withdrawn rows remain available for Details and are individually selectable for termination when the API permits closing an active assignment.

`actionAvailability` checks the backend `availableActions` and the current relationship on every selected row. Disabled buttons have visible, accessible explanations. Assignment opens S04. Replacement, correction and termination open S05/S07 as described below. Details opens S06 for the clicked participation independently of the bulk selection.

### S03 validation and evidence

Run the validation commands above. Six additional Node tests cover query contracts, canonical examples, domain mismatch, same-student attempts, search/combined filters, selection, hidden selections, mixed/withdrawn/server-denied actions, HTTP failures and late session/user responses. The browser script exercises real S02-to-S03 navigation, selected SessionId/header, assigned/unassigned/withdrawn/resit rendering, filters/reset, individual/select-all/clear/hidden selections, action boundaries without HTTP writes, empty/incomplete/error/retry states, return-filter preservation and stale response isolation. Mixed and incomplete cases are derived from existing snapshots only inside tests; production fixtures are unchanged. Browser checks use controlled transports and do not establish live API authorization.

Retained browser captures: [overview](images/s03-overview.png), [hidden mixed selection](images/s03-hidden-mixed-selection.png), [open selection and prepared action](images/s03-unassigned-selection.png), [empty filter](images/s03-empty-filter.png), [empty session](images/s03-empty-session.png), [incomplete source](images/s03-incomplete-source.png), [HTTP failure](images/s03-http-error.png), [loading](images/s03-loading.png), [1024px desktop](images/s03-desktop-1024.png). Full-page S03 captures retain the table below the session metadata. They were visually reviewed against the demo and FO S03.

Backend dependencies: same-origin static hosting, user discovery, scoped session-list reads and `GET /api/sessions/{id}/participations` with the agreed snapshot, source/validity/action semantics and server-side domain enforcement. No backend endpoint, authorization, database or messaging change is included. Assignment/replacement/termination/history integrations remain #25/#30/#32; see [group creation](#s04-group-assignment-poc-22) for #34.

Validation on 19 December 2026 for POC-11: 17/17 frontend tests, the complete browser checks, 62 JSON files/54 contract exchanges and 108/108 Release .NET tests passed (0 failed/skipped). Release build succeeded with the pre-existing xUnit2031 warning in `DatasetIntegrityTests.cs`. These results cover the frontend and agreed example contracts; live backend interoperability remains dependent on the read endpoints and hosting above.

## S04 individual assignment (POC-13)

S03 opens S04 for exactly one enrolled participant with the API-provided `assign` action and no active assignment. The modal follows the original Windesheim demo and Functional Design v1.3 S04: assessment/session context, student identity, qualified candidate selector and explicit confirmation. Multiple selected participations use the group dialog below.

`assign.js` owns the modal and result wording. Candidates come exclusively from `GET /api/participations/{id}/candidates`; the confirmation uses that snapshot's revision. `client.assign` sends the common `{ items: [{ participationId, assessorId, expectedRevision }] }` command with the active `X-Demo-User-Id` and a fresh UUID `Idempotency-Key`. No draft is saved. The backend must recheck authorization, enrollment, eligibility, active relationships and revision atomically.

Confirmation locks all inputs and Escape until processing and authoritative refresh complete. Closing a modal or switching context does not imply backend rollback. Context changes close and remove the modal; late GET/POST responses cannot render in the next context. Cancel/Escape before submission restore the initiating button. After refresh, focus moves to the equivalent action when still enabled or the refreshed participant section. Failed refresh keeps confirmation locked and instructs the user to reload before retrying.

S04 passes the original CommandResult and the confirmed candidate to the S08 result handler. An HTTP or connection failure reports an uncertain outcome and refreshes authoritative state before another dialog can submit.

Example mode supports successive S04 assignments using each participant's current revision and the assessors certified and qualified for the exact assessment. Controlled HTTP browser tests exercise a qualification change during confirmation. The preview forwards POST bodies and both context and correlation headers when configured with `--api-url`.

Validation commands:

```powershell
node --test tests/frontend/*.test.mjs
python tools/preview_frontend.py --port 8766
# In another terminal:
$env:FRONTEND_URL = 'http://127.0.0.1:8766'
node tools/validate_frontend_browser.mjs
node tools/validate_assignment_browser.mjs
```

20 frontend tests pass. Both browser suites pass, covering modal opening/loading, eligible candidates, empty/error states, missing selection, command body/headers, success and transfer wording, stale revision, revoked qualification, duplicate clicks, cancel, keyboard/Escape/focus, user switches and late candidate/command responses, HTTP errors without fallback and connection uncertainty. Screenshots: [candidates](images/s04-candidates.png), [success and refreshed state](images/s04-success.png), [loading](images/s04-loading.png), [empty candidates](images/s04-empty.png), [retrieval failure](images/s04-error.png).

Backend dependencies remain the documented candidate/assignment routes, authoritative participant/session reads, server validation and local persistence/transfer processing. This frontend does not implement these endpoints or messaging behavior.

Release validation for POC-13: contract validation passed (62 JSON files, 54 exchanges and 4 typed contract tests); Release build succeeded; all 108 solution tests passed with no failures or skips. The existing xUnit2031 warning appeared during the initial contract-test build. These checks do not prove live backend mutation or messaging behavior.


## S04 group assignment (POC-22)

Open **DEMO-BULK** in Technology with the [example adapter](#preview). Five active relationships and 25 open participations share a session. The withdrawn participant is excluded. Select several open rows, or use **Resterende deelnemers toewijzen** next to progress. **Alle deelnemers toewijzen** appears when no active relationship exists. Both buttons use the complete, unfiltered roster. A single explicit selection still opens individual S04. An incomplete roster, hidden assessor or inconsistent count disables automatic distribution. An individually eligible row remains assignable.

### Proposal and adjustments

[distribute.js](../src/AssessorAssignment.Api/wwwroot/js/distribute.js) retains the algorithm from [#65](https://github.com/JarnoGerrets/assessor-assignment-poc/pull/65). It orders IDs consistently and balances the resulting totals across the selected assessors, including existing active relationships in this session. Progress counts valid assignments. An invalid active relationship still contributes to workload and stays outside the command.

Select all four demo assessors. Existing loads of 4, 1, 0, 0 give 4, 7, 7, 7 new rows. Increase the first quantity to move one from the heaviest eligible donor. Decreasing uses the lightest eligible recipient. Both prefer the shortest path, including indirect moves. A change pins the new quantity. Search the collapsed individual distribution by name or number to make a manual choice. The buttons protect individual choices and other pinned quantities. Infeasible edits are blocked. **Opnieuw evenredig verdelen** asks before clearing both kinds of adjustment and keeps the selected assessors.

### Refresh and recovery

[bulk-proposal.js](../src/AssessorAssignment.Api/wwwroot/js/bulk-proposal.js) matches one session candidate response by participation ID and checks active IDs and revisions against the roster. A mismatched read blocks submission. Each row keeps its own eligible set. [bulk-assignment.js](../src/AssessorAssignment.Api/wwwroot/js/bulk-assignment.js) retains the original group across SignalR refreshes and reconnects. Later enrolments stay outside it without a prompt. Withdrawals and competing assignments remove affected rows. Changed revisions, eligibility or workload require review. The dialog keeps valid manual choices and feasible pinned quantities in edit order. A failed refresh blocks confirmation until current data is available.

Only confirmation sends a single [assignment command](http-api.md). The server checks source facts again and serializes writes per participation. Simultaneous disjoint groups can produce a less balanced combined outcome. See [transaction and source timing limits](phase-5.md#database-invariants-and-concurrency). S08 keeps its original results. Recovery reads fresh facts for the selected scoped failures, carries only their choices into group recovery and requires a new confirmation. If the response was lost, S03 compares the submitted rows with the roster. Only still-open rows at the original revision are offered again. There is no automatic replay.

### Browser evidence

| Scenario | Current capture |
|---|---|
| Filtered S03 and complete scope | [1366 × 768](images/poc22-s03-remaining-1366.png) |
| Automatic proposal and quantity change | [Automatic](images/poc22-quantities-automatic-1366.png) and [manual](images/poc22-quantities-manual-1366.png) |
| Individual edit and single scroll area | [1920 × 1080](images/poc22-quantities-individual-1920.png) and [1366 × 600](images/poc22-scroll-after-s04-250-1366x600.png) |
| Live qualification change requiring review | [S04](images/poc22-live-review.png) |
| Live 300-row proposal and one temporary conflict | [S04](images/poc22-live-300.png) and [S08](images/poc22-live-299.png) |

Run the three preview suites above and the [live suite](phase-4.md#reproduction). The latter uses actual Chromium, the central API, SignalR, MariaDB and the assessor service. The standard fixture only has 29 enrolled students. The large case therefore supplies distinct student records via a controlled HTTP source, with broker delivery disabled for that case. The separate source mutation tests use the isolated Service Bus emulator.

The 300-row test measures requests after the roster is ready. It counts browser traffic, requests to the controlled student server and assessor API endpoint logs separately. The table excludes initial navigation, hub traffic, recovery and subsequent refreshes.

| Phase | Browser | Student source | Assessor source |
|---|---|---:|---:|
| Open S04 and select two assessors | 1 session candidate GET | 1 | 1 |
| Confirm the 150/150 proposal | 1 assignments POST | 1 | 1 |

A MariaDB trigger injects error 1205 for row 150. S08 reports 299 processed and offers just the failed row. A fresh confirmation sends one row with a new key. The test verifies 300 active relationships, audit entries, revision counters at one and outbox records at revision one. A separate run adds two open rows alongside 300 active assignments, then a late enrolment. S03 shows 302/303 and the original 300 IDs and revisions remain intact.

## S08 processing results (POC-15)

S04, S05 and S07 open the reusable S08 screen with the returned operation snapshot. A single processed row shows the action, student, available assessor names and the separate transfer status. The result table is collapsed for successful groups. A mixed or failed operation shows the failed rows and their reasons immediately, with remaining rows in a separate disclosure. Unchanged and skipped rows are labelled according to the HTTP summary and result rows.

The HTTP `RowResult` contains an assignment ID and the transfer status. The dialogs retain the selected assessor and, where available, the assessor from the relationship targeted by the confirmed command. S08 matches the command data by `rowIndex` and `ParticipationId` and displays the names for processed rows with a scoped student. For a failed group creation it also displays the submitted choice under **Bevestigde keuze** when the scoped student and command row match. This works with both adapters. Standalone contract examples have no confirmed command metadata, so S08 displays the available student, registration and transfer information.

Only scoped failed rows can enter the recovery selection. Single-row recovery refreshes the participation, checks current actions and requires explicit confirmation. Eligible failed rows can also be taken back to S03. Returning refreshes the origin with GET, keeping the S03 filters or reopening the same participation in S06. Failed, unchanged and skipped rows contribute no new transfer. Only processed rows enter the external totals and the separate transfer recovery selection. User switching clears the screen and drops delayed responses.

To view read-only contract results, open a Technology Systems Design session with `?adapter=examples&tools=s08` and expand **S08-testvoorbeelden** below the participant table. The tool displays the existing canonical results and transfer examples independently of the current demo assignments. For interactive recovery use the [feedback demo](transfer-feedback-ui.md) and submit a command.

Validation: `node --test tests/frontend/*.test.mjs` (22 tests); `node tools/validate_results_browser.mjs`, `node tools/validate_assignment_browser.mjs`, and `node tools/validate_frontend_browser.mjs` with the preview server and FRONTEND_URL set. Contract validator checks 62 JSON files and 54 exchanges. Release build succeeds with the existing xUnit2031 warning. Retained S08 captures: [mixed](images/s08-bulk-result.png), [redacted](images/s08-redacted-result.png), [awaiting feedback](images/s08-awaiting.png), [failed external delivery](images/s08-transfer-failed.png). Browser validation covers summary rendering, failed reasons/selection, redaction, external/local separation, keyboard access, live announcement markup and return reads without POST; existing S04 checks cover confirmation, connection uncertainty, duplicate clicks and stale user responses.

PR dependency: parent `feature/poc-13-individual-assignment` (PR #54), itself dependent on POC-11. Merge ancestors in dependency order, then POC-13, then POC-15; retarget to main after dependencies merge and add `Closes #27` at that point.

Final POC-15 validation (19 December 2026): Release tests passed 108/108, zero failed/skipped. Release build passed; all 22 frontend tests, three browser suites and contract validation passed.

## S05 replacement and correction, S07 termination (POC-18)

In S03, select a participation or filter by current assessor and use the table checkbox to select the applicable group. The dialog starts with exactly the selected ParticipationIds, including any selections outside the current filter. Its checkboxes let the user confirm the whole selection or narrow it to a subset. Each row shows the student, the resit indicator where applicable and the current assessor. Open **Beoordelaar wijzigen** in S03 or S06 and select **Vervanging** when circumstances changed or **Correctie** when the original assignment was wrong. The available types depend on the selected rows. After choosing a type, select the new assessor and enter the required **Toelichting**. S07 keeps **Beëindigen** as a separate action and explains what happens to the current assignment.

S05 reads `GET /api/participations/{id}/candidates?purpose=replace` or `purpose=correct` for every selected row. It offers the candidates eligible for all confirmed rows and excludes each row's current assessor. If any candidate snapshot has a different revision or active assignment ID, the user must review current data before confirming that row. S05 submits to `POST /api/assignments/replace` with the selected `kind`. S07 submits to `POST /api/assignments/terminate`. Both transmit `participationId`, `expectedRevision`, `expectedActiveAssignmentId` and the trimmed `reason` on every row. Each confirmation receives a fresh correlation key and locks the dialog until the outcome arrives.

Cancellation restores focus to the initiating control. With a command result, focus moves to S08, which displays local results and external transfer separately. Returning refreshes participants and restores the list filters. Recovery reads the current participation and is limited to the failed rows selected in S08. If its active assignment has changed, return to the list to review the new relationship. An unknown command outcome triggers a fresh read before further confirmation. Domain changes close the dialog, clear selection and disregard earlier responses.

S06 calls `openParticipationChange({ client, context, session, participation, kind, onResult, trigger })` from `js/change.js` with its exact participation. It supplies the S08 handoff and a focusable return destination. Live replacement, correction and termination depend on #29.

### Example walkthrough

Start the preview and open `/?adapter=examples`. In Technology, open the 21 December HTTP-SYS session and assign Alex Example to Ada, Ben and Cato one at a time. Return from S08 after each assignment to see the progress update. Select Ada again to replace Alex with Blair, then correct the assignment to Casey. Terminate Ada's assignment and assign a new assessor. Select all three current assignments to change them together, or clear a checkbox in the dialog to exclude a participant. Switching to Business shows an independent session and assignment state. Reloading resets the demo.

The original adapter switched from a global assignment flag to a single predefined lifecycle and accepted only predefined command bodies. This left other participants and subsequent actions without a matching fixture. The example adapter now computes reads and results from state keyed by ParticipationId. It checks scope, enrolment and assessment policy, certification, exact qualification, revision and active relationship before changing a row. A successful change closes any prior relationship, creates a new relationship ID when needed and increments the participation's revision once. S08 reports a separate simulated pending transfer event per success. Simulated external feedback is available through the read-only S08 examples.

Browser captures from the canonical example and controlled HTTP runs are available for [S05 individual replacement](images/s05-replacement.png), [S05 explicit subset](images/s05-explicit-subset.png), [S07 termination](images/s07-termination.png) and [S08 mixed change result](images/s08-mixed-assignment-change.png).

### Validation

Run the frontend and Release commands above. Run `./tools/Validate-HttpContract.ps1` for both fixture consistency and typed HTTP validation. With the preview running, run all three browser suites.

```powershell
node tools/validate_frontend_browser.mjs
node tools/validate_assignment_browser.mjs
node tools/validate_results_browser.mjs
```

Validation on 21 December 2026 passed 26 Node tests and all three browser suites. The HTTP validator passed 62 JSON files, 54 exchanges and four typed contract tests. The Release build succeeded and the complete Release .NET suite passed 118 tests with zero failures or skips. The S04/S05/S07 browser suite covers both dialogs, current-assessor exclusion, candidate intersection, blank reasons, cancellation and focus, duplicate confirmation, stale active relationships and revisions, S08 mixed and failed-row recovery, correction from a details trigger, uncertain outcomes with a failed read, and domain switching during candidate and command requests.

### Acceptance screenshots

The browser comparison uses the original draft at `015d50a` and the revised screens. At 1366×768 the revised S03 shows the toolbar and the first participant rows without scrolling. Both dialogs fit at 1366×768 and 1920×1080.

| Screen | Before | After |
|---|---|---|
| S03 and action toolbar, 1366×768 | [Before](images/poc18-before-s03-1366.png) | [After](images/poc18-after-s03-1366.png) |
| S03 and action toolbar, 1920×1080 | [Before](images/poc18-before-s03-1920.png) | [After](images/poc18-after-s03-1920.png) |
| S05 replacement, 1920×1080 | [Before](images/poc18-before-s05-1920.png) | [After](images/poc18-after-s05-1920.png) |
| S07 termination, 1920×1080 | [Before](images/poc18-before-s07-1920.png) | [After](images/poc18-after-s07-1920.png) |

Acceptance validation passed 28 frontend tests, all three browser suites, the Release build and all 145 Release .NET tests after incorporating the read endpoints from #24. HTTP validation passed all 62 JSON files, 54 exchanges and four typed tests. The browser suite ran three successive assignments, replacement, correction, termination, reassignment, explicit groups and subsets, cancellation, progress updates, S08 and independent Technology and Business sessions without reloading the application.

## S06 — Deelname, toewijzingshistorie en wijzigingsoverzicht (POC-20)

Open **Details** on a participant row to see the student, assessment, session, attempt and enrolment status. The current assessor, validity, transfer status and permitted actions appear together. **Toewijzingshistorie** expands to show active and ended periods of responsibility, with start time, end time and any closure reason. **Wijzigingsoverzicht** expands independently to show the action, actor, time and recorded reason. Both sections can be empty. Times use Europe/Amsterdam.

The client uses `GET /api/participations/{id}` and `GET /api/participations/{id}/history` with the active demo user header. The current assignment is available while history loads. Before rendering the timelines, the screen checks that the responses belong to the requested participation and share a revision. It uses the contract order (start time then AssignmentId, and occurrence time then AuditId). Either read can be retried. A user switch closes the open participation, cancels in-flight reads and discards delayed responses. [HTTP contract, chapter 8](http-api.md#8-history-and-audit)

Example mode supplies both reads from the same in-memory state as S03 and S08. Every successful change adds one audit entry. Replace and correct close the preceding relationship and start the next one at the same instant, with the audit entry referring to the new relationship. Termination refers to the closed relationship. Failed and unchanged actions preserve the revision, transfer, relationships and audit. A resit has its own state even when the student number is the same. Reloading the tab resets the example session.

The current relationship offers the permitted actions from S05/S07, including termination for a withdrawn participation when allowed. Cancelling restores focus to the action. **Terug naar deelname** in S08 reloads the same participation. **Terug naar deelnemers** restores S03 search, filters and still-selectable rows, and returns focus to the original **Details** button when visible.

### Acceptance and D03

- The example browser walkthrough covers both timelines, a closed relationship and an empty history. It also checks that the original attempt and the resit of the same student show independent data.
- Browser checks cover permitted actions, cancellation and focus from S06, a withdrawn participant with an active relationship, and the S08 return to the same participation. Frontend tests compare S03, S06 and S08 through the full lifecycle and verify that failed and unchanged actions preserve the revision, relationships and audit.
- Controlled HTTP browser checks cover both endpoints and the demo-user header, separate loading states, empty history, retry, domain checks and late responses. For D03, repeat the lifecycle via the live API, including a failed replacement. Open the two attempts separately, compare the live detail and history revisions after each success and confirm that the other domain receives a not-found response on both read routes.

Live detail and history reads depend on [#31](https://github.com/JarnoGerrets/assessor-assignment-poc/issues/31). Live replacement, correction and termination depend on [#29](https://github.com/JarnoGerrets/assessor-assignment-poc/issues/29). See the [POC-27 validation](transfer-feedback-ui.md) for live history, feedback and recovery.

Run the frontend, browser, contract and Release commands above. Browser captures show the [current assignment at 1366×768](images/s06-current-1366.png), [both timelines at 1920×1080](images/s06-history-audit-1920.png), [the ended assignment at 1366×768](images/s06-ended-1366.png) and [the same student's empty resit at 1366×768](images/s06-empty-resit-1366.png).

### UX review screenshots (PR #60)

The browser comparison uses baseline `9ea1e6b`. S06 and S08 share a purple back button with a visible keyboard focus state. The browser suites cover the explicit choice in S05, the selected assessor after an HTTP or example command, all S08 result states, recovery eligibility and the return to S03 or S06. The example lifecycle also verifies that replacement and correction remain distinct audit entries.

| Screen | Before | After |
|---|---|---|
| S06 return and actions, 1366×768 | [Before](images/s06-current-1366.png) | [After](images/poc20-after-s06-1366.png) |
| S05 change form, 1920×1080 | [Before](images/poc20-before-s05-1920.png) | [After](images/poc20-after-s05-1920.png) |
| S08 individual confirmation, 1366×768 | [Before](images/poc20-before-s08-individual-1366.png) | [After](images/poc20-after-s08-individual-1366.png) |
| S08 mixed result, 1920×1080 | [Before](images/poc20-before-s08-mixed-1920.png) | [After](images/poc20-after-s08-mixed-1920.png) |

## Assignment screen consistency (POC-35)

The browser baseline at `d441faf` showed different context and button placement across the three dialogs, warning colours on valid assignments and failure colours on ordinary unassigned rows. S06 spread the assessor and transfer across a wide panel while placing the start date and validity below the assessor. S08 displayed disabled recovery actions before any failed row was selected.

The assignment screens use shared spacing, back navigation and semantic status treatments. The examples below use the same student, session and action before and after each change.

The back control sits above the content on S03, S06 and S08, aligned with the left edge and separated by 18px. S03 centres the assessment facts and progress vertically. The shared S02/S03 component uses neutral text for zero assignments, an amber bar for partial assignments and green text with a checkmark for full assignments. The browser checks the layout at both desktop sizes and keeps missing source data, unknown progress and empty sessions distinct. [Zero assignments](images/poc35-s03-unassigned-1366.png), [partial assignments](images/poc35-s03-partial-1366.png), [full assignments](images/poc35-s03-full-1920.png), [incomplete source](images/poc35-s03-incomplete-1366.png).

| Screen | Before | After |
|---|---|---|
| S03 participant list, 1366×768 | [Before](images/poc35-before-s03-1366.png) | [After](images/poc35-after-s03-1366.png) |
| S04 individual assignment, 1366×768 | [Before](images/poc35-before-s04-1366.png) | [After](images/poc35-after-s04-1366.png) |
| S05 group replacement, 1920×1080 | [Before](images/poc35-before-s05-1920.png) | [After](images/poc35-after-s05-1920.png) |
| S06 current assignment, history and audit, 1920×1080 | [Before](images/poc35-before-s06-1920.png) | [After](images/poc35-after-s06-1920.png) |
| S07 group termination, 1366×768 | [Before](images/poc35-before-s07-1366.png) | [After](images/poc35-after-s07-1366.png) |
| S08 single success, 1366×768 | [Before](images/poc35-before-s08-single-1366.png) | [After](images/poc35-after-s08-single-1366.png) |
| S08 mixed result, 1920×1080 | [Before](images/poc35-before-s08-mixed-1920.png) | [After](images/poc35-after-s08-mixed-1920.png) |

### S02 row navigation and progress

The comparison uses baseline `4142145` and the same example sessions at both widths. The browser checks pointer clicks on the left, centre and right of the same row, Tab and Enter, focus visibility, reduced motion and return with the applied search and status filter. The HTTP snapshots cover scheduled assessments and submissions, server ordering, zero and full assignment without a bar, partial assignment with a labelled bar, and messages for unavailable or unknown progress.

| Viewport | Before | After |
|---|---|---|
| 1366×768 | [Before](images/poc35-before-s02-1366.png) | [After](images/poc35-after-s02-1366.png) |
| 1920×1080 | [Before](images/poc35-before-s02-1920.png) | [After](images/poc35-after-s02-1920.png) |

The controlled HTTP screenshots show [partial assignment](images/poc35-s02-partial-1366.png), [full assignment](images/poc35-s02-full-1920.png) and [incomplete source data](images/poc35-s02-incomplete-1366.png).

### S03 participant row selection

The checkbox and the selectable cells in its row update the same selection. Hover gives selectable cells a light purple background, and a darker tint and the checked checkbox keep selected rows visible after the pointer moves away. The brief hover transition respects reduced motion. The toolbar reserves room for its controls and one line of guidance to keep rows in place when a selection changes. The existing checkbox and **Details** button retain keyboard focus and operation. Clicking the space around **Details** leaves the selection and current page as they were.

The browser checks cover both desktop sizes, multiple click positions, selection and deselection, more than one selected row, the visible selection state and the return from **Details** with valid selections intact. **Details** remains available for withdrawn participants even when their rows cannot be selected. A withdrawn participant with an active assignment can be selected individually for termination. The header checkbox still selects only visible enrolled participants.

The table headers, row backgrounds and dividers run to the inside edges of both the S02 and S03 cards. The first and last cells carry the content inset, and each card keeps its rounded corners and footer spacing. S03 uses a stronger purple tint and a 3px Windesheim-purple accent along the left edge of each selected row. The accent leaves the column widths fixed. Selected and unselected rows use distinct hover shades.

Chromium checks cover no selection, one selection, adjacent and separated selections, all selectable rows, both hover states and keyboard focus at both desktop sizes. The S03 screenshots show two selected rows and a third row under the pointer. The S02 screenshots show a focused row spanning the full table width.

| Screen | 1366×768 | 1920×1080 |
|---|---|---|
| S02 assessment sessions | [Screenshot](images/table-styling-s02-1366.png) | [Screenshot](images/table-styling-s02-1920.png) |
| S03 participant selection | [Screenshot](images/poc35-s03-row-selection-1366.png) | [Screenshot](images/poc35-s03-row-selection-1920.png) |

### Acceptance evidence

| Issue #61 acceptance criterion | Verification |
|---|---|
| Dialog structure, assessment session and participant details | S04, S05 and S07 share the heading, timestamp, identity display, field styles, validation area and fixed action footer. |
| Individual and group presentation | Individual participants have a plain identity block. Groups show a scrollable selection with a count. Reviewed 25 participants with long student and assessor names, including keyboard focus on the last row. [1366×768 capture](images/poc35-large-group-1366.png) |
| Consistent required explanation | S05 and S07 use **Toelichting**. Browser checks retain the whitespace-only validation. |
| S06 information hierarchy | Current assessor, start date, validity and external transfer are aligned in one row at both desktop sizes. The checks span active, invalid, withdrawn, unassigned and ended relationships, plus missing source data. |
| S06 action placement and independent disclosures | Actions sit below the current facts. History and audit remain independently expandable. Both were reviewed with three records. |
| Status meanings, separation and contrast | S03 has separate enrolment, assignment and validity columns. S06 and S08 keep transfer separate from validity or registration. Text identifies every state. The new status colour pairs have at least 6.26:1 contrast against their corresponding tint or white. |
| Wording and action-specific buttons | Dialogs use descriptive verbs. S05 changes the button when the selected operation changes. S07 describes its consequence in singular or plural and uses a red final confirmation. |
| Back navigation and keyboard | The three assignment views share a back control. Browser checks cover Tab, Space, Escape, cancellation and when focus returns to the originating control. |
| S08 context and relevant recovery | Individual assignment, replacement, correction and termination, group success, partial failure, full failure, unchanged and skipped rows remain covered. Recovery actions appear after an eligible failed row is selected. |
| Desktop sizes, scenarios and screenshots | Chromium was inspected at 1366×768 and 1920×1080 before and after, with a second review of the revised screens. At 1366×768 the S03 example's four participant rows are visible. Scrolling the large modal selection or both expanded S06 timelines remains vertical. |
| Regression, contract and documentation | Existing command, revision, audit, scope and selection assertions are retained, including the select-all fix. Only the presentation and browser checks changed. Bulk assignment is tracked in #34. |
