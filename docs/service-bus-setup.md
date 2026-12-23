# Local Service Bus and isolated tests

Use Docker Desktop with Linux containers, the .NET 10 SDK and PowerShell. The [README](../README.md) includes prerequisites. Run `.\setup.ps1` from the repository root for the regular broker. It requests acceptance of the emulator and SQL Server terms when generating an ignored infrastructure/.env. It retains existing credentials. Check `Invoke-RestMethod http://localhost:5300/health`. The script sets the emulator connection in the invoking process only. Use the README commands in each new window.

| Topic | Subscription | Responsibility |
|---|---|---|
| student-events | assignment-service | StudentListener |
| assessor-events | assignment-service | AssessorListener |
| assignment-events | assessment-consumer | AssessmentConsumer. Automatic dispatch from the outbox is open in #36 |
| assignment-feedback | assignment-service | Consumer responses. Central processing is open in #38 |

For a smoke test start both source hosts and the API as in the README. Use a [targeted mutation](demo/mutations.md). Inspect the central completion log and the [database](phase-5.md). The no-argument publishers replay the fixed 900 and 100 events. These are optional. The consumer handles assignment-events only. For a development instance with the emulator variable set run `dotnet run --project .\mocks\AssessmentConsumer` and inspect /api/state on its listening address.

## Isolated acceptance run

Use an unused Compose project and free ports 5673 and 5301. Check Docker Desktop first. This file sets ACCEPT_EULA=Y. Run only after accepting the Microsoft terms. Start with empty subscriptions. The script requires Python 3.10+ and the .NET SDK, including NuGet access for the file-based SDK probe.

```powershell
. .\infrastructure\database.ps1
docker compose -f infrastructure/docker-compose.mariadb-test.yml up -d --wait
dotnet build -c Release
$env:POC06_SQL_PASSWORD = 'Poc72!' + [guid]::NewGuid().ToString('N')
docker compose -p poc72-2212-live -f infrastructure/docker-compose.student-test.yml config --quiet
docker compose -p poc72-2212-live -f infrastructure/docker-compose.student-test.yml up -d
# Wait for healthy before running the probe
Invoke-RestMethod http://localhost:5301/health
python -u tools/validate_events.py --restart-test-broker
```

The optional restart flag checks container identity and port and restarts only the named isolated emulator after both subscriptions drain. The emulator may lose queued messages on restart. Do not rely on emulator persistence. Recheck authoritative facts and reissue uncertain changes from the source. Preserve outstanding work before stopping any shared environment.

The test uses temporary process directories, real HTTP processes, a loopback proxy to interrupt student reads and a fresh database. The test-only [SDK probe](../tools/BusProbe.cs) checks subscriptions, sends controlled duplicates and injects saved output for consumer verification. It never marks an outbox message published. After inspecting the result, stop only this disposable project.

```powershell
docker compose -p poc72-2212-live -f infrastructure/docker-compose.student-test.yml down -v
```

For startup failures inspect `docker compose -p poc72-2212-live -f infrastructure/docker-compose.student-test.yml logs`, free ports and Docker memory. The development stack uses the separate infrastructure/docker-compose.yml. Stop it with `docker compose -f infrastructure/docker-compose.yml stop` only when other users and processes no longer need it.
