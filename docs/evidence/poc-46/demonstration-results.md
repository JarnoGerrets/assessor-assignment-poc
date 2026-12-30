# Technical demonstration verification

The route driver checked application commit
`231f335532f1f545491a184148c7510ec023275d` against the
[definitive demonstration guide](../../demo/README.md). Live HTTP used
the standard synthetic fixtures, actual StudentPublisher and AssessorPublisher
HTTP hosts, a central API, Chromium 145.0.7632.6 and a dedicated MariaDB
11.4.10 service. D01, D02 and D05 shared one schema. D03, D04 and D07 each
used a fresh schema in the same disposable Compose project. The broker was
disabled in these Live HTTP scenarios. D06 used the separate Full
integration validation with the local Service Bus Emulator. The browser
contexts used the configured demonstration date of 14 December 2026.
The [sanitized route record](demo-routes.json) contains synthetic participant,
assignment and event identifiers, exact revisions and observed audit entries.

| Route | Expected | Observed |
| --- | --- | --- |
| D01 | From an empty assignment database, assign STU-0002 to EMP-0001 in the January ASM-001 session and verify S08, S06 and pending publication. | The original roster had nine enrolled participants at revision 0. Chromium submitted one revision-1 assignment, returned to the roster and opened its history disclosure. S06 and the history API showed the created relationship and one creation audit. The transfer was `pendingPublication`. |
| D02 | Assign STU-0003 to EMP-0002, preserve D01, exclude EMP-0003 for STU-0004 and reject the documented invalid API command. | Chromium submitted the second revision-1 assignment. The first history retained the same fields and values at the API boundary. The browser candidate list excluded the unqualified assessor. The API returned `assessorNotQualified` for STU-0004 at revision 0, with empty history. |
| D03 | Create an independent seed assignment, reject an ineligible replacement and a stale termination, and exercise `Vervanging`, `Correctie` and `Beëindigen` in the browser. | Chromium executed the creation, replacement, termination and separate correction. Replacement reached revision 2 and its start equaled the previous relationship's end. The stale termination returned `revisionConflict` at revision 2 with unchanged history. Valid termination reached revision 3 with both relationships ended and three audits. The separate correction reached revision 2 and displayed `Gecorrigeerd`. |
| D04 | Select groups of 3 and 20, adjust and cancel a proposed distribution, then use a controlled API command to reject one row in each group. Retry the failed row only. | See [the bulk measurements](#bulk-measurements-and-recovery). |
| D05 | Block Business access to the Technology roster, restore Business identity and session after refresh, then restart only the API and retain the two Technology assignments. | Chromium showed the unavailable-session message and the equivalent Business API request returned 404. The ASM-004 deep link and selected identity survived refresh. Technology reopened its roster and both S06 views after API restart on the same origin. Both assignment IDs, event IDs and revisions matched, alongside all rows in the MariaDB snapshot. |
| D06 | Confirm normal feedback, failure and silent retries, targeted source withdrawal and qualification revocation, with separate attempts and preserved unrelated assignments. | Two isolated browser walks used fresh schemas and empty queues, with disjoint generated identifiers. Both confirmed the same A–E business outcomes. See [the independent D06 runs](integration-results.md#d06-reproduction-with-live-chromium). |
| D07 | Check navigation, restored scope and filters, keyboard selection, collaboration, assessors and the 29-row standard cohort. | See [the collaboration walkthrough](#collaboration-walkthrough). |

## Bulk measurements and recovery

The groups used the first 3 and 20 enrolled, unassigned participants in the
standard January ASM-001 roster and the 15 December ASM-002 roster. The
browser exercised explicit row selection, chose two eligible assessors,
adjusted a proposed individual choice, reached a confirmation-ready state,
then canceled. The documented control sent the exact selected group to
`POST /api/assignments` and supplied an unqualified assessor for one
participant. The central candidate endpoint provided the eligible alternatives.

| Group and start | Controlled assessor | Expected and observed | Retry preservation |
| --- | --- | --- | --- |
| ASM-001, 3 of 9 enrolled | EMP-0003, `8c9cacc4-494c-059c-0090-56315d720bec` | 2 processed, 1 `assessorNotQualified`, no active relationship for the failed row at revision 0 | Chromium resubmitted the failed participation only. Final 3 active, other 2 assignment IDs, event IDs and revisions equal. |
| ASM-002, 20 of 29 enrolled | EMP-0004, `7c8475e0-f8f9-6e6f-024b-72c03410bf1c` | 19 processed, 1 `assessorNotQualified`, no active relationship for the failed row at revision 0 | Chromium resubmitted the failed participation only. Final 20 active, other 19 assignment IDs, event IDs and revisions equal. |

Both named controls have a scoped source profile with certification enabled
and qualification disabled for the target assessment. At the time of the
walkthrough, the guide named an eligible candidate endpoint and left the
choice of an unqualified ASM-002 assessor to the operator. The read-only
AssessorPublisher endpoint
`GET /api/domains/{domainId}/assessments/{assessmentId}/candidates` provides
the flags needed to select EMP-0004. A lookup limited to `Beoordelaars`
missed that profile because it has no positive qualification link in the
domain. See the [source contract](../../contracts/source-apis.md).

| Group | Controlled group POST | One-row browser retry |
| --- | ---: | ---: |
| ASM-001, 3 participants | 233 ms | 44 ms |
| ASM-002, 20 participants | 255 ms | 45 ms |

These are single observations from the final walkthrough while other QA
activity was underway. The group measurement runs from request preparation
through response headers. The retry measurement starts before the browser
dialog click and ends once both the click and response headers are available.
D01 and D02 individual submissions used the same browser boundary and took
281 ms and 58 ms respectively. The route checks assert outcomes and preservation.
See [the performance evaluation](performance.md) for controlled comparisons.

### F08 documentation correction

The [corrected D04 guide](../../demo/README.md#d04-partial-bulk-and-recovery)
specifies the exact sessions, assessor UUIDs, read-only qualification check,
bulk request and post-retry comparison. On 30 December 2026, a targeted
recheck calculated both assessor UUIDs from the fixture keys and confirmed
them through AssessorPublisher at the original application revision
`231f335532f1f545491a184148c7510ec023275d`. The scoped responses returned
`assessor.isCertified: true` and `isQualified: false` for EMP-0003 on ASM-001
and EMP-0004 on ASM-002. StudentPublisher confirmed both scheduled sessions
and their enrolled counts.

The PowerShell blocks ran against the baseline API and a fresh isolated
MariaDB database. They returned 2 processed plus 1 failed, then 19 processed
plus 1 failed, with `assessorNotQualified` on both failed rows. A one-row
API retry for each case exercised the after-recovery checks and preserved
the 2 and 19 earlier assignment IDs, revisions and event IDs. An independent
review also replayed both command sequences against the recorded evidence.
This documentation correction follows the original verification commit.
The browser walkthrough results and timings above retain their original
application revision and execution scope.

## Collaboration walkthrough

D07 ran in a separate clean database, with `Bas` and `Jarno` signed into
independent Chromium contexts. The walkthrough opened both the workload and
attention links from S01. It applied an S02 search, opened a scheduled
session with Enter and verified that Back restored the search. It also
opened a submission, restored a direct session link and checked the
displayed demonstration date. S03 preserved two keyboard selections while
they were hidden by search. The status and assessor filters found the single
new assignment. Adding `Alleen overdrachtsproblemen` hid it while its
transfer was still pending publication.

Bas entered the session while Jarno was editing a two-row proposal. Jarno
received the presence update, kept both rows and issued zero additional API
GETs. Bas's browser assignment caused the affected row to leave the proposal,
kept the other row and disabled confirmation pending review. Switching Bas
to ASM-002 removed his presence from ASM-001. The separate standard ASM-002
roster had 29 enrolled participants and its assign-remaining dialog displayed
`29 deelnemers`. The [Chromium capture](d07-database-design.png) records
the standard roster. The [live browser report](browser-results.md) covers
larger 300-participant synthetic scenarios.

In `Beoordelaars`, Jarno searched for EMP-0001, restricted `Bevoegd voor`
to ASM-001, sorted by `Actieve toewijzingen` and expanded qualifications.
A second assignment submitted from Bas's browser changed the visible count
for EMP-0001 from one to two. The run cleared filters, closed both contexts
and restarted the API without the colleague option. The user API returned
the standard five demo identities. The driver dropped all four test schemas,
which restores an empty application starting state for a clean repeat.

## Functional traceability

| Criterion | Integrated technical evidence |
| --- | --- |
| FO-AC01 | D01 and D02 use distinct participations, qualified assessors and one active assignment per participation. The negative control adds no assignment. |
| FO-AC02 | D01/D03 exercise participant details and assessment access. D07 checks the assessor overview and session navigation. |
| FO-AC03 | D03 exercises independent replacement/correction/termination. D06 isolates the January resit from the two control assignments. |
| FO-AC04 | D04 checks independently committed rows and retries the failed row only. |
| FO-AC05 | D06 correlates the durable local registration, published event, consumer receipt and confirmed transfer. |
| FO-AC06 | D02/D03 verify eligibility and conflicts. D04/D06 retry with current revision or original EventId as appropriate. |
| FO-AC07 | D05 verifies denial and identity restoration through the browser and the API. The [live browser report](browser-results.md) covers scoped SignalR refresh. |
| FO-AC08 | D03 checks history, timestamps and explicit reasons. D06 checks automatically closed assignments and actor/source correlation. |
| FO-AC09 | D01–D07 exercise navigation, commands, results and failure or recovery states. The FO v1.3 menu difference remains a [joint design review item](documentation-review.md#functional-acceptance-and-human-review). |
| FO-AC10 | D04 checks 3 and 20 selected rows. D07 uses the standard 29-row cohort. The [300-participant rehearsal](browser-results.md) uses a separate synthetic roster. |

FO-AC11 is outside the PoC scope. Under OB-04 the current application
rejects new assignments and replacements for completed sessions while allowing
termination under its documented rules. The automated checks and historical
design references inform the technical review. OB-05 remains a provisional
product decision to retain committed bulk rows independently and retry only
the failures. The D04 checks exercise that behavior. See the [business rules](../../business-rules.md).

Human replay and stakeholder approval remain open. The technical walkthrough
and its synthetic data are available for the joint comparison tracked in
[#35](https://github.com/JarnoGerrets/assessor-assignment-poc/issues/35) and
[#46](https://github.com/JarnoGerrets/assessor-assignment-poc/issues/46). Keep
actual stakeholder observations outside the public repository.

## Reproduction

Use the [setup guide](../../setup.md#use-alternative-ports-and-a-dedicated-project)
and [Chromium prerequisites](../../testing.md#chromium-preview). Build the
baseline in Release and install the locked Node tooling from that checkout.
Run the [verification driver](verify_demo_routes.mjs) with the baseline
checkout as the working directory. Use the [report path variables](README.md#reproduce-the-verification).

```powershell
$env:COMPOSE_PROJECT_NAME = 'assessor-p46-demo'
$env:ASSIGNMENT_TEST_PORT = '3344'
$env:ASSIGNMENT_TEST_PASSWORD = [guid]::NewGuid().ToString('N')
$dbCompose = 'infrastructure/docker-compose.mariadb-test.yml'
docker compose -f $dbCompose up -d --wait
node (Join-Path $evidenceRoot 'verify_demo_routes.mjs')
docker compose -f $dbCompose down --volumes
```

Use an unused port and a project dedicated to this run. The driver accepts
other dedicated projects with the `assessor-p46-demo-` prefix. It starts
separate Kestrel processes on dynamically assigned loopback ports, reserves
the selected API port for the D05 restart, and retains the MariaDB schema
until its route is complete. It writes ignored diagnostics under
`.artifacts/demo`. The initial driver attempts corrected the working
directory timeouts, in-page return navigation, selection of an unqualified
source profile, the normal form submit behavior and the literal cohort label.
Those preliminary driver invocations exited 1. The final full driver started
at 02:50:19 CET on 30 December 2026 and exited 0 after 40.13 s. Setup
through final evidence and cleanup took approximately 10 minutes.
