# Targeted mutations (POC-28)

> Historical record. See the [evidence index](../../README.md) for scope and reverification. [Baseline copy](https://github.com/JarnoGerrets/assessor-assignment-poc/blob/20fb6d2369aa18de3f083f29d12e77a2ec39fac5/docs/demo/mutations.md).

Use only the synthetic [SimulationData](../../../../mocks/SimulationData). These loopback POSTs change the running sources and send the existing [v1 events](https://github.com/JarnoGerrets/assessor-assignment-poc/blob/20fb6d2369aa18de3f083f29d12e77a2ec39fac5/docs/message-contracts.md). The central listeners reread the current HTTP facts before ending active relationships. Keep the sources running until processing completes.

## Start a clean run

Use PowerShell at the repository root with .NET 10, Python 3.11+ and Docker Desktop. Reserve ports 3328, 5673, 5301, 5181, 5182, 5163 and 5140. Check `docker compose ls -a` first. Use unused project names and empty subscriptions. Only proceed after accepting the Microsoft terms for the [isolated emulator](https://github.com/JarnoGerrets/assessor-assignment-poc/blob/20fb6d2369aa18de3f083f29d12e77a2ec39fac5/docs/service-bus-setup.md#isolated-acceptance-run). Keep other listeners off this broker.

In window 1 build once and start the existing disposable services. Keep this window for the API and cleanup. Environment variables last for this shell only.

```powershell
dotnet build -c Release
$env:COMPOSE_PROJECT_NAME = 'poc28-test'
$env:ASSIGNMENT_TEST_PORT = '3328'
$env:ASSIGNMENT_TEST_PASSWORD = [guid]::NewGuid().ToString('N')
$env:POC06_SQL_PASSWORD = 'Poc28!' + [guid]::NewGuid().ToString('N')
docker compose -f infrastructure/docker-compose.mariadb-test.yml up -d --wait
docker compose -p poc26-feedback-bus -f infrastructure/docker-compose.student-test.yml up -d
# Repeat until healthy
Invoke-RestMethod http://127.0.0.1:5301/health
```

For automated verification run these commands **before** starting interactive hosts. The optional restart flag stops and restarts only the dedicated `poc26-feedback-bus` emulator. Omit it to skip the outage. The [mutation test](../../../../tools/validate_mutations.py) peeks at both source subscriptions before starting the API for each action. The real listener processes the inspected message. The [event suite](../../../../tools/validate_events.py) includes the no-argument replay of exactly 900 student and 100 assessor events.

```powershell
python -u tools/validate_mutations.py --restart-test-broker
python -u tools/validate_events.py
```

Set this variable in **each** service window (1–4).

```powershell
$env:SERVICE_BUS_CONNECTION_STRING = 'Endpoint=sb://localhost:5673;SharedAccessKeyName=RootManageSharedAccessKey;SharedAccessKey=SAS_KEY_VALUE;UseDevelopmentEmulator=true;'
```

Run one command per window. Leave the consumer in its default Normal mode. You can verify outbound receipt independently at [the consumer state endpoint](http://localhost:5163/api/state).

```powershell
# Window 2
dotnet run -c Release --no-build --project mocks/StudentPublisher -- serve
# Window 3
dotnet run -c Release --no-build --project mocks/AssessorPublisher -- serve
# Window 4
dotnet run -c Release --no-build --project mocks/AssessmentConsumer
```

Back in window 1 start the API with a fresh test schema. To keep local history across an API restart, repeat only the last line.

```powershell
$schema = python tools/test_database.py create
if ($LASTEXITCODE -ne 0 -or $schema -notmatch '^poc_test_[0-9a-f]{32}$') { throw 'Schema creation failed' }
$env:ConnectionStrings__DefaultConnection = "Server=127.0.0.1;Port=$env:ASSIGNMENT_TEST_PORT;Database=$schema;User ID=assignment_test;Password=$env:ASSIGNMENT_TEST_PASSWORD"
dotnet run -c Release --no-build --project src/AssessorAssignment.Api --launch-profile http
```

## Set up the controls

Use window 5 for all remaining requests. Open [S03](http://localhost:5140/) as Demo Technology on ASM-001, 4 January 2027. STU-0002 (`07a6f4c6-f0ff-13fc-0fdd-95aa1a6ddbeb`) starts enrolled in nine sessions across six assessments. The first ASM-001 session is completed. Target only the resit.

| Variable | Session | Initial assignment to create |
| --- | --- | --- |
| `$resit` | ASM-001, 4 Jan 2027 | EMP-0001 |
| `$other` | ASM-002, 15 Dec 2026 | EMP-0001 |
| `$social` | ASM-013, 26 Dec 2026, Social Sciences | EMP-0021 |

```powershell
$ErrorActionPreference = 'Stop'
$student = 'http://127.0.0.1:5181'
$staff = 'http://127.0.0.1:5182'
$api = 'http://localhost:5140/api'
$tech = '448cea16-2697-7880-da31-9b05a4d8cd78'
$arts = '67cdea15-3387-2182-e844-cf8f86b62a70'
$resit = '3aab019d-61a0-d17b-28e3-996e779fb2da'
$other = '898fb7cc-de2e-fa9b-a537-eadb13e93cd3'
$social = '0af0dc0a-771b-d5cf-052d-af653bd61181'
$emp = '72b0aaa0-c725-e98e-7994-baa900ff8162'
$asm = 'da57e677-3f09-6d36-1a16-a025c1a3eb45'
$enrollment = "$student/simulation/participations/$resit/enrollment"
$qualification = "$staff/simulation/assessors/$emp/qualifications/$asm"
$certification = "$staff/simulation/assessors/$emp/certification"

function Get-DemoHeaders($Key) {
    $user = if ($Key -eq $social) { '46261f07-3869-5dc6-a84a-28308812dde9' } else { '9f651752-0e86-5514-a4d0-a59b9357e9c3' }
    @{ 'X-Demo-User-Id' = $user }
}
function New-DemoAssignment($Key, $Employee, $Revision) {
    $headers = Get-DemoHeaders $Key
    $headers['Idempotency-Key'] = [guid]::NewGuid().ToString()
    $body = @{ items = @(@{ participationId=$Key; assessorId=$Employee; expectedRevision=$Revision }) } | ConvertTo-Json -Depth 4
    $result = Invoke-RestMethod "$api/assignments" -Headers $headers -Method Post -ContentType application/json -Body $body
    if ($result.results[0].status -ne 'processed') { throw ($result.results[0] | ConvertTo-Json) }
    $result.results[0] | Select-Object participationId, assignmentId, currentRevision
}
function Set-SimulationFlag($Uri, [bool]$Enabled) {
    $body = @{ enabled=$Enabled } | ConvertTo-Json
    Invoke-RestMethod $Uri -Method Post -ContentType application/json -Body $body
}
function Get-DemoAttempts {
    foreach ($domain in $tech,$arts) {
        $root = "$student/api/domains/$domain/sessions"
        foreach ($session in (Invoke-RestMethod $root)) {
            (Invoke-RestMethod "$root/$($session.sessionId)/participations") |
                Where-Object studentId -eq '07a6f4c6-f0ff-13fc-0fdd-95aa1a6ddbeb'
        }
    }
}
$before = @(Get-DemoAttempts)
if ($before.Count -ne 9 -or ($before | Where-Object enrollmentStatus -ne enrolled)) { throw 'Check source baseline' }
New-DemoAssignment $resit $emp 0
New-DemoAssignment $other $emp 0
New-DemoAssignment $social '4120291d-fe26-63b1-fe60-ae971e435ba6' 0
```

Use this check after each action. It compares all eight control rows including profile, session and resit data. The qualification lookup shows both flags for all three Technology assessments. The three history records show which assignment ended, its revision, reason and source EventId. Record the initial assignment IDs so that you can compare them later.

```powershell
function Show-DemoState {
    $now = @(Get-DemoAttempts)
    $controls = { $_.participationId -ne $resit }
    if (($before | Where-Object $controls | ConvertTo-Json -Depth 6) -cne
        ($now | Where-Object $controls | ConvertTo-Json -Depth 6)) { throw 'Another participation changed' }
    $now | Format-Table participationId,enrollmentStatus,isResit
    $keys = foreach ($id in $asm,'20a56a22-9105-ff63-e556-241ad95daf46','03333189-80d3-73e8-a6d1-6b2fa5878f50') {
        @{ assessorId=$emp; assessmentId=$id }
    }
    $body = @{ keys=$keys } | ConvertTo-Json -Depth 4
    $facts = Invoke-RestMethod "$staff/api/domains/$tech/qualifications/lookup" -Method Post -ContentType application/json -Body $body
    $facts.items | Format-Table @{n='Assessment';e={$_.key.assessmentId}},isCertified,isQualified
    foreach ($key in $resit,$other,$social) {
        $history = Invoke-RestMethod "$api/participations/$key/history" -Headers (Get-DemoHeaders $key)
        $history | Select-Object participationId, revision | Format-List
        $history.assignments | Format-Table assignmentId,endedAt,endReason
        $history.audit | Format-List assignmentId,action,reason,sourceEventId
    }
}
Show-DemoState
```

All flags start true. Each relationship starts active at revision 1. Run the following commands **one line at a time**. After **each** flag POST, match its returned `eventId` to `Completed <topic> message <eventId>` in window 1 before checking state or continuing. The response confirms the send only. Reversing too early can cause the listener to observe the restored fact. Each successful POST publishes exactly one source event with a fresh ID, also when repeating a value. Outgoing assignment changes have their own IDs.

## 1. Withdraw and re-enrol just the resit

```powershell
Set-SimulationFlag $enrollment $false
Show-DemoState
Set-SimulationFlag $enrollment $true
Show-DemoState
```

Expect `ParticipationUpserted` on `student-events` for `$resit`, session `a84bdec6-4d71-0327-872f-1dfbfdd0fe4e`, same student and `isResit=true`. Status goes from `enrolled` to `withdrawn` and back. S03 shows **Uitgetekend** and the enrolled count drops from nine to eight. Only the resit ends at revision 2 with **Participation withdrawn**. After re-enrolment the count returns to nine and the row has no active assignment. Both control assignments retain their IDs and revision 1.

## 2. Revoke and restore one qualification

Create a new relationship for the enrolled resit at revision 3. Keep the two controls active.

```powershell
New-DemoAssignment $resit $emp 2
Set-SimulationFlag $qualification $false
Show-DemoState
Set-SimulationFlag $qualification $true
Show-DemoState
```

Expect `AssessorQualificationUpserted` on `assessor-events`. Only EMP-0001 × ASM-001 changes `isQualified` from true to false and back. Certification stays true. The resit ends at revision 4 with **Assessment qualification revoked**. EMP-0001 remains active on ASM-002. Restoring eligibility leaves the resit unassigned. All nine enrolments and both control histories stay unchanged.

## 3. Revoke and restore certification

Create the next resit relationship at revision 5. EMP-0001 now has two active assignments again.

```powershell
New-DemoAssignment $resit $emp 4
Set-SimulationFlag $certification $false
Show-DemoState
Set-SimulationFlag $certification $true
Show-DemoState
```

Expect `AssessorUpserted` on `assessor-events` with the same EMP-0001 profile and `isCertified` changing from true to false and back. Qualifications stay true. Loss ends **both** Technology relationships at revisions 6 and 2 with **Assessor certification revoked** and the same source EventId. Certification applies wherever the employee is active, potentially across domains. This fixture links each employee to only one domain. EMP-0021 stays active at revision 1. Neither relationship reopens on restoration. All enrolments remain intact.

## Recovery and repeat runs

- Unknown participation, employee, assessment or absent pair gives 404 with messaging enabled. Missing or non-boolean `enabled` gives 400 and unsupported media gives 415. Without broker configuration a valid local command returns 503 before changing a row. These cases publish nothing.
- If sending fails or acknowledgement is uncertain, the source has **already** changed. A connected caller can receive 503 with `publicationUnconfirmed` and the attempted ID. Inspect `Show-DemoState` and the listener log. Once the broker is healthy, repeat the same desired value. The new ID allows revalidation and an already ended relationship remains closed. There is no durable source retry queue.
- Restarting window 2 restores only the student fixture. Restarting window 3 restores only staff and qualifications. Neither publishes events or clears MariaDB. Reissue required flags to trigger revalidation. Running either publisher without arguments replays its original signals without resetting a live host.
- To restore the starting mapping while keeping history, run `New-DemoAssignment $resit $emp 6` and `New-DemoAssignment $other $emp 2` after step 3. These create new IDs at revisions 7 and 3. To repeat from revision zero, use a fresh schema in window 1 and fresh source processes. Keep the old schema and its connection details if you need the audit trail.

For the optional [session filtering exercise](../phase-4.md#live-browser-measurements), open a different Technology roster and S02. Run these synthetic profile changes separately after the comparisons. A student rename leaves S02 untouched. An assessor profile signal can also represent a certification change.

```powershell
Invoke-RestMethod "$student/simulation/students/07a6f4c6-f0ff-13fc-0fdd-95aa1a6ddbeb/name" -Method Post -ContentType application/json -Body '{"firstName":"Demo"}'
Invoke-RestMethod "$staff/simulation/assessors/$emp/name" -Method Post -ContentType application/json -Body '{"firstName":"Test"}'
```

When finished, stop the four processes with Ctrl+C. Stop only the disposable projects from window 1. These commands retain the database volume. To reuse it, keep the same test password and project name. Store credentials privately before closing that shell.

```powershell
docker compose -p poc26-feedback-bus -f infrastructure/docker-compose.student-test.yml stop
docker compose -f infrastructure/docker-compose.mariadb-test.yml stop
```
