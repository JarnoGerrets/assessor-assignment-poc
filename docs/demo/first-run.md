# First assignment walkthrough (POC-16, #28)

For the current branch follow the [phase 2 startup instructions](../phase-2.md#start-without-an-import) and continue at browser step 5. Sessions are available without import. The setup and counts below record the earlier broker-based run.

Bas tested commit `6f6aaec` on 22 December 2026 using the local Service Bus emulator, the API in Development, SQLite and the default HTTP frontend. The browser steps were performed manually. The API and database were checked separately before and after the final restart.

## Reproduce the run

Follow the [local setup](../../README.md) first. Use a fresh database for each independent run. Keep the same database when restarting the API. The recorded run used `poc-28-test.db`.

1. Start Docker Desktop. In PowerShell from the repository root, run `.\setup.ps1`. Verify that `http://localhost:5300/health` reports `healthy`. The script sets the emulator connection for this shell.
2. In that shell, start the API as a background job so the publishers can use the same environment.

```powershell
$env:ConnectionStrings__DefaultConnection = "Data Source=poc-28-$([guid]::NewGuid()).db;Foreign Keys=True"
$root = (Get-Location).Path
$runApi = {
    Set-Location $using:root
    dotnet run --project src/AssessorAssignment.Api --launch-profile http
}
$apiJob = Start-Job -ScriptBlock $runApi
```

3. Wait until `Invoke-RestMethod http://localhost:5140/health` returns `Healthy`. Check that the five users initially have no sessions. Inspect startup errors with `Receive-Job $apiJob -Keep`.
4. Run both publishers once in the same shell. Wait for processing to finish before checking totals.

```powershell
dotnet run --project mocks/StudentPublisher
dotnet run --project mocks/AssessorPublisher
```

5. Open [the application](http://localhost:5140/) with the default HTTP adapter. Select Demo Technology. In S02 open **ASM-001 Java Programming, 4 January 2027 at 10:00 Amsterdam time**. The December session is completed and does not allow new assignments.
6. In S03 select only STU-0002. Choose **Toewijzen** and confirm Assessor 001 in S04. Check the local result and transfer in S08. Return to participants and repeat for STU-0003 with Assessor 002.
7. For the negative check below, keep STU-0004 unassigned. Run the request once. In the recorded run it was sent between the two successful assignments.
8. Switch to Demo Business and verify that the Technology session is absent. Request the same participant list directly as Business. Switch back to Technology, reload, and compare the two assignments with the records in SQLite.
9. Record the IDs, stop the API with `Stop-Job $apiJob` and start it again with `$apiJob = Start-Job -ScriptBlock $runApi` in the same shell. Wait for health, then reload without rerunning the publishers. Compare IDs within the run. A fresh database generates new assignment and event IDs.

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

| Check | Expected | Observed |
|---|---|---|
| Import | 900 student and assessment events plus 100 assessor events | 1,000 Applied, 600 participations across 30 sessions and 5 domains |
| Initial session | 9 enrolled, no valid assignments | 0 of 9, notAssigned |
| Two confirmations | Different qualified assessors, one revision each | STU-0002 → EMP-0001 and STU-0003 → EMP-0002, both revision 1 |
| Invalid choice | EMP-0003 is certified but unqualified for ASM-001. No writes | HTTP 200, failed row with assessorNotQualified, revision 0, no event. All four table counts unchanged |
| Business access | No access to Technology participants | HTTP 404 resourceNotFound before and after restart |
| Reload and restart | Same two assignments and events, no duplicates | partiallyAssigned, 2 valid and 7 missing. Two rows each in Assignments, AssignmentAuditLogs, AssignmentRevisions and OutboxMessages |

### Identifiers before and after the final restart

| Student | ParticipationId | AssignmentId | EventId |
|---|---|---|---|
| STU-0002 | `3aab019d-61a0-d17b-28e3-996e779fb2da` | `8d168389-4f18-484b-8644-4a839b5ee610` | `0ae97c7f-3ff8-4fd3-a773-b0698ba5c848` |
| STU-0003 | `a8787ba0-9527-b9dc-3f89-ca788895a9b0` | `e582dcc3-9ccd-403c-9e7e-a710d893b52f` | `e6cd9b67-7a9a-4fe0-9f28-61d6267e3c15` |

Both audit actions were Created. Both transfers remained pendingPublication. Outbound publication and external feedback are outside this run.

[FirstAssignmentTests](../../tests/AssessorAssignment.Tests/Api/FirstAssignmentTests.cs) exercises the API and handlers without a live broker or browser. Run it with `dotnet test AssessorAssignment.sln --filter FullyQualifiedName~FirstAssignmentTests`.

**Pending** — Jarno's independent replay of D01, D02 and D05. Record the version, date, actual results and any differences before final sign-off.

