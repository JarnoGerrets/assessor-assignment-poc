# Live Chromium and SignalR verification

The browser used the actual application on local TLS ingress
`https://localhost:18496`. The rehearsal ran the pinned application
revision `231f335532f1f545491a184148c7510ec023275d`, a reverse proxy,
MariaDB 11.4.10, both .NET source publishers, AssessmentConsumer and the
Service Bus Emulator. Browser automation ran from a separate clean Windows
worktree with Node 24.14.1, Playwright Core 1.58.2 and full Chromium
145.0.7632.6. The Chromium contexts used `ignoreHTTPSErrors: true` for the
local test certificate. The Node HTTP observations and Python deployment
checks validated the rehearsal certificate through its generated CA.
See [deployment and digests](deployment.md).

## Committed deployed browser suite

At 02:32:57 CET on 30 December 2026, the following command passed with
exit 0 after 82.51 seconds. The command ran with `CHROME_PATH` pointing
at the full pinned Chromium executable, as shown in the testing guide.
It emitted ten PASS checks and had no uncaught page exceptions. Its
duration covers setup and recovery with other validation activity ongoing.
Keep the [prepared rehearsal](deployment.md#reproduction-and-recorded-outcomes)
running through both browser checks. Run these commands from the pinned
application worktree with the same `$url`, `$project` and `$ca`.

```powershell
npm.cmd ci --prefix tools --ignore-scripts --no-audit --no-fund
npm.cmd run browser:install --prefix tools
$env:CHROME_PATH = node -p "require('./tools/node_modules/playwright-core').chromium.executablePath()"
node tools/validate_deployed_browser.mjs --url $url --project $project --ca $ca --date 2026-12-14
```

| Scenario | Expected and observed result |
| --- | --- |
| Dashboard, sessions, roster and `Beoordelaars` | All views loaded. The dashboard API returned the configured 14 December 2026 reference date. Reload restored the selected demo identity in each Chromium context. |
| HTTPS, WSS and same-domain updates | Both independent contexts joined the session. A browser-generated individual assignment emitted a scoped SignalR change that induced a roster read in the second context. The transfer produced confirmed feedback with the same event ID. |
| Management and results | Chromium submitted the initial assignment and displayed S08. The suite used direct HTTP commands for correction, replacement and termination, then checked the browser history and audit disclosures. The supplemental lifecycle below exercises the corresponding browser submits. |
| Transfer controls and source mutations | The private consumer rejected the operation and returned failure feedback in `Failure` mode. It applied the operation and withheld feedback in `Silent` mode. Targeted retry confirmed the same original event in both cases. Both source mutation endpoints triggered automatic termination, history and confirmed transfer. The suite restored the source flags and consumer mode. |
| API restart and presence | Both Chromium contexts reconnected over WSS, received another Ready frame and restored presence after a restart of the isolated central API. The sampled persisted transfer kept its event ID and status. |
| 300 browser assignments | The enlarged synthetic source roster contained 300 distinct IDs. Chromium submitted exactly those 300 IDs in the group dialog. All 300 succeeded and queries returned 300 active assignments, 300 audit rows, 300 revision-1 rows and 300 outbox rows. |
| 299/300 and targeted recovery | A temporary MariaDB trigger generated error 1205 for the 150th participation. The browser displayed 299 successful assignments and one temporary write conflict. The S08 UI submitted just the failed row. All 299 successful participation/assignment/revision tuples compared equal before and after the retry, and the final four database counts each reached 300. The trigger and source fixture override were removed. |

Raw output remains in the browser worktree's ignored
`.artifacts/p46-deployed-browser.log`. The source proxy substituted the
300-participant roster for this case. It used the real API, confirmation
dialogs, database, outbox and recovery UI. The test did not time the
individual bulk operations.

## Supplemental browser lifecycle

A supplemental run started at 02:36:20 CET and passed with exit 0 after
25.54 seconds. It used the real browser controls for every assignment
write. Read-only HTTP observations checked the exact browser request,
result, revision, event and persisted history. Use the same committed
app and prepared rehearsal when executing the
[supplemental script](verify_browser_lifecycle.mjs) from the worktree.

```powershell
node (Join-Path $evidenceRoot 'verify_browser_lifecycle.mjs') $url $ca $project .artifacts/lifecycle
```

| Browser action | Expected and observed result | Elapsed to response headers |
| --- | --- | ---: |
| S04 `Toewijzen` | Keyboard opened the dialog for the selected participant. The click submitted the explicit assessor choice. S08 displayed `Beoordelaar succesvol toegewezen`, revision 1. | 126 ms |
| S05 `Vervanging` | The reason field was required to enable confirmation. The POST contained the expected active assignment, revision and different assessor. S08 displayed `Beoordelaar succesvol vervangen`, revision 2. | 209 ms |
| S05 `Correctie` | A separate reason and assessor were submitted in the correction dialog. S08 displayed `Toewijzing succesvol gecorrigeerd`, revision 3. | 191 ms |
| S07 `Beëindigen` | The user acknowledged the end of the relationship and entered a reason. The browser POST identified the current assignment and revision. S08 showed `Toewijzing succesvol beëindigd`, revision 4. | 128 ms |

These are individual diagnostic observations from Playwright click start
until both the click and response headers were available. They include
automation overhead and occurred alongside other validation activity.

S06 showed no active assessor, three ended relationships and four
audit entries in `Wijzigingsoverzicht`. The two replacement boundaries
matched the predecessor end and successor start timestamps exactly.
Actor and reason were checked on the actual screen and in the history
response. All four revisions reached `Bevestigd` with the corresponding
event ID. The dashboard returned a fixed `Demodatum` of 14 December 2026.
Association, audit and browser-rendered feedback timestamps remained on
the 30 December run clock. An independent SQL read joined
`FeedbackReceipts.OriginalEventId` to `OutboxMessages.EventId`, also
matching participation and revision. The four events and feedback used
the actual technical timestamps. Publication was 89–185 ms after event
creation, and successful feedback receipt was 205–431 ms after event
creation in this sample.

The [clock evidence](browser-clock.csv) contains the four matched
records. The read used `JSON_VALUE(Payload,'$.occurredAt')` and converted
the database's .NET UTC ticks with
`FROM_UNIXTIME((ticks - 621355968000000000) / 10000000)` in MariaDB.

Three Chromium contexts used `Demo Technology`, a same-domain colleague
and a different domain. The test followed a dashboard card into the
session, used Back, loaded the roster deep link and confirmed identity
after reload. A selected row remained selected when hidden by search.
`Escape` canceled the change dialog and returned focus to its opening
control. The same-domain colleague's search input survived one assignment
notification and one roster GET. The separate domain context received
zero change hints and sent zero API GETs over that observation window.
A separate scoped roster read returned the expected 404. The colleague's
departure removed presence from the observing session.

The three modal captures were checked at 1366×768, 1536×864 and
1920×1080. The sample had no dialog viewport overflow, visible text
clipping or overlap. The script observed zero page exceptions, console
errors and unsuccessful HTTP responses in those browser contexts. One
navigation canceled an in-flight browser read with `net::ERR_ABORTED`.
The negative cross-domain 404 came from a separate Node request.

The first supplemental launch used Playwright's default headless shell
path, which was absent because the repository installs full Chromium.
The next attempt assumed a separate detail URL hash. The documented
session hash reopened the roster on reload, and the run then used its
`Details` action. Both corrections affected the verification script.
A diagnostic attempt left an active synthetic relationship in the
disposable rehearsal before the successful run selected a fresh
participation. The database is reserved for teardown after the audit.

[Replacement, 1366×768](browser-replace.png) ·
[Correction, 1536×864](browser-correct.png) ·
[Termination, 1920×1080](browser-terminate.png) ·
[History, 1920×1080](browser-history.png) ·
[Machine-readable lifecycle](browser-lifecycle.json).

## Assessor overview and competing proposal

The final version of the supplemental script ran at 02:39:51 CET and
passed with exit 0 in 19.15 seconds. In `Beoordelaars`, entering an
employee number and submitting with Enter showed the intended assessor.
The workload count agreed with the HTTP view. The browser sorted on
`Actieve toewijzingen`, used `Bevoegd voor` and cleared the filters
with `Wissen`.

The first user made an S04 proposal for two explicitly selected rows.
One proposed assessor covered both. A same-domain colleague entered the
session. The proposal retained both rows and the observing context
made zero API GETs for the presence change. The colleague then opened
S04 and submitted an assignment to one of the proposed participants.
The observer's real-time proposal changed to `1 geselecteerde deelnemer`.
The review checkbox remained unchecked and confirmation was disabled
until review. The first user canceled their unsubmitted proposal.

The preliminary extended runs exposed two test-script assumptions. The
assessor form performs search on submission, and the singular proposal
label includes `geselecteerde`. The final run exercised the exact UI
behavior. All browser contexts were closed. The lead retained the
dedicated rehearsal for final cleanup. [Structured proposal evidence](browser-proposal.json).
