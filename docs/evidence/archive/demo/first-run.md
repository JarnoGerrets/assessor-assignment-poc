# First assignment walkthrough (POC-16, #28)

> Historical record. See the [evidence index](../../README.md) for scope and reverification. [Baseline copy](https://github.com/JarnoGerrets/assessor-assignment-poc/blob/20fb6d2369aa18de3f083f29d12e77a2ec39fac5/docs/demo/first-run.md).

Start the three hosts with a fresh database as described in the [README](https://github.com/JarnoGerrets/assessor-assignment-poc/blob/20fb6d2369aa18de3f083f29d12e77a2ec39fac5/README.md). No fixture publication is needed.

1. Open [the application](http://localhost:5140/) with the default HTTP adapter. Select Demo Technology. In S02 open **ASM-001 Java Programming, 4 January 2027 at 10:00 Amsterdam time**. The December session is completed and does not allow new assignments.
2. In S03 select only STU-0002. Choose **Toewijzen** and confirm Assessor 001 in S04. Check the local result and transfer in S08. Return to participants and repeat for STU-0003 with Assessor 002.
3. For the negative check below, keep STU-0004 unassigned. Run the request once. In the recorded run it was sent between the two successful assignments.
4. Switch to Demo Business and verify that the Technology session is absent. Request the same participant list directly as Business. Open a Business session and press F5. Check that the selected user and session URL are unchanged. Switch back to Technology, reopen the original session, reload, and compare the two assignments with the records in MariaDB. See [demo identity per tab](https://github.com/JarnoGerrets/assessor-assignment-poc/blob/20fb6d2369aa18de3f083f29d12e77a2ec39fac5/docs/frontend.md#demo-identity-per-tab-poc-39).
5. Record the IDs, restart the API using the same database in window 3. Wait for health, then reload without rerunning the publishers. Compare IDs within the run. A fresh database generates new assignment and event IDs.

## Negative checks

```powershell
$base = 'http://localhost:5140/api'
$session = 'a84bdec6-4d71-0327-872f-1dfbfdd0fe4e'
$headers = @{
    'X-Demo-User-Id' = '9f651752-0e86-5514-a4d0-a59b9357e9c3'
    'Idempotency-Key' = [guid]::NewGuid().ToString()
}
$body = @{ items = @(@{
    participationId = '392f9d4e-f132-fa04-4ce2-ce98e6b502f7'
    assessorId = '8c9cacc4-494c-059c-0090-56315d720bec'
    expectedRevision = 0
}) } | ConvertTo-Json -Depth 4
$result = Invoke-RestMethod "$base/assignments" -Method Post -ContentType application/json -Headers $headers -Body $body
$result.results | Format-List status,errorCode,currentRevision,assignmentId
$business = @{ 'X-Demo-User-Id' = '4ebcf281-dd97-5d80-a700-921b346341bc' }
# Expected HTTP 404. Inspect the error body for resourceNotFound.
Invoke-RestMethod "$base/sessions/$session/participations" -Headers $business
```

## Expected and observed results

The table records the earlier run at `6f6aaec`. Use [the current startup guide](https://github.com/JarnoGerrets/assessor-assignment-poc/blob/20fb6d2369aa18de3f083f29d12e77a2ec39fac5/README.md#start-from-powershell) for a new MariaDB run. Preserve existing work by using a disposable database.

| Check | Expected | Observed |
|---|---|---|
| Initial session | 9 enrolled, no valid assignments | 0 of 9, notAssigned |
| Two confirmations | Different qualified assessors, one revision each | STU-0002 → EMP-0001 and STU-0003 → EMP-0002, both revision 1 |
| Invalid choice | EMP-0003 is certified but unqualified for ASM-001. No writes | HTTP 200, failed row with assessorNotQualified, revision 0, no event. All four table counts unchanged |
| Business access | No access to Technology participants | HTTP 404 resourceNotFound before and after restart |
| Reload and restart | Same two assignments and events, no duplicates | partiallyAssigned, 2 valid and 7 missing. Two rows each in Assignments, AssignmentAuditLogs, AssignmentRevisions and OutboxMessages |

The recorded identifiers below are from Bas’s earlier run at `6f6aaec`.

### Identifiers before and after the final restart

| Student | ParticipationId | AssignmentId | EventId |
|---|---|---|---|
| STU-0002 | `3aab019d-61a0-d17b-28e3-996e779fb2da` | `8d168389-4f18-484b-8644-4a839b5ee610` | `0ae97c7f-3ff8-4fd3-a773-b0698ba5c848` |
| STU-0003 | `a8787ba0-9527-b9dc-3f89-ca788895a9b0` | `e582dcc3-9ccd-403c-9e7e-a710d893b52f` | `e6cd9b67-7a9a-4fe0-9f28-61d6267e3c15` |

Both audit actions were Created. Both transfers remained pendingPublication. Outbound publication and external feedback are outside this run.

[FirstAssignmentTests](../../../../tests/AssessorAssignment.Tests/Api/FirstAssignmentTests.cs) exercises the API with both HTTP sources without a live broker or browser. Run it with `dotnet test AssessorAssignment.sln --filter FullyQualifiedName~FirstAssignmentTests`.

## Independent replay

On 22 December 2026 Jarno independently repeated D01, D02 and D05 on `e9ff9a3` with SQLite, the local Service Bus emulator, the API and the frontend. The [PR #63 review](https://github.com/JarnoGerrets/assessor-assignment-poc/pull/63#pullrequestreview-6467601665) and [issue #28](https://github.com/JarnoGerrets/assessor-assignment-poc/issues/28) confirm 158 passing tests, 1,000 processed source messages, two different assessors, refusal of an unqualified choice without changes to the four checked tables, domain isolation and persistence across restart. The reviewer observed no differences within that scope.

**Open on MariaDB.** Repeat the browser steps independently on the current architecture. Record the tested commit, actual IDs, counts, timestamps and any differences. The earlier SQLite run and automated database checks do not establish this result.
