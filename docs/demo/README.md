# Demonstration guide

Use [local setup](../setup.md) for the application mode listed below. Follow
the [dedicated project procedure](../setup.md#use-alternative-ports-and-a-dedicated-project)
with an unused project name and database port for each fresh environment.
Run D01, D02 and D05 in that order on the same Live HTTP project and MariaDB
database. D02 adds a second assignment to the state created in D01. D05 uses
both persisted assignments and checks that their IDs and revisions survive
an API restart. To repeat the sequence from revision zero, start D01 on a
fresh database.
The example adapter is suitable for UI exploration and resets after reload.
Live changes remain recorded across reloads. Terminating an assignment ends
its relationship and preserves the audit and history. Replace
`http://localhost:5140` in the links and commands with the API origin you chose.

Use the standard [synthetic data](../synthetic-dataset.md) and `Demo Technology` unless a route specifies another user. Set the API demonstration date to `2026-12-14` so the same sessions appear in the demo calendar. Times below are Europe/Amsterdam. Check `Demodatum` on S01, S02 and S03. For every run, record the application commit, mode, browser, starting counts and participating IDs. Record expected and actual results separately and keep stakeholder feedback outside the repository.

| Route | Mode | Required starting state | Previous scenarios | Environment |
| --- | --- | --- | --- | --- |
| [D01 First assignment](#d01-first-assignment) | Live HTTP | Standard fixture data and no assignments. | None. | Start a fresh isolated project and database. |
| [D02 Candidate validation](#d02-candidate-validation) | Live HTTP | STU-0002 assigned. STU-0003 and STU-0004 unassigned. | D01. | Reuse the D01 project and database. |
| [D03 Assignment management](#d03-assignment-management) | Live HTTP | Create the initial STU-0002 assignment using the D01 steps. | None. | Use a separate fresh project and database. |
| [D04 Partial bulk and recovery](#d04-partial-bulk-and-recovery) | Live HTTP | Initially unassigned groups of 3 in ASM-001 and 20 in ASM-002. | None. | Use a separate fresh project and database. |
| [D05 Domain scope and restart](#d05-domain-scope-and-restart) | Live HTTP | Both assignments from the January ASM-001 session are persisted. | D01 and D02. | Reuse the same project and database. Restart only the API. |
| [D06 Messaging and source changes](#d06-messaging-and-source-changes) | Full integration | Standard source data, an empty database and an empty broker. | None. | Use a separate fresh project, database and isolated broker. |
| [D07 Screen and collaboration review](#d07-screen-and-collaboration-review) | Live HTTP. Use Full integration for live transfer recovery. | Standard fixture data, the fixed demo date and `Demo__TechnologyColleagues=true`. | None required beforehand. Use the D01, D03 and D04 steps for S04–S08 and D06 for live transfer recovery. | Start a separate clean Live HTTP environment. Follow the referenced routes' environment requirements. |

## D01 First assignment

Use a fresh Live HTTP database. Open [the January Java Programming moment](http://localhost:5140/#toetsmomenten/a84bdec6-4d71-0327-872f-1dfbfdd0fe4e) as `Demo Technology`. The session is ASM-001, 4 January 2027 at 10:00. It starts with nine enrolled participants in the standard dataset.

1. On S03 select STU-0002 and choose `Toewijzen`.
2. Select `Assessor 001` (EMP-0001) on S04 and confirm.
3. Check S08, return to the roster and open `Details` for the same participation. Reload or reopen the session and compare.

The first decision creates one relationship at revision 1. S08 reports a successful local write. The transfer waits for publication in Live HTTP. S06 keeps the relationship and its creation audit after reload. Record its ID if continuing to D02 and D05. To repeat from revision zero, use a fresh database. The original guided evidence and SQLite replay are indexed with the [technical evidence](../evidence/README.md).

## D02 Candidate validation

Continue D01 on the same Live HTTP stack. Use STU-0003 and `Assessor 002` (EMP-0002) for the second valid assignment. Reserve STU-0004 for the negative check.

1. Assign STU-0003 from S03/S04 and check the new relationship in S06. The first relationship and revision stay unchanged.
2. Select STU-0004. In S04 verify that EMP-0003 is absent from the candidates. Cancel the dialog.
3. Exercise the server check with the following request on the default host ports. This participation is unassigned at revision 0 on the fresh dataset.

```powershell
$api = 'http://localhost:5140/api'
$demoUser = @{ 'X-Demo-User-Id' = '9f651752-0e86-5514-a4d0-a59b9357e9c3' }
$keyed = $demoUser + @{ 'Idempotency-Key' = [guid]::NewGuid().ToString() }
$body = @{ items = @(@{
    participationId = '392f9d4e-f132-fa04-4ce2-ce98e6b502f7'
    assessorId = '8c9cacc4-494c-059c-0090-56315d720bec'
    expectedRevision = 0
}) } | ConvertTo-Json -Depth 4
Invoke-RestMethod "$api/assignments" -Method Post -ContentType application/json -Headers $keyed -Body $body
```

The request returns a failed row with `assessorNotQualified`, no new relationship and unchanged revision. The other two assignments remain. Compare the roster and STU-0004 history after refresh. Cancel any open dialog before proceeding. Use a new database to repeat D01/D02 without previous decisions. The [HTTP contract](../contracts/http-api.md) describes per-row results. The [original independent review](https://github.com/JarnoGerrets/assessor-assignment-poc/pull/63#pullrequestreview-6467601665) used SQLite.

## D03 Assignment management

Use a fresh Live HTTP database and follow the D01 steps to create a new assignment for STU-0002 in that database. Use EMP-0002 as the replacement and EMP-0003 as the unqualified candidate for ASM-001.

1. Open S06 and record the assignment ID, revision and creation audit. Open S05 and check that EMP-0003 is absent. Cancel and submit a controlled invalid replacement through `POST /api/assignments/replace` using the request shape in the [HTTP contract](../contracts/http-api.md), the occupied participation's current ID and revision, the EMP-0003 ID listed in D02, and a fresh key. Check that the existing relationship and revision are unchanged.
2. Reopen S05, select `Vervanging` for EMP-0002 and enter a reason. Check S08, then S06 history and audit. The original relationship ends at the instant the replacement starts. A new assignment ID appears at revision 2.
3. Open S07, enter a termination reason and confirm. Check S08 and refresh S06. Both relationships remain in history, no active assignment remains and the fresh scenario reaches revision 3.
4. To demonstrate `Correctie`, repeat on a separate initial relationship and select that option in S05. Check the distinct correction audit action and explanation.

For a revision conflict control, run it after step 2 and before step 3.
Submit a termination command with a reason, expected revision 1, the original
assignment ID and a fresh `Idempotency-Key`. Expect one failed row with
`revisionConflict`, current revision 2 and the replacement still active.
Check that the audit contains no extra entry.

Compare browser state with participation details and history via the API. Preserve the records until review is complete. For repeatability use a fresh schema. [PR #100](https://github.com/JarnoGerrets/assessor-assignment-poc/pull/100) closed [issue #35](https://github.com/JarnoGerrets/assessor-assignment-poc/issues/35) with automated management evidence. The PR records the joint browser, API and database comparison as pending.

## D04 Partial bulk and recovery

Start a fresh isolated Live HTTP database with the standard synthetic data.
Use `Demo Technology` and run the two cases in order. Both sessions are
scheduled. Times are Europe/Amsterdam.

| Case | Assessment and session | Enrolled / selected | Deliberately unqualified assessor | Expected batch result |
| --- | --- | ---: | --- | --- |
| 1 | ASM-001 Java Programming, 4 January 2027 at 10:00 | 9 / 3 | EMP-0003, `8c9cacc4-494c-059c-0090-56315d720bec` | 2 processed, 1 failed |
| 2 | ASM-002 Database Design, 15 December 2026 at 10:00 | 29 / 20 | EMP-0004, `7c8475e0-f8f9-6e6f-024b-72c03410bf1c` | 19 processed, 1 failed |

Each listed assessor is certified (`assessor.isCertified: true`) but lacks
the qualification for that assessment (`isQualified: false`). Check both
flags with the read-only AssessorPublisher
`GET /api/domains/{domainId}/assessments/{assessmentId}/candidates` from the
[source API contract](../contracts/source-apis.md#routes). The central
`GET /api/participations/{participationId}/candidates` returns only certified,
qualified assessors, so the deliberately unqualified assessor is absent.

Run the PowerShell blocks in one session for case 1. For case 2, change
`$case = $cases[0]` to `$case = $cases[1]` and repeat all blocks.
Substitute the host origins if you chose alternate ports. The first block
checks the source flags and prints the S03 link and group.

```powershell
$origin = 'http://localhost:5140'
$assessorSource = 'http://127.0.0.1:5182'
$domain = '448cea16-2697-7880-da31-9b05a4d8cd78'
$demoUser = @{ 'X-Demo-User-Id' = '9f651752-0e86-5514-a4d0-a59b9357e9c3' }
$eligible = '72b0aaa0-c725-e98e-7994-baa900ff8162' # EMP-0001, eligible in both cases
$cases = @(
    @{ Session = 'a84bdec6-4d71-0327-872f-1dfbfdd0fe4e'; Assessment = 'da57e677-3f09-6d36-1a16-a025c1a3eb45'
       Enrolled = 9; Size = 3; Unqualified = '8c9cacc4-494c-059c-0090-56315d720bec' }
    @{ Session = '237d0400-a552-528f-c5c3-b0015773b838'; Assessment = '20a56a22-9105-ff63-e556-241ad95daf46'
       Enrolled = 29; Size = 20; Unqualified = '7c8475e0-f8f9-6e6f-024b-72c03410bf1c' }
)
$case = $cases[0]
$sourceUrl = "$assessorSource/api/domains/$domain/assessments/$($case.Assessment)/candidates"
$sourceFacts = Invoke-RestMethod $sourceUrl
$negative = $sourceFacts | Where-Object { $_.assessor.assessorId -eq $case.Unqualified }
if ($negative.assessor.isCertified -ne $true -or $negative.isQualified -ne $false) {
    throw 'The negative fixture does not match the expected source flags.'
}
$negative | ConvertTo-Json -Depth 4

$rosterUrl = "$origin/api/sessions/$($case.Session)/participations"
function Get-D04Roster { (Invoke-RestMethod $rosterUrl -Headers $demoUser).items }
$enrolled = @(Get-D04Roster | Where-Object enrollmentStatus -eq 'enrolled')
if ($enrolled.Count -ne $case.Enrolled -or @($enrolled | Where-Object { $_.activeAssignment -or $_.revision -ne 0 }).Count) {
    throw 'Start D04 with the standard data and an empty assignment database.'
}
$rows = @($enrolled | Select-Object -First $case.Size)
"$origin/#toetsmomenten/$($case.Session)"
$rows | Select-Object @{Name='Student';Expression={$_.student.studentNumber}}, isResit, participationId, revision
```

In S03 select the printed students and attempts. Open S04 with `Toewijzen`,
choose `Assessor 001` and `Assessor 002` and use
`Verdeling bekijken en aanpassen` to change one proposed choice. Cancel
with `Annuleren`. Submit the controlled batch through the API. The first
row uses the unqualified assessor and the remaining rows use EMP-0001.
See the [assignment command contract](../contracts/http-api.md#commands-partial-results-and-recovery).

```powershell
$items = for ($i = 0; $i -lt $rows.Count; $i++) {
    $assessorId = if ($i -eq 0) { $case.Unqualified } else { $eligible }
    @{ participationId = $rows[$i].participationId; assessorId = $assessorId
       expectedRevision = $rows[$i].revision }
}
$headers = $demoUser + @{ 'Idempotency-Key' = [guid]::NewGuid().ToString() }
$body = @{ items = @($items) } | ConvertTo-Json -Depth 4
$result = Invoke-RestMethod "$origin/api/assignments" -Method Post -ContentType application/json -Headers $headers -Body $body
$result.summary
$result.results | Select-Object participationId, status, errorCode, assignmentId, currentRevision
if ($result.summary.processedCount -ne ($case.Size - 1) -or $result.summary.failedCount -ne 1 -or
    $result.results[0].status -ne 'failed' -or $result.results[0].errorCode -ne 'assessorNotQualified') {
    throw 'Unexpected D04 bulk result.'
}
```

Expect the counts in the table and exactly one `failed` row with
`assessorNotQualified`. The failed participation is the first student and
attempt printed by the first block. Reload S03 and check that row is still
unassigned at revision 0. Record the successful rows before retrying.

```powershell
$successfulIds = @($result.results | Where-Object status -eq 'processed' | ForEach-Object participationId)
function Get-D04SuccessfulAssignments {
    Get-D04Roster | Where-Object { $_.participationId -in $successfulIds } |
        Select-Object participationId, revision,
            @{Name='assignmentId';Expression={$_.activeAssignment.assignmentId}},
            @{Name='eventId';Expression={$_.transfer.eventId}}
}
$before = @(Get-D04SuccessfulAssignments)
$before
```

In the refreshed S03, select only that failed participation and assign
`Assessor 001` (EMP-0001) in S04. Expect one processed result at revision 1.
Each selected participant should now have one active assignment. The following comparison
should produce no differences in the earlier successes' participation IDs,
assignment IDs, revisions or event IDs.

```powershell
$after = @(Get-D04SuccessfulAssignments)
Compare-Object $before $after -Property participationId, assignmentId, revision, eventId
$group = @(Get-D04Roster | Where-Object { $_.participationId -in $rows.participationId })
if ($group.Count -ne $case.Size -or @($group | Where-Object { !$_.activeAssignment -or $_.revision -ne 1 }).Count) {
    throw 'Every selected participant should now have an active assignment at revision 1.'
}
```

To preview a mixed result without writes to MariaDB, start example mode and open [S03 with the S08 controls](http://127.0.0.1:8765/?adapter=examples&tools=s08#toetsmomenten/8d727e93-6e53-5f3a-b3c8-d17fab40a6b6). Open `S08-testvoorbeelden`, select `Gemengde bulkuitkomst` and click `Bekijk resultaat`. Inspect the failed-row selection and record it as a UI fixture run. Use a fresh schema for an independent repeat. [PR #100](https://github.com/JarnoGerrets/assessor-assignment-poc/pull/100) contains the small and large automated cases. Accepting OB-05 for production remains a design decision.

## D05 Domain scope and restart

Continue the Live HTTP run with both D01 and D02 assignments. Record their assignment and event IDs before switching users.

1. In the same browser tab select `Demo Business`. Confirm that S02 contains different sessions. Paste the D01 link and check the unavailable-session message. Make the same roster read through `GET /api/sessions/{sessionId}/participations` with Business's `X-Demo-User-Id` value `4ebcf281-dd97-5d80-a700-921b346341bc`. Expect 404.
2. Open ASM-004 as Business, reload, and confirm the same user and roster remain selected. Switch back to Technology and check the current counts and relationships.
3. Restart only the API against the same disposable database and leave the sources running. Wait for the API health check to succeed. Reopen the Technology roster and its details. Expect the same two IDs and revisions, with no duplicate active relationships.

A fresh database would generate different IDs. Preserve the database until the before/after comparison is recorded. The [independent SQLite review](https://github.com/JarnoGerrets/assessor-assignment-poc/pull/63#pullrequestreview-6467601665) covers the earlier storage architecture. The live HTTP test suite provides separate automated MariaDB evidence. An independent manual replay of the current route remains open.

## D06 Messaging and source changes

Use the [dedicated Full integration setup](../setup.md#use-alternative-ports-and-a-dedicated-project)
with a fresh database and an [empty isolated broker](../service-bus-setup.md#prepare-the-isolated-test-broker).
The commands below show the default application host ports. Substitute the
ports chosen for your run. Use `Demo Technology` in two tabs, one on the
session's roster and the other on details. For a shorter feedback wait, set
`AssignmentFeedback__TimeoutSeconds` before starting the API. Keep other
publishers and consumers off the test broker.

```powershell
$consumer = 'http://localhost:5163/api'
$resit = '3aab019d-61a0-d17b-28e3-996e779fb2da'
$assessor = '72b0aaa0-c725-e98e-7994-baa900ff8162'
$assessment = 'da57e677-3f09-6d36-1a16-a025c1a3eb45'
$enrollment = "http://127.0.0.1:5181/simulation/participations/$resit/enrollment"
$qualification = "http://127.0.0.1:5182/simulation/assessors/$assessor/qualifications/$assessment"
function Set-DemoMode($mode) {
    Invoke-RestMethod "$consumer/mode/$mode" -Method Post
}
function Set-DemoFlag($uri, [bool]$enabled) {
    Invoke-RestMethod $uri -Method Post -ContentType application/json -Body (@{ enabled = $enabled } | ConvertTo-Json)
}
```

Use `Assessor 001` for these assignments. Inspect the event ID, revision and status in `Invoke-RestMethod "$consumer/state"` between actions.

| Step | Action | Expected result |
| --- | --- | --- |
| A | Set `Normal` and assign STU-0002 on ASM-002, 15 December 2026 at 10:00. | Local decision, consumer receipt and `Bevestigd` transfer. Keep this assignment as a control. |
| B | Set `Failure` and assign STU-0002 on the January ASM-001 resit. Restore `Normal` and use `Opnieuw aanbieden` in S08. | Local assignment stays stored, external processing fails, then the same current revision is confirmed after retry. |
| C | Set `Silent` and assign STU-0003 on the same ASM-002 moment as A. Wait for the feedback deadline, restore `Normal` and retry. | Consumer state already contains the assignment at the first processing. The app shows `Bevestiging uitgebleven` after the deadline. The repeated event is recognized and feedback can confirm receipt. |
| D | Open details for the January resit and run `Set-DemoFlag $enrollment $false`. Wait for central revalidation and transfer feedback before restoring with `$true`. | Assignment ends automatically with `Participation withdrawn` in the audit. Re-enrollment restores eligibility without restoring the relationship. |
| E | Reassign that resit and wait for confirmation. Run `Set-DemoFlag $qualification $false`, wait for the outcome, then restore with `$true`. | `Assessment qualification revoked` is recorded for the resit. Both ASM-002 assignments remain. Restoring qualification does not recreate the ended relationship. |

Wait for the API's completion log for each source event ID before reversing a source flag. Revalidation reads the current source facts, which can otherwise already be restored. For a fresh repeat, stop the test hosts, use a new disposable database and broker, and start with `Normal` and the standard fixture state. The [messaging contract](../contracts/messaging.md) explains correlation and recovery. [PR #91](https://github.com/JarnoGerrets/assessor-assignment-poc/pull/91) records two broker runs at `a9a5e2f`. Consult the [evidence index](../evidence/README.md) for later checks.

## D07 Screen and collaboration review

Use a clean Live HTTP database with `Demo__TechnologyColleagues=true` on the API. Use the fixed date and Technology fixture data. For transfer retry with actual broker feedback, use D06 on Full integration. The [frontend guide](../frontend.md) describes the screen labels and provides current captures.

1. In S01 follow the workload and attention cards into S02. Search and filter, open a scheduled test and a submission, and check S02 restoration after Back. Exercise direct links, keyboard navigation and a different user domain.
2. In S03 filter by status, assessor or transfer issues, select rows with mouse and keyboard, and verify hidden selections remain visible in the count. Exercise S04–S08 through D01, D03 and D04, using each route's starting conditions. Check text, focus, cancellation, confirmation, history and recovery. Compare the observed screens to the agreed reference with the reviewer.
3. Select `Bas` and `Jarno` in separate tabs and open the same session. Verify that each sees the other. Open another session or leave the session and verify the corresponding presence changes. Edit a proposal during a colleague's arrival, then have the colleague assign one of the proposed participants. The first change updates presence only. The assignment change requires review of the affected proposal.
4. Open `Beoordelaars`. Search for a name or personnel number, choose ASM-001 in `Bevoegd voor`, sort by `Actieve toewijzingen` and expand an assessor's qualifications. In a separate tab make a relevant local assignment change and check the refreshed overview.
5. Review a larger cohort. In the standard data use the 29 enrolled Database Design roster and record the selection size. For the dedicated 300-participant test use the [testing guide](../testing.md) and record its synthetic dataset separately. Where an independent reviewer uses the example adapter, mark their results as frontend-only.

Reset filters with `Wissen`, close extra tabs and use a fresh schema before repeating the recorded writes. Return to the usual five users by restarting without the colleagues setting. Supporting prior walkthroughs were integrated with [PR #101](https://github.com/JarnoGerrets/assessor-assignment-poc/pull/101). The joint screen and demo comparison, including the navigation change that places `Toewijzingen` inside `Toetsmomenten`, and the independent repeat are still tracked in [#46](https://github.com/JarnoGerrets/assessor-assignment-poc/issues/46).

## Functional design traceability

| Functional criterion | Routes |
| --- | --- |
| FO-AC01 Participation identity and one eligible assignment | D01, D02 |
| FO-AC02 Access to sessions, participants and assessor information | D01, D03, D07 |
| FO-AC03 Lifecycle and separate attempts | D03, D06 |
| FO-AC04 Partial bulk and targeted recovery | D04 |
| FO-AC05 Local registration and external transfer | D06 |
| FO-AC06 Revalidation, revision conflicts and safe retry | D02, D03, D04, D06 |
| FO-AC07 Domain isolation | D05 |
| FO-AC08 Ended relationships and audit | D03, D06 |
| FO-AC09 Navigation, confirmations, errors and feedback | D01–D07 |
| FO-AC10 Workload, selection and larger groups | D04, D07 |

FO-AC11 is outside the PoC scope. OB-04 concerns eligibility after completion. OB-05 concerns partial writes. Their implemented behavior is in the [business rules](../business-rules.md). Record the tested revision, data, expected and actual results, evidence, differences and reviewer for any remaining joint acceptance.
