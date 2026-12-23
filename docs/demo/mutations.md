# Targeted mutations

Start all three processes with the emulator setting from the [README](../../README.md). In the UI choose Demo Technology, ASM-001 on 4 January 2027, STU-0002 and assign EMP-0001. In a fourth PowerShell window resolve the exact keys and display them.

```powershell
$domain = '448cea16-2697-7880-da31-9b05a4d8cd78'
$student = 'http://127.0.0.1:5181'
$staff = 'http://127.0.0.1:5182'
$session = 'a84bdec6-4d71-0327-872f-1dfbfdd0fe4e'
$p = Invoke-RestMethod "$student/api/domains/$domain/participations/3aab019d-61a0-d17b-28e3-996e779fb2da"
if ($p.sessionId -ne $session) { throw 'Unexpected fixture' }
$a = (Invoke-RestMethod "$staff/api/domains/$domain/assessors") | Where-Object employeeNumber -eq 'EMP-0001'
$enrollment = "$student/simulation/participations/$($p.participationId)/enrollment"
$certification = "$staff/simulation/assessors/$($a.assessorId)/certification"
$qualification = "$staff/simulation/assessors/$($a.assessorId)/qualifications/$($p.assessmentId)"
$enrollment, $certification, $qualification
function Set-SimulationFlag([string]$Uri, [bool]$Enabled) {
    Invoke-RestMethod $Uri -Method Post -ContentType 'application/json' -Body (@{ enabled = $Enabled } | ConvertTo-Json)
}
Set-SimulationFlag $enrollment $false
# Wait for the matching Completed message before each reversal
Set-SimulationFlag $enrollment $true
# Explicitly assign again before testing each new loss
Set-SimulationFlag $qualification $false
Set-SimulationFlag $qualification $true
Set-SimulationFlag $certification $false
Set-SimulationFlag $certification $true
```

Run the commands individually. Inspect the returned event ID and central log. Keep the roster open in a connected browser to observe automatic updates. After an interruption, check the current state over HTTP. A participation change affects only that attempt. Qualification changes affect one existing pair. Certification changes affect that assessor across assessments. Re-enabling a flag never reopens a relationship.

To exercise [session filtering](../phase-4.md#live-browser-measurements), open a second Technology roster with a different student population and a third window on S02. Use the same variables from above. Each POST changes a synthetic first name and emits the existing profile event. The student change leaves S02 untouched. An assessor profile can also change certification, so an active assignment may require an overview refresh.

```powershell
Invoke-RestMethod "$student/simulation/students/$($p.studentId)/name" -Method Post -ContentType application/json -Body '{"firstName":"Demo"}'
Invoke-RestMethod "$staff/simulation/assessors/$($a.assessorId)/name" -Method Post -ContentType application/json -Body '{"firstName":"Test"}'
```

Mutation routes accept loopback callers in this synthetic environment. Missing broker configuration gives 503 before mutation. Unknown keys give 404 with messaging enabled. Each accepted command replaces one immutable fixture record in the host's memory before sending its v1 Upserted event. No external profile is sent to the central database. With a failed or uncertain send the changed state stays visible. Check it via HTTP and repeat the same desired value to publish with a fresh ID. There is no durable publisher retry queue. Restarting a source discards its changes, restoring SimulationData without sending events. Use a new demo database for a clean run or deliberately reissue needed changes. Running the no-argument publishers only sends the original signals.
