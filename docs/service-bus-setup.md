# Run an isolated local Service Bus test

The [development setup](setup.md#prepare-full-integration) starts the regular
emulator on ports 5672 and 5300. The isolated test broker in
[docker-compose.student-test.yml](../infrastructure/docker-compose.student-test.yml)
uses AMQP port 5673 and health port 5301. It provisions the same topics and
subscriptions with separate broker state. See the [hosting guide](service-bus-hosting.md)
for topology and the [messaging contract](contracts/messaging.md) for what the
handlers publish and consume.

## Prepare the isolated test broker

1. Reserve ports 5673 and 5301. Choose an unused Compose project. The broker
   restart test identifies the project by name and checks its container
   labels and port. Use `poc26-feedback-bus` if you intend to run that test.
2. Review the [emulator terms](https://learn.microsoft.com/en-us/azure/service-bus-messaging/test-locally-with-service-bus-emulator)
   and [SQL Server terms](https://www.microsoft.com/en-us/sql-server/sql-server-downloads).
   The test Compose file enables `ACCEPT_EULA=Y`.
3. Generate a test-only SQL password and launch the isolated broker from
   the repository root.

   ```powershell
   $env:POC06_SQL_PASSWORD = 'Test9!' + [guid]::NewGuid().ToString('N')
   docker compose -p poc26-feedback-bus -f infrastructure/docker-compose.student-test.yml config --quiet
   docker compose -p poc26-feedback-bus -f infrastructure/docker-compose.student-test.yml up -d
   Invoke-RestMethod http://localhost:5301/health
   ```

4. Wait for `healthy`. The [D06 walkthrough](demo/README.md) and automated
   harnesses use this broker. For interactive .NET hosts replace the
   [development emulator endpoint](setup.md#start-the-live-application) with
   `Endpoint=sb://localhost:5673` in the Service Bus connection string in
   every participating terminal. Keep other publishers and consumers away
   from this broker during a run.

## Exercise publication, feedback and recovery

Obtain a Release build and start the dedicated MariaDB test service as
described in [testing](testing.md). The MariaDB helpers read the environment
variables from the current terminal. When choosing a non-default MariaDB test
project, export `COMPOSE_PROJECT_NAME` for both Compose and the Python
commands. The Compose project named by the broker command remains separate.

```powershell
python -u tools/validate_events.py
```

The harness starts temporary HTTP hosts, passes messages through the actual
emulator, uses fresh database schemas and inspects durable feedback receipts.
It checks failure and recovery with a 300-participant load. Add
`--restart-test-broker` to stop and start only the checked broker container
against the same running API and consumer. Add `--restart-test-database` to
restart the MariaDB test service between API instances. Reserve both services
for this run before exercising either restart. The [.NET SDK probe](../tools/BusProbe.cs)
peeks at subscriptions and dead-letter queues and sends controlled student
duplicates. The API remains the feedback receiver.

Start each run with clean subscriptions. Messages left by a prior run can
affect recovery and load results. Use the broker in a disposable test stack
and check other sessions before stopping it. Emulator restart can lose queued
messages, so keep observations of persisted application records separate from
observations of broker state.

For startup failures, use `docker compose -p poc26-feedback-bus -f infrastructure/docker-compose.student-test.yml logs --tail 100`.
Check the free ports, Docker resources and SQL container initialization.
After collecting safe diagnostics, use:

```powershell
docker compose -p poc26-feedback-bus -f infrastructure/docker-compose.student-test.yml stop
```

This leaves the named test stack in place. To reclaim its containers and
networks when the run is complete, use `down` on the same project.
The [hosting guide](hosting.md#health-and-recovery) covers operational health.
