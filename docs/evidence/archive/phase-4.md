# Phase 4 · Live assignment screens

> Historical record. See the [evidence index](../README.md) for scope and reverification. [Baseline copy](https://github.com/JarnoGerrets/assessor-assignment-poc/blob/20fb6d2369aa18de3f083f29d12e77a2ec39fac5/docs/phase-4.md).

> The recorded measurements cover the original live updates. For later features see [session presence](demo/presence.md) and [transfer feedback](demo/exchange.md).

[Issue #73](https://github.com/JarnoGerrets/assessor-assignment-poc/issues/73) builds on the [phase 3 architecture](phase-3.md). One central API instance owns the hub and the [MariaDB writer](phase-5.md). Run the [three PowerShell windows](https://github.com/JarnoGerrets/assessor-assignment-poc/blob/20fb6d2369aa18de3f083f29d12e77a2ec39fac5/README.md#start-from-powershell) with a fresh database. Use the same messaging setting for all hosts. The UI and hub share the API origin. No additional service or JavaScript build is required.

## Try it locally

1. Open [Toetsmomenten](http://localhost:5140/#toetsmomenten) in three separate windows. Choose Demo Technology in A and B, Demo Business in C. Open the same scheduled moment in A and B. Use distinct browser windows so both lists can stay visible.
2. In A, select a participant without an assessor, choose **Toewijzen**, pick a candidate and confirm. B updates its progress. A keeps the result. Inspect the WebSocket messages in DevTools. Business receives no signal for this assignment.
3. In B, open **Beoordelaar wijzigen**, select **Vervanging**, choose a candidate and enter a reason. Return to participants in A and replace the same assignment. B retains the reason and requires acknowledgement of the new relationship. Try an unrelated change too.
4. For external events start with messaging enabled. Follow [the exact mock commands](demo/mutations.md) for ASM-001, STU-0002 and EMP-0001. Wait for the matching completion before each reversal. Watch S03 or an open dialog without navigating. A restored qualification or enrolment never revives a closed assignment.
5. Suspend the network in B, change another row in A, then restore B. A background tab catches up when visible. To try a central restart, restart only the last command in window 3 with the same database. For manual-only use, clear the messaging variable before starting the hosts.

The standalone preview serves examples at `http://127.0.0.1:8765/?adapter=examples` after `python tools/preview_frontend.py`. Example mode uses no hub or external systems. The preview's optional HTTP proxy does not forward WebSockets. Run the actual API for live use.

## Protocol and scope

[AssignmentHub](../../../src/AssessorAssignment.Api/Live/AssignmentHub.cs) is mapped at `/live/assignments?userId=<demo-user-uuid>`. The browser's native WebSocket API cannot attach the custom HTTP header used by business requests. The hub resolves exactly one query value through the same UUID validation and DemoUserDirectory as X-Demo-User-Id. Unknown and duplicate values abort the connection. On each connection the server adds the connection to its own resolved domain. Only the server chooses that group. HTTP routes still enforce scope and final validation.

The browser invokes `SetSession(sessionId, visit)` on this connection for [session presence](demo/presence.md). A null ID leaves. A new ID requires a successful domain-scoped student source check. This has no effect on the domain group or the business refresh queue.

**This is demo identity.** Anyone can select any published demo user. User IDs may appear in request logs. Use only synthetic data. Production requires authenticated identities and server-side authorization.

| Client method | Meaning |
|---|---|
| `Ready(sourceEventsConfigured)` | Group registration completed. The browser catches up over HTTP, including writes between its initial GET and registration. The boolean indicates listener configuration only. |
| `PresenceChanged({visit,version,names})` | Ordered snapshot for one authorized tab. Only the peer status label changes. |
| `Changed({kind:"assignment",sessionIds:[…]})` | One or more committed local changes. IDs are session IDs from current domain-scoped HTTP facts. |
| `Changed({kind:"roster",sessionIds:[…]})` | Student, candidate or other roster-only change. Skip S02. Match the open session on S03–S07. |
| `Changed({kind:"source",sessionIds:[…]})` | External change that can also affect S02. For either external kind an empty array removes the session filter within the group. |

No student, assessor, assignment or participation identifiers, names, explanations, revisions or source payloads cross the hub. Only the presence snapshot contains the other employees' display names. Dispatch and feedback (#36 and #38) remain separate.

### Internal changes

AssignmentWriter keeps the independent transactions for create, replace, correct and terminate, including bulk commands. The writer collects successful sessions after commit. Disposal flushes the set after the final transaction is disposed, including when a later row fails or cancellation interrupts the loop. Failed, duplicate and unchanged rows add nothing. Automatic termination uses the same commit path and enqueues after each success. Its in-memory handoff does no network I/O. Audit, revisions and outbox have no delivery dependency.

```mermaid
sequenceDiagram
    participant A as Employee A
    participant API as Central API
    participant DB as MariaDB
    participant Hub as Dispatcher and hub
    participant B as Employee B in same domain
    A->>API: Confirm command with expected state
    API->>API: Read scoped sources and validate
    loop Each unique row
        API->>DB: Check revision, save relationship, audit, revision and outbox
        DB-->>API: Commit or rollback
    end
    API->>Hub: Queue only committed sessions after commit
    API-->>A: Original command results
    Hub-->>B: Changed
    B->>API: GET current view and relevant candidates
    API-->>B: Authorized current state
```

### External changes

The existing handlers validate the v1 envelope and run AssignmentRevalidation. SourceMessageHandler enqueues after a successful check, including early returns for zero active relationships or an informational event. The existing broker completion and retry rules still apply. An unsuccessful revalidation may already have committed individual terminations. Each such termination has its own signal. Queue or delivery failure cannot cause redelivery or another business operation.

[LiveImpact](../../../src/AssessorAssignment.Api/Live/LiveImpact.cs) resolves each batch only for connected domains. Routing keys are transient. Source facts are never cached.

The [reverse lookup contracts](https://github.com/JarnoGerrets/assessor-assignment-poc/blob/20fb6d2369aa18de3f083f29d12e77a2ec39fac5/docs/source-apis.md#reverse-lookups-for-live-updates) accept distinct keys. The table counts **additional HTTP calls per connected domain per dispatch batch**. S03–S07 refers to the current session, including any open action. S08 keeps its result. A domain group receives one union of matching session IDs. Clients on other sessions in the same group receive the hint and skip the read. S02 reads once if any change in the union can affect its counts, status or labels.

| Validated event | Impact and screens | Additional calls |
|---|---|---|
| DomainUpserted | The domain name applies to the whole event domain. S02 and S03–S07. | None |
| AssessmentUpserted | All moments of this assessment in the event domain, including completed moments. S02 and S03–S07. | One student batch in that domain |
| AssessmentSessionUpserted | Resolve the exact authorized session, including time or cancellation changes. S02 and S03–S07. | One student batch |
| ParticipationUpserted | Resolve the affected attempt, including withdrawal, re-enrolment and resits. S02 and S03–S07. | One student batch |
| StudentUpserted | Keep StudentId internally. Include every scoped participation, even if withdrawn. S03–S07 only. | One student batch |
| AssessorUpserted | Find positively qualified assessments regardless of certification. Include active assignments separately. S03–S07 and potentially S02 for active enrolled assignments. | One staff batch and one student batch if assessments matched |
| AssessorQualificationUpserted | Use the event assessment ID even when the candidate disappeared. Check the exact assessor and assessment for active assignments. Same screens as above. | One student batch |
| Committed assignment | The writer already knows the authorized session. S02 and S03–S07. | None |

All rows share at most one POST to each source per domain. An assessor batch uses `assessment-links/lookup` and supplies assessment IDs to the mixed `session-links/lookup`. A domain change or queue overflow supersedes the lookups. A complete reply with no matches adds no sessions. A failed or invalid reply triggers an identifier-free hint in the resolving domain. A roster-only failure still skips S02. No response data survives the batch.

Candidate changes affect scheduled sessions with at least one enrolment, including the available actions on S03. For an active relationship, phase 3 already looks up participations by domain and batch-checks eligibility. It now also supplies the matched session even if no candidate is returned or the session has closed. An inconclusive eligibility check remains retryable. Confirmed loss still signals the writer's committed termination. Restoration can add a candidate but cannot revive an assignment. The existing per-event revalidation reads, including session checks, are independent of the additional batch calls above.

The v1 assessor profile carries no field-level change history. A name change and a restored certificate can have the same current flags. An enrolled active assignment therefore includes S02 to avoid stale validity counts. Qualification events retain the affected assessment across loss and restoration. The fixtures use stable participation-to-session and assessment-to-domain links. A future move or hard delete would require previous routing keys from the source to reach a former session that is no longer discoverable.

```mermaid
sequenceDiagram
    participant S as Student source
    participant Bus as Service Bus
    participant API as Listener and writer
    participant DB as MariaDB
    participant Hub as Live dispatcher
    participant B as Browser
    S->>Bus: ParticipationUpserted after withdrawal
    Bus->>API: Deliver and validate
    opt Active assignment
        API->>S: Verify actual enrolment by HTTP
        API->>DB: Commit confirmed termination
        API->>Hub: Enqueue committed session
    end
    API->>Hub: Enqueue validated participation even without assignment
    API->>Bus: Complete
    Hub->>S: Resolve session links for mixed keys in bulk
    Hub-->>B: Changed for authorized session
    B->>API: GET participants
    API-->>B: Current roster and progress
```

### Delivery and recovery

The singleton [LiveDispatcher](../../../src/AssessorAssignment.Api/Live/LiveDispatcher.cs) deduplicates keys, waits in 400 ms intervals for 350 ms of quiet and flushes within approximately 2.4 seconds of continuous inputs once it starts a batch. At 1,024 pending keys it collapses to a generic read. The typed IHubContext sends at most one update per affected domain per batch. A failed send is logged, with a five-second wait limit. Browser refreshes coalesce for 160 ms with one active read cycle and one pending follow-up. There is no functional polling.

The [browser controller](../../../src/AssessorAssignment.Api/wwwroot/js/live.js) retries failed starts and uses automatic reconnect with delays of 1, 2, 5, 10 and then 30 seconds. Visibility, pageshow, online and focus share the same queue. Hidden tabs wait until visible. The warning clears after a successful catch-up. Transient read failures get up to three bounded retries. The live warning, central request failure, source failure and missing Service Bus configuration have separate messages. A configured broker is no guarantee of active delivery. A SignalR outage leaves HTTP usable.

```mermaid
sequenceDiagram
    participant B as Browser
    participant Hub as AssignmentHub
    participant API as Central HTTP API
    Hub--xB: Connection lost
    B->>B: Warn and retain inputs
    B->>Hub: Reconnect with demo user
    Hub->>Hub: Resolve identity and join server-selected domain
    Hub-->>B: Ready
    B->>API: GET current screen and open candidate list
    API-->>B: Current data
    B->>B: Reconcile selection and clear warning
```

A user switch aborts scoped HTTP, discards old selections, filters and screens, closes dialogs, detaches listeners, cancels timers and stops the connection. Version checks also reject late responses from transports that ignore abort. A new connection resolves the new user. Browser state lasts only for the lifetime of the tab. An OS-discarded page, a hard reload or clearing storage is outside this guarantee.

## Screen behavior

| Screen | Behavior |
|---|---|
| S02 | Rereads sessions using applied filters and server order. Preserves draft search input, scroll and row focus. No new sort control. |
| S03 | Reads only the open session. Updates progress, status, validity and actions. Preserves filter controls and valid participation IDs, including hidden selections. Explains removed selections. |
| S04 | Refreshes eligible candidates for the selected participant. Blocks an invalid assessor or competing assignment. The [group dialog](https://github.com/JarnoGerrets/assessor-assignment-poc/blob/20fb6d2369aa18de3f083f29d12e77a2ec39fac5/docs/frontend.md#s04-group-assignment-poc-22) refreshes the original selection with one session candidate read and requires review for relevant changes. |
| S05 and S07 | Retains the open dialog, action, reason and valid subset. Recomputes candidates for the explicit group. A changed target or excluded row requires review before confirmation. Server revision and active-ID checks still decide. |
| S06 | Uses the scoped roster for the current participant and separate expandable history and audit. POC-27 updates transfer-only changes in place. |
| S08 | Preserves local results and recovery actions. [POC-27](transfer-feedback-ui.md) adds live transfer totals from the existing roster. The measurements below predate that change. |

[Selection after withdrawal](../screenshots/phase4-selection.png) · [Conflict and preserved reason](../screenshots/phase4-conflict.png)

## Reproduction

Use .NET 10, Python 3, Node 24, Chrome or Edge and Docker. Set CHROME_PATH if needed. Follow [isolated acceptance](https://github.com/JarnoGerrets/assessor-assignment-poc/blob/20fb6d2369aa18de3f083f29d12e77a2ec39fac5/docs/service-bus-setup.md#isolated-acceptance-run) to start the disposable emulator on 5673 with empty subscriptions. Never run another listener against that broker during the tests. Run each test sequentially from the repository root.

```powershell
. .\infrastructure\database.ps1
docker compose -f infrastructure/docker-compose.mariadb-test.yml up -d --wait
dotnet build -c Release
dotnet test -c Release --no-build
node --test tests/frontend/*.test.mjs
.\tools\Validate-HttpContract.ps1
python tools/validate_phase2.py
python -u tools/validate_events.py
npm.cmd ci --prefix tools --ignore-scripts --no-audit --no-fund
node tools/validate_live_browser.mjs
```

Run the three [existing browser suites](phase-3.md#repeat-the-checks) with the standalone preview as well. If a running host locks Release output, use `dotnet build -c Release -p:OutDir="$PWD\.artifacts\phase4\"` and `dotnet test .artifacts/phase4/AssessorAssignment.Tests.dll`. Add `--bin .artifacts/phase4` to both Python commands and append `.artifacts/phase4` to the new browser command.

The locally served Microsoft client comes from `@microsoft/signalr@10.0.0`, MIT, [license](../../../src/AssessorAssignment.Api/wwwroot/vendor/signalr-10.0.0/LICENSE.txt). To verify it, run `npm.cmd pack @microsoft/signalr@10.0.0 --ignore-scripts --pack-destination .artifacts` and extract `package/dist/browser/signalr.min.js` from the tarball. Its SHA-256 is `10DD7681421E4638A55A3367A68AC0EAC1973BE1B4471B91B1B9E2306BB0B050`. No CDN or npm installation is required at runtime.

## Historical phase 4 validation on 23 December 2026

The clean parent at 165534b passed 216 .NET and 34 frontend tests plus three Chromium suites. The phase 4 Release run passed 228 .NET tests with zero skipped, 38 frontend tests, the three existing Chromium suites and [the new live suite](../../../tools/validate_live_browser.mjs). Both runs passed 62 JSON examples, 54 HTTP exchanges and the HTTP and broker process checks. Four typed contract tests passed. The existing xUnit2031 warning remains. A running API held the default Release files open, so the isolated output commands above were used. Docker Compose configuration passed.

The HTTP process test retained 29/29 valid across restart, 36 relationships, 29 revisions, 39 audit records and 39 pending outbox messages. The isolated emulator test completed 907 student and 104 assessor messages, including the 900 + 100 replay. One failed attempt during a controlled 503 recovered on redelivery. Five automatic terminations, 11 audit records, 11 pending outbox messages, empty subscriptions and empty dead-letter queues. The separate probe got 11 success replies. The optional emulator container restart was omitted. The central process was restarted in both the HTTP and browser runs.

### Live browser measurements

Three independent Chromium contexts used real WebSocket connections, with two more for scope checks. A and B started in Technology, C in Business. Counts below are received Changed frames and central business GETs observed by Playwright in B. They exclude negotiation, Ready, writes, initial navigation and setup reads. The first creation uses S04. Subsequent commands use the actual HTTP endpoints from A while A retains S08. C received no frames for changes limited to Technology. A received one frame and made zero result-screen GETs for each individual local change.

| Scenario | B frames | B GETs | Observation |
|---|---:|---:|---|
| First creation with messaging disabled | 1 | 1 | B updated, A kept S08. B had also recovered from an aborted first negotiation. |
| Replacement with S05 open | 1 | 2 | Roster and candidates updated. Reason and choice retained, review required. |
| Termination on S06 | 1 | 1 | Current assessor cleared and return navigation worked. |
| Restart central API and enable listeners | 0 | 1 | New registration, fresh roster and missing-configuration warning cleared. |
| Withdraw one of two selected participants | 1 | 1 | One valid selection remained, with search and focus intact. Separate unit test covered 150 → 149. |
| Enrol a previously withdrawn fixture row without any assignment | 1 | 1 | Became selectable. The mock changes enrolment on existing participation IDs. |
| Revoke chosen candidate's qualification | 1 | 2 | Blocked confirmation and retained student. Restoring eligibility made the candidate selectable again. |
| Competing assignment during S04 | 1 | 1 | Blocked the original proposal. |
| Revoke qualification on active relationship | 1 | 1 | Listener terminated the assignment. |
| Withdraw assigned participant | 1 | 1 | Listener terminated the assignment and S03 showed withdrawal. |
| SQLite trigger forced outbox rollback | 0 | 0 | No success notification. |
| SignalR only interrupted | 0 | 2 | Candidate HTTP remained usable. Catch-up followed reconnect. |
| Simulated source 503 and aborted central request, each | 0 | 2 | Distinct warnings, one failed GET and one successful retry per case. |
| Offline, close socket, write elsewhere, reconnect | 0 | 1 | Missed change recovered via HTTP. |
| Simulated hidden tab and simultaneous resume events | 1 | 1 | No read while hidden. One on return. No two-day wall-clock soak. |
| Three signals with delayed first HTTP response | 3 | 2 | One trailing read produced the current state. |
| Create, replace and terminate 20 rows, each | 1 | 1 | One refresh per batch. S07 retained reason and required review. |
| Filtered S02 | 1 | 1 | Filter and updated progress visible. |
| Switch B to Business, then write in Technology | 0 | 0 | Old session absent. |
| 1,000-event replay across all domains | 5 | 5 | A received 5 frames on S08 with zero reads. C received 8 frames and made 6 reads. |
| 300 successful creations | 1 | 1 | B showed 300/300. Controlled student HTTP fixture, real central API, assessor service, SQLite and hub. |

### Scope checks with five Chromium contexts

B opened a Technology roster and D opened a different Technology assessment. E stayed on Technology S02, C on a Business roster and A on S08. Counts below are browser business GETs. An open S04 adds a candidate read.

| Mutation | B | D | E | C |
|---|---:|---:|---:|---:|
| Rename STU-0005, three Technology sessions | 1 | 0 | 0 | 0 |
| Rename STU-0052, three Technology and six Business sessions with disjoint IDs | 1 | 0 | 0 | 1 |
| Rename STU-0050 without participation, zero hints | 0 | 0 | 0 | 0 |
| Rename unassigned candidate for both Technology assessments, S04 open in B | 2 | 1 | 0 | 0 |
| Revoke and then restore qualification for B's assessment, each | 2 | 0 | 0 | 0 |
| Stop student host, rename staff member, restart host | 2 | 2 | 0 | 0 |

In the last row the two affected windows received a roster hint without IDs and recovered after a failed read. A separate active assessor rename updated B in one read. Automated .NET tests cover a single withdrawn attempt, missing eligibility, multiple staff domains and 300 mixed student keys plus a staff profile in four requests across two domains.

### Replay comparison

The same 900 student and 100 staff messages were replayed against the isolated emulator before and after the change. Three contexts stayed connected during each replay. A showed S08 and B and C showed S02 in different domains. Counts exclude setup and initial navigation.

| Version | Completed messages | HTTP to student + staff | SignalR group sends | Received Changed frames | Browser GETs |
|---|---:|---:|---:|---:|---:|
| Previous PR head `5524833` | 1,000 | 131 + 12 = 143 | 14 | 20 | 14 |
| Targeted updates | 1,000 | 140 + 11 = 151 | 13 | 18 | 11 |

Source endpoint executions include revalidation, impact lookups and browser-triggered reads. The new routes accounted for 24 student and 2 staff requests within the 151. Group sends are inferred from one receiving socket per domain, checking identical Technology frames in A and B. Browser totals include all three contexts. The script counts successful listener completions. No redelivery was required in these replays. The separate outage test above covers redelivery. The extra eight source calls and three fewer browser reads are observations from one pair of runs. Timing changes the batch boundaries. The per-batch limit and the zero reads for unrelated views are the reproducible checks.

The browser script controls loss of connectivity, failing requests, delayed responses and visibility. Source mutations use the actual mock endpoints and isolated Service Bus emulator. No physical two-day suspension was tested. The hints are best effort and ephemeral. A lost send can leave a visible tab stale until a later signal or catch-up. Missed broker events still require the [phase 3 recovery procedure](phase-3.md#delivery-and-limits). The in-process groups still assume one API instance. [Phase 5](phase-5.md) replaces the original SQLite write gate.
