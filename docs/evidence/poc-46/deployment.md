# Local container and deployment rehearsal

The [baseline](README.md#scope-and-application-baseline) was built as four
Linux/amd64 images from committed inputs using `git archive` through the
repository's release tool. The HTTPS rehearsal used `assessor-p46-rehearsal`
with dedicated database and emulator SQL volumes and separate database
identities. The existing container image cache was available. All tags and
builds stayed local.

## Reproduction and recorded outcomes

Use the [application worktree and path variables](README.md#reproduce-the-verification).
Confirm the project name, ports and subnet are unused. After verifying the
local license prerequisites in the [deployment guide](../../deployment.md#prepare-independent-local-environments),
run the following with the exact settings used in this rehearsal.

```powershell
$project = 'assessor-p46-rehearsal'
$release = Join-Path $applicationRoot '.artifacts/p46-release.json'
$envFile = Join-Path $rehearsalRoot 'rehearsal.env'
$ca = Join-Path $rehearsalRoot 'cert.pem'
$url = 'https://localhost:18496'
python tools/prepare_rehearsal.py --directory $rehearsalRoot --project $project --https-port 18496 --broker-port 15696 --broker-health-port 15396 --network 172.30.56.0/24 --accept-emulator-eula
dotnet restore tools/DeploymentConfiguration/DeploymentConfiguration.csproj
python tools/deploy.py build --commit $baseline --image-prefix assessor-p46-release --release $release
$a = @('--project', $project, '--env-file', $envFile, '--release', $release,
       '--url', $url, '--ca-file', $ca,
       '--overlay', 'infrastructure/compose.mariadb.yml',
       '--overlay', 'infrastructure/compose.emulator.yml',
       '--overlay', 'infrastructure/compose.rehearsal.yml')
python tools/deploy.py validate @a
python tools/deploy.py deploy @a --report (Join-Path $rehearsalRoot 'deployed.json')
```

The generated deploy report includes the SHA, image digests, actual running
image IDs and verification time. For a repeat with the same manifest, call
`deploy.py deploy` with the same arguments and a new report filename.

| Command or operation | Start (CET, 30 December 2026) | Duration | Exit | Observation |
| --- | --- | ---: | ---: | --- |
| `python -u tools/deploy.py build --commit 231f335532f1f545491a184148c7510ec023275d --image-prefix assessor-p46-release --release .artifacts/p46-release.json` | 02:22:05 | 44.38 s | 0 | All four images and release manifest built. |
| `python tools/prepare_rehearsal.py`, followed by `dotnet restore tools/DeploymentConfiguration/DeploymentConfiguration.csproj` | 02:22:42 | 6.25 s | 0 | Generated dedicated TLS, Compose and database initialization files. Restored deployment validator. |
| `python -u tools/deploy.py validate @a` with local profile | 02:23:13 | 12.69 s | 0 | Configuration accepted and image manifest verified. |
| `python -u tools/deploy.py deploy @a --report .artifacts/p46-rehearsal/deployed.json` | 02:23:26 | 128.64 s | 0 | Emulator healthy, migration current, HTTPS liveness and readiness, matching images, frontend assets and assignment and termination confirmation. Tool measured 119.71 s inside the deployment lock. |
| `python tools/deployment_smoke.py` with consumer `Failure` and 22 s deadlines | 02:26:33 | 29.00 s | 1 | The consumer rejected processing and returned failure feedback. Local cleanup committed at revision 4 and its consumer processing failed as injected. |
| Same command with consumer `Silent` | 02:27:04 | 34.97 s | 1 | The consumer applied the operation and withheld feedback. Local cleanup committed at revision 6 and the feedback wait timed out as injected. |
| `python -u tools/verify_rehearsal_recovery.py --project assessor-p46-rehearsal --url https://localhost:18496 --ca .artifacts/p46-rehearsal/cert.pem` | 02:27:41 | 143.02 s | 0 | Broker outage made readiness unhealthy while liveness stayed healthy. Assignment committed pending publication. Broker recovery confirmed the same event while the API process stayed up. Subsequent MariaDB, consumer and API restarts preserved the selected transfer and the sampled durable counts. |
| `python docs/evidence/poc-46/snapshot_rehearsal.py --project assessor-p46-rehearsal`, before and after the same ordered component restarts | 02:30:25 | 26.48 s | 0 | Readiness returned after each restart. Six ordered full-table content hashes matched after restart. |
| Same `deploy.py deploy` profile and manifest, with new report path `.artifacts/p46-rehearsal/repeat.json` | 02:31:18 | 51.65 s | 0 | Reused the initialized volume, confirmed current migrations and repeated successful startup and smoke. |

Both failure controls used the disposable consumer's private
`POST /api/mode/{mode}` on its container network, through Docker's
`--network container:<rehearsal-consumer>` and the existing rehearsal curl
image. The consumer was returned to `Normal` afterward. The smoke diagnostic
reported the failed feedback and the cleanup outcome. Independent SQL reads
found three ended smoke relationships, two audits per relationship, revision
6 and six correlated outbox records on the selected participation. Four
feedback receipts referenced those outbox events by `OriginalEventId`, with
no mismatched participation or revision. The silent run created no feedback
receipt. There were zero duplicate active relationships and zero orphan audits
at the check. The initial SQL observation joined on the feedback envelope ID.
The corrected check used the original event ID specified by the feedback contract.

To reproduce the negative cases, first check the disposable consumer label.
Switch modes through its private namespace. The smoke process should exit 1
in both controlled cases. Restore Normal before recovery.

```powershell
$consumer = @(docker ps --filter "label=com.docker.compose.project=$project" --filter 'label=com.docker.compose.service=assessment-consumer' --format '{{.ID}}')
if ($consumer.Count -ne 1 -or $consumer[0] -notmatch '^[0-9a-f]{12}$') { throw 'Expected one rehearsal consumer' }
$consumerId = $consumer[0]
$curlImage = 'curlimages/curl:8.20.0@sha256:b3f1fb2a51d923260350d21b8654bbc607164a987e2f7c84a0ac199a67df812a'
try {
    foreach ($mode in 'Failure','Silent') {
        docker run --rm --network "container:$consumerId" $curlImage -fsS --max-time 20 -X POST "http://127.0.0.1:8080/api/mode/$mode"
        if ($LASTEXITCODE -ne 0) { throw 'Consumer mode change failed' }
        python tools/deployment_smoke.py --url $url --ca $ca --timeout 22 --cleanup-timeout 22
        if ($LASTEXITCODE -ne 1) { throw 'Expected the injected feedback failure' }
    }
} finally {
    docker run --rm --network "container:$consumerId" $curlImage -fsS --max-time 20 -X POST 'http://127.0.0.1:8080/api/mode/Normal'
}
python tools/verify_rehearsal_recovery.py --project $project --url $url --ca $ca
```

MariaDB reported `11.4.10-MariaDB-ubu2404` and these three migration IDs.

- `20261223003424_InitialMariaDb`
- `20261223152212_ScheduleOutboxRetries`
- `20261223160404_RecordAssignmentFeedback`

In `INFORMATION_SCHEMA.SCHEMA_PRIVILEGES`, `assignment_runtime` had SELECT,
INSERT, UPDATE and DELETE on `assignments`. `assignment_migrator` also had
schema privileges including CREATE, ALTER, DROP, INDEX and REFERENCES.
The migration account lacked permission to inspect the other account's
grants. A subsequent privileged metadata read verified both scopes using
the dedicated container's database root identity.

[Recorded deploy result and image digests](deployment-result.json).
Earlier multi-environment, compatible rollback and version upgrade results
remain associated with their different image commits. See the
[POC-49 rehearsal record](../deployment-rehearsals.md).

## Data integrity across restarts

The recovery command observed the same assignment event and confirmed
transfer after the restart. The supplemental read-only snapshot then
serialized every column in primary-key order from one consistent MariaDB
transaction before and after an additional database, consumer and API
restart. SHA-256 values matched for all four relationship rows, one
revision row, seven audit rows, seven outbox rows, five feedback receipts
and three migration records. The hashes cover assignment and assessor IDs,
timestamps, actors, revisions, payloads, transfer metadata and feedback
identities. The comparison used a settled queue after the pending event
was confirmed. See the [snapshot command](snapshot_rehearsal.py) and
[before and after evidence](deployment-persistence.json).

Run the snapshot in a quiescent rehearsal after the recovery check has
confirmed the sampled transfer. Restart the named services in this order
and wait for HTTPS readiness after each.

```powershell
$snapshot = Join-Path $evidenceRoot 'snapshot_rehearsal.py'
$before = python $snapshot --project $project
if ($LASTEXITCODE -ne 0) { throw 'Before snapshot failed' }
$readiness = @'
import ssl
import sys
import time
import urllib.request

context = ssl.create_default_context(cafile=sys.argv[2])
for _ in range(60):
    try:
        with urllib.request.urlopen(sys.argv[1] + '/health/ready', context=context, timeout=5) as response:
            if response.read() == b'Healthy':
                sys.exit(0)
    except OSError:
        pass
    time.sleep(1)
sys.exit('Rehearsal readiness did not recover')
'@
foreach ($service in 'mariadb','assessment-consumer','api') {
    $ids = @(docker ps --filter "label=com.docker.compose.project=$project" --filter "label=com.docker.compose.service=$service" --format '{{.ID}}')
    if ($ids.Count -ne 1 -or $ids[0] -notmatch '^[0-9a-f]{12}$') { throw "Expected one rehearsal $service" }
    docker restart -t 20 $ids[0]
    if ($LASTEXITCODE -ne 0) { throw "Restart failed for $service" }
    $readiness | python - $url $ca
    if ($LASTEXITCODE -ne 0) { throw "Readiness failed after restarting $service" }
}
$after = python $snapshot --project $project
if ($LASTEXITCODE -ne 0) { throw 'After snapshot failed' }
if (($before -join "`n") -cne ($after -join "`n")) { throw 'Record contents changed' }
```

Before teardown, finish the browser or additional snapshot checks that
use this rehearsal. Run the following against the same dedicated project
and environment file after confirming their resource labels. The
`--volumes` option applies to the explicitly selected disposable project.

```powershell
$compose = @('-p', $project, '--env-file', $envFile,
             '-f', 'infrastructure/compose.app.yml',
             '-f', 'infrastructure/compose.migration.yml',
             '-f', 'infrastructure/compose.mariadb.yml',
             '-f', 'infrastructure/compose.emulator.yml',
             '-f', 'infrastructure/compose.rehearsal.yml',
             '--profile', 'integration', '--profile', 'migration')
& ./infrastructure/Invoke-ContainerCompose.ps1 @compose down --volumes
```
