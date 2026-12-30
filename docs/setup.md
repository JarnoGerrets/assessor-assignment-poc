# Run the application locally

These commands use PowerShell at the repository root on Windows. The
[container guide](containers.md) covers running the application itself in Docker.
Use individual terminals for the application hosts so each host has its own
configuration and logs.

## Prerequisites and checkout

| Requirement | Version or purpose |
| --- | --- |
| Git, PowerShell and a current browser | PowerShell 5.1 or later for the supplied scripts. |
| Python | Python 3.11 or later for the standalone preview and test tools. |
| .NET SDK | A stable .NET 10 SDK. [global.json](../global.json) specifies 10.0.100 with feature-band roll-forward. |
| Docker Desktop with Linux containers | Docker Compose v2 plugin or compatible newer release, for MariaDB 11.4.10 and the local emulator. Start Docker Desktop before invoking Compose. |
| Node.js | Node.js 24 and npm for the frontend and browser tests. See [testing](testing.md). |

Example mode requires Git, Python and a browser. The browser application uses
HTML, CSS and native JavaScript modules. The tests install browser tooling
separately.

```powershell
git clone https://github.com/JarnoGerrets/assessor-assignment-poc.git
Set-Location assessor-assignment-poc
git rev-parse HEAD
python --version
dotnet --version
docker compose version
docker info --format '{{.ServerVersion}}'
```

Run the tool checks for your selected mode. Record the Git revision when
reporting a result.

## Example mode

1. Run `python tools/preview_frontend.py`.
2. Visit [the example frontend](http://127.0.0.1:8765/?adapter=examples) and
   select `Demo Technology`. The indicator reads
   `Voorbeeldmodus. Wijzigingen gelden alleen in dit tabblad.`
3. Stop the Python server with <kbd>Ctrl</kbd>+<kbd>C</kbd>. If port 8765 is
   occupied, pass `--port 8766` and use the matching browser URL.

The adapter reads the [contract fixtures](examples/) and holds changes in the
tab. Open a fresh tab for a fresh scenario. Live HTTP and full integration
use a different starting dataset and persist assignment changes in MariaDB.

## Prepare local infrastructure

The development Compose project is `assessor-assignment-poc`. Its MariaDB
service initializes database `assignments` and user `assignment_app` in the
named `assignment-data` volume on first startup. The optional emulator and its
SQL Server dependency have fixed container names and use ports 5672 and 5300.
Use the [container guide](containers.md) for a second isolated stack with its
own ports, network and volumes. Use the [test broker guide](service-bus-setup.md)
for the fixed, isolated broker harness.

### Prepare Live HTTP only

In the terminal that will start the database, create a local configuration
file if one is absent. The test password entry is also needed by the supplied
database configuration loader. This step only creates the file, so an existing
development database continues to use its original credentials.

```powershell
if (-not (Test-Path infrastructure/.env)) {
    $appPassword = [guid]::NewGuid().ToString('N')
    $testPassword = [guid]::NewGuid().ToString('N')
    @(
        "ASSIGNMENT_PASSWORD=$appPassword"
        "ASSIGNMENT_TEST_PASSWORD=$testPassword"
        'ASSIGNMENT_PORT=3315'
        'ASSIGNMENT_TEST_PORT=3316'
    ) | Set-Content -Encoding Ascii infrastructure/.env
}
. ./infrastructure/database.ps1
docker compose --env-file infrastructure/.env -f infrastructure/docker-compose.yml up -d --wait mariadb
dotnet restore
dotnet build -c Release --no-restore
```

If Compose lists unset SQL Server or EULA variables while rendering the
configuration, check that only `mariadb` was selected and is healthy.
The [development template](../infrastructure/.env.example) lists the optional
broker values. Keep `infrastructure/.env` out of source control. The database
loader accepts alphanumeric passwords.

### Prepare full integration

With Docker running, run `./setup.ps1` from the repository root. On a
fresh checkout it prompts you to review and accept the emulator and SQL
Server terms, then generates and preserves local credentials in
`infrastructure/.env`. If you already created the HTTP-only file, review the
[emulator terms](https://learn.microsoft.com/en-us/azure/service-bus-messaging/test-locally-with-service-bus-emulator)
and [SQL Server terms](https://www.microsoft.com/en-us/sql-server/sql-server-downloads),
then add `ACCEPT_EULA=Y` and `MSSQL_SA_PASSWORD` with a dedicated complex
password to that file before running the script. Keep the existing MariaDB
credentials.

The script starts development MariaDB, the separate test MariaDB service, and
the Service Bus emulator backed by SQL Server. It waits for the broker health
endpoint, restores and builds the solution, and runs the .NET tests. It sets
the local broker connection in the calling terminal. It leaves the application
hosts for you to start.

To restart existing broker infrastructure on a later day, keep the same
configuration file and run:

```powershell
docker compose --env-file infrastructure/.env -f infrastructure/docker-compose.yml up -d --wait
Invoke-RestMethod http://localhost:5300/health
```

Wait for the health response to report `healthy`. The Docker container may be
running while the broker is still starting.

## Start the live application

Use fresh PowerShell terminals. Set the messaging environment in **each**
publisher and API terminal, and also in the AssessmentConsumer terminal when
using full integration. Remove inherited managed identity settings for either
local mode.

```powershell
Remove-Item Env:ServiceBus__FullyQualifiedNamespace, Env:ServiceBus__ManagedIdentityClientId -ErrorAction SilentlyContinue
```

For **Live HTTP**, clear the broker connection in all three terminals.

```powershell
Remove-Item Env:SERVICE_BUS_CONNECTION_STRING -ErrorAction SilentlyContinue
```

For **full integration**, set the local emulator connection in all four
terminals. The value below uses the emulator's placeholder credential.

```powershell
$env:SERVICE_BUS_CONNECTION_STRING = 'Endpoint=sb://localhost;SharedAccessKeyName=RootManageSharedAccessKey;SharedAccessKey=SAS_KEY_VALUE;UseDevelopmentEmulator=true;'
```

1. In terminal 1, start StudentPublisher.

   ```powershell
   dotnet run --project ./mocks/StudentPublisher -c Release --no-build --no-launch-profile -- serve --urls=http://127.0.0.1:5181
   ```

2. In terminal 2, start AssessorPublisher.

   ```powershell
   dotnet run --project ./mocks/AssessorPublisher -c Release --no-build --no-launch-profile -- serve --urls=http://127.0.0.1:5182
   ```

3. For full integration, start AssessmentConsumer in terminal 3. Its AMQP
   listener processes assignment events and sends feedback. For Live HTTP,
   skip this terminal.

   ```powershell
   dotnet run --project ./mocks/AssessmentConsumer -c Release --no-build --no-launch-profile -- --urls=http://127.0.0.1:5163
   ```

4. In the API terminal, verify both HTTP sources, load database configuration,
   then start the API. The `http` launch profile uses `Development` and applies
   migrations on startup. Retain the leading dot and space when loading
   `database.ps1`.

   ```powershell
   Invoke-RestMethod http://127.0.0.1:5181/health
   Invoke-RestMethod http://127.0.0.1:5182/health
   . ./infrastructure/database.ps1
   dotnet run --project ./src/AssessorAssignment.Api -c Release --no-build --launch-profile http
   ```

5. In another terminal, confirm dependency health and open the
   [application](http://localhost:5140/). Select `Demo Technology` and open
   `Toetsmomenten`. In full integration also verify the receiver.

   ```powershell
   Invoke-RestMethod http://localhost:5140/health/dependencies | ConvertTo-Json
   # Full integration only
   Invoke-RestMethod http://127.0.0.1:5163/api/health
   Invoke-RestMethod http://127.0.0.1:5163/api/state
   ```

The central dependency report shows the database and both HTTP sources as
`Healthy`. The broker is `Disabled` in Live HTTP and `Healthy` in full
integration. Initial fixture events are optional. Live HTTP stores assignment
transactions and leaves outgoing events pending. Starting the API with
messaging enabled lets the outbox worker publish those pending records.
Follow the [demonstration guide](demo/README.md) to exercise the behaviors of
each mode.

### Demonstration date

Before starting the live API, set `$env:Demo__ReferenceDate = '2026-12-14'` to
show the December and January fixture sessions relative to that date. The
API validates the `yyyy-MM-dd` value and uses midnight in
`Europe/Amsterdam` as the dashboard's reference for upcoming work. It keeps
actual write and feedback timestamps on the system clock. The dashboard,
assessment sessions and participant views show `Demodatum` when configured.
To restore live dates, run
`Remove-Item Env:Demo__ReferenceDate -ErrorAction SilentlyContinue` and restart
the API. Example mode uses its fixture clock.

## Addresses and stored data

| Component | Default host address or storage |
| --- | --- |
| Example preview | `http://127.0.0.1:8765` |
| Central API and frontend | `http://localhost:5140` |
| StudentPublisher and AssessorPublisher | `http://127.0.0.1:5181` and `http://127.0.0.1:5182` |
| AssessmentConsumer | `http://127.0.0.1:5163` |
| Development and test MariaDB | `127.0.0.1:3315` and `127.0.0.1:3316`. Separate named volumes and login accounts. |
| Service Bus emulator | AMQP at `localhost:5672`, health at `http://localhost:5300/health`. SQL Server shares a private Compose network with the emulator. |

### Use alternative ports and a dedicated project

1. In a separate checkout, create `infrastructure/.env` and build Release as
   in the [Live HTTP preparation](#prepare-live-http-only). Set unused
   `ASSIGNMENT_PORT` and `ASSIGNMENT_TEST_PORT` values before dot-sourcing
   the database file. Set `$project` to an unused name and keep it for
   shutdown and restart. Use the following Compose command for startup.

   ```powershell
   $project = 'assessor-isolated-dev'
   $dev = @('--env-file', 'infrastructure/.env', '-p', $project, '-f', 'infrastructure/docker-compose.yml')
   docker compose @dev up -d --wait mariadb
   ```

2. Select unused loopback ports for the .NET hosts. Set the API's
   `Sources__Student__BaseAddress` and `Sources__Assessor__BaseAddress` to
   match the publisher ports. For the API, use `--no-launch-profile`,
   set `ASPNETCORE_ENVIRONMENT=Development` and pass the selected address
   via `-- --urls=http://127.0.0.1:<port>`. Use matching URLs in the health
   checks.
3. For full integration, prepare the [isolated broker](service-bus-setup.md)
   and use its endpoint in the four application terminals. Run the same
   host startup steps. Use the [testing guide](testing.md) for a separate
   database test project.
4. Stop the hosts, then run `docker compose @dev stop` from the terminal
   with the same project arguments. If you started the isolated broker,
   follow its shutdown procedure.

## Shutdown, restart and troubleshooting

Stop each foreground host with <kbd>Ctrl</kbd>+<kbd>C</kbd>. When no other
process uses the stack, stop infrastructure with the same configuration:

```powershell
docker compose --env-file infrastructure/.env -f infrastructure/docker-compose.yml stop
. ./infrastructure/database.ps1
docker compose -f infrastructure/docker-compose.mariadb-test.yml stop
```

Named MariaDB volumes survive `stop`. Restart only the services required by
your mode. Source simulation changes and AssessmentConsumer processing state
reset on process restart. The application retains committed assignments in
MariaDB. Switch between live modes by stopping the hosts, configuring the
new terminal settings, and following the startup sequence again.

| Symptom | Check |
| --- | --- |
| Docker or Compose is unavailable | Start Docker Desktop in Linux container mode. Check the engine with `docker info`. |
| PowerShell blocks a local repository script | Check `Get-ExecutionPolicy -List`. If your organization's policy permits trusted local scripts, use `Set-ExecutionPolicy -Scope Process RemoteSigned` in the current terminal and retry. |
| Port or container name already in use | Inspect `docker ps` and existing listeners. Select different database and host ports, or use the isolated [Compose overlays](containers.md). |
| Database access is denied after configuration changes | Compare the persisted database identity with the configured one. Reuse its original credentials or coordinate a deliberate credential rotation. |
| Central API is alive but readiness is 503 | Inspect `/health/dependencies`, the affected host's terminal and Compose logs. See the [health guide](hosting.md#health-and-recovery). |
| Transfer stays pending in Live HTTP | Start the full integration chain with the same development database and verify the broker and receiver. |
| Dashboard has no upcoming sessions | Check the selected user and date. Set the demonstration date for fixed fixture sessions. |

Use `docker compose --env-file infrastructure/.env -f infrastructure/docker-compose.yml logs --tail 100 mariadb servicebus`
for local infrastructure logs. Review logs before sharing them because local
environment values and connection diagnostics can be sensitive.
