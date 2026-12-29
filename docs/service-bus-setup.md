# Local Service Bus and isolated tests

> Choose [live HTTP or full integration](../README.md#start-from-powershell) before starting hosts. The regular emulator uses ports 5672 and 5300. The isolated [D06 run](demo/exchange.md) uses 5673 and 5301. Keep their subscriptions and processes separate.

Use Docker Desktop with Linux containers, the .NET 10 SDK and PowerShell. The [README](../README.md) includes prerequisites. Run `.\setup.ps1` from the repository root for the regular broker. It requests acceptance of the emulator and SQL Server terms when generating an ignored infrastructure/.env. It retains existing credentials. Check `Invoke-RestMethod http://localhost:5300/health`. The script sets the emulator connection in the invoking process only. Use the README commands in each new window.

| Topic | Subscription | Responsibility |
|---|---|---|
| student-events | assignment-service | StudentListener |
| assessor-events | assignment-service | AssessorListener |
| assignment-events | assessment-consumer | [AssignmentPublisher](assignment-publisher.md) sends the saved envelope to AssessmentConsumer |
| assignment-feedback | assignment-service | [FeedbackListener](assignment-feedback.md) |

For a smoke test start both source hosts and the API as in the README. Use a [targeted mutation](demo/mutations.md). Inspect the central completion log and the [database](phase-5.md). The no-argument publishers replay the fixed 900 and 100 events. These are optional. The consumer handles assignment-events only. For a development instance with the emulator variable set run `dotnet run --project .\mocks\AssessmentConsumer` and inspect /api/state on its listening address.

## Isolated acceptance run

Use an unused Compose project and free ports 5673 and 5301. Check Docker Desktop first. This file sets ACCEPT_EULA=Y. Run only after accepting the Microsoft terms. Start with empty subscriptions. The script requires Python 3.10+ and the .NET SDK, including NuGet access for the file-based SDK probe.

```powershell
. .\infrastructure\database.ps1
docker compose -f infrastructure/docker-compose.mariadb-test.yml up -d --wait
dotnet build -c Release
$env:POC06_SQL_PASSWORD = 'Poc24!' + [guid]::NewGuid().ToString('N')
docker compose -p poc26-feedback-bus -f infrastructure/docker-compose.student-test.yml config --quiet
docker compose -p poc26-feedback-bus -f infrastructure/docker-compose.student-test.yml up -d
# Wait for healthy before running the probe
Invoke-RestMethod http://localhost:5301/health
python -u tools/validate_events.py --restart-test-broker --restart-test-database
```

The database flag restarts only the isolated test MariaDB between API instances. Run this separately from other database tests. The optional broker restart flag checks container identity and port and stops only the named isolated emulator after the normal load test. The API registers 300 more rows during the outage. The test starts the broker again and checks recovery with the same API and consumer. The emulator may lose queued messages on restart. Preserve outstanding work before stopping any shared environment.

The test uses temporary process directories, real HTTP processes, a loopback proxy and fresh databases. The [SDK probe](../tools/BusProbe.cs) peeks at all four subscriptions and their dead-letter queues and sends controlled student duplicates. The API is the only feedback receiver. The test compares durable receipts with the outgoing IDs, participations, revisions and consumer state. Only the API sends assignment events. Start with an empty assessment subscription, especially after a browser test without a consumer. The separate `python tools/validate_phase2.py` run deliberately disables messaging and checks pending rows. After inspecting the result, stop only this disposable project.

```powershell
docker compose -p poc26-feedback-bus -f infrastructure/docker-compose.student-test.yml down -v
```

For startup failures inspect `docker compose -p poc26-feedback-bus -f infrastructure/docker-compose.student-test.yml logs`, free ports and Docker memory. The development stack uses the separate infrastructure/docker-compose.yml. Stop it with `docker compose -f infrastructure/docker-compose.yml stop` only when other users and processes no longer need it.
