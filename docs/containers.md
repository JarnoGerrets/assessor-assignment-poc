# Run the PoC in containers

Use Docker with a Linux engine and the Docker Compose v2 plugin or a compatible
newer release. Commands run from the repository root in PowerShell. The image
build supplies the .NET 10 SDK. Pick a distinct Compose project and unused
published ports for each environment. The [local setup guide](setup.md) covers
running .NET hosts directly on the workstation. The [deployment guide](deployment.md)
covers versioned releases and the managed deployment runner.

## Build or select the images

```powershell
$project = 'assessor-container-demo'
$compose = 'infrastructure/Invoke-ContainerCompose.ps1'
$app = @('-p', $project, '-f', 'infrastructure/compose.app.yml')
$revision = git rev-parse HEAD
& $compose @app -f infrastructure/compose.build.yml --profile integration build --build-arg "VCS_REF=$revision"
```

The build produces `assessor-assignment/api:local`, `assessor-assignment/student-publisher:local`, `assessor-assignment/assessor-publisher:local`, and `assessor-assignment/assessment-consumer:local`. To use prebuilt images, omit the build overlay and set `API_IMAGE`, `STUDENT_IMAGE`, `ASSESSOR_IMAGE` and `CONSUMER_IMAGE` to the four immutable image references for one release. For parallel builds, give those variables distinct local image tags to avoid replacing another project's tags. Direct builds follow `docker build -f <project-directory>/Dockerfile --build-arg VCS_REF=<commit> -t <image> .`.

Dockerfiles pin the multi-platform SDK and ASP.NET image manifests by digest. `DOTNET_SDK_IMAGE` and `DOTNET_ASPNET_IMAGE` allow deliberate updates. `global.json` constrains the SDK family and the projects declare their package versions. The root `.dockerignore` limits context to the application build inputs and example fixtures. The final images contain the framework-dependent outputs and run as the base image's app user. Compose drops additional capabilities. Use `docker image inspect --format '{{.Size}} {{.Config.User}}' <image>` to measure image bytes and confirm the configured UID. Use `docker run --rm --entrypoint sh <image> -c 'ls -a /app; dotnet --list-sdks; id'` to inspect contents.

## Example frontend

```powershell
& $compose @app up -d --wait examples
```

Open [the example frontend](http://127.0.0.1:8081/?adapter=examples). The API image serves the frontend and fictitious JSON fixtures in this mode. Confirm that `/health/dependencies` lists all dependencies as `Disabled`. Stop it with `& $compose @app stop examples`. Set `EXAMPLES_PORT` when running a second example host. The [Python preview](setup.md#example-mode) is also available.

## Live HTTP

Copy the example and fill in the database connection string and a dedicated password. Paths ending in `.env` are ignored by Git. The Compose wrapper temporarily removes the development API connection, assignment passwords and ports, the Service Bus connection, and the development emulator's SQL password and EULA setting. It restores the caller's environment even if Compose fails. Supply these values in the explicit `--env-file` for the container project. Other shell overrides, such as image tags and container port mappings, keep their normal Compose precedence.

Use a fresh PowerShell window for local examples. If the shell inherited
deployment overrides, clear them before starting Live HTTP or the emulator
so the local configuration controls environment, TLS and broker identity.

```powershell
Remove-Item Env:ASPNETCORE_ENVIRONMENT, Env:Database__RequireTls,
    Env:ServiceBus__FullyQualifiedNamespace, Env:ServiceBus__ManagedIdentityClientId,
    Env:API_SERVICEBUS_CLIENT_ID, Env:STUDENT_SERVICEBUS_CLIENT_ID,
    Env:ASSESSOR_SERVICEBUS_CLIENT_ID, Env:CONSUMER_SERVICEBUS_CLIENT_ID -ErrorAction SilentlyContinue
```

Use `ASPNETCORE_ENVIRONMENT=Development` for this isolated rehearsal so the API initializes the supplied database on startup. Give the app an existing, dedicated MariaDB 11.4 database and user that can apply its migrations.

```powershell
New-Item -ItemType Directory -Force .artifacts | Out-Null
if (-not (Test-Path .artifacts/container.env)) {
    Copy-Item infrastructure/container.env.example .artifacts/container.env
}
```

For a new project, set `ASSIGNMENT_PASSWORD` to a dedicated local secret in
`.artifacts/container.env`. For a restart, keep the same project and credentials.
Set `ConnectionStrings__DefaultConnection` to
`Server=mariadb;Port=3306;Database=assignments;User ID=assignment_app;Password=<same password>`.
Leave both broker authentication modes unset and retain
`ASPNETCORE_ENVIRONMENT=Development`. Choose unused values for all host port
mappings. Then run:

```powershell
$app = @('--env-file', '.artifacts/container.env') + $app
$local = $app + @('-f', 'infrastructure/compose.mariadb.yml')
& $compose @local config --quiet
& $compose @local up -d --wait --wait-timeout 180
```

Open [the application](http://127.0.0.1:8080/). Verify that
`/health/dependencies` shows the database and sources as `Healthy` and the
broker as `Disabled`. If the first host request fails just after container
startup, retry the health URL before opening the browser. For an independently
hosted MariaDB 11.4 server, use
`$app` in place of `$local` and set `ConnectionStrings__DefaultConnection` to
the server's container-reachable address. Follow the [MariaDB runbook](mariadb-deployment.md)
for a pre-migrated staging database, credentials and TLS.

## Full integration

Extend the local MariaDB stack above with the broker and AssessmentConsumer.
Review the [Service Bus Emulator terms](https://learn.microsoft.com/en-us/azure/service-bus-messaging/test-locally-with-service-bus-emulator) and [SQL Server terms](https://www.microsoft.com/en-us/sql-server/sql-server-downloads).
In `.artifacts/container.env`, supply `ACCEPT_EULA=Y`, a distinct
`MSSQL_SA_PASSWORD` meeting SQL Server complexity requirements, and the
emulator connection string from the environment example. Its endpoint uses
`sb://servicebus` inside the Compose network.

```powershell
$full = $local + @('-f', 'infrastructure/compose.emulator.yml', '--profile', 'integration')
& $compose @full config --quiet
& $compose @full up -d servicebus
$deadline = (Get-Date).AddMinutes(3)
do {
    $health = curl.exe -fsS --max-time 3 http://127.0.0.1:15300/health 2>$null
    if ($LASTEXITCODE -eq 0 -and ($health | ConvertFrom-Json).status -eq 'healthy') { break }
    if ((Get-Date) -ge $deadline) { throw 'Service Bus Emulator startup timed out.' }
    Start-Sleep -Seconds 2
} while ($true)
& $compose @full up -d --wait --wait-timeout 180
```

If you change `EMULATOR_HTTP_PORT`, use the new port in the health URL. Verify
all four dependencies are `Healthy` through the API. For a separately hosted
broker, omit `compose.emulator.yml`, enable `--profile integration` and set
one authentication mode from the [Service Bus hosting guide](service-bus-hosting.md).
Choose each local infrastructure overlay independently. Container-to-container
URLs use DNS service names. From a container, `localhost` refers to that container.

Compose starts both publishers with `serve`. To send all fixture messages as a one-off operation to the isolated broker use:

```powershell
& $compose @full run --rm --no-deps --entrypoint dotnet student-publisher StudentPublisher.dll
& $compose @full run --rm --no-deps --entrypoint dotnet assessor-publisher AssessorPublisher.dll
```

## Network and runtime settings

| Setting | Default or purpose |
| --- | --- |
| `API_BIND_ADDRESS`, `API_PORT`, `EXAMPLES_PORT` | Published frontend addresses. Defaults are loopback and ports `8080` and `8081`. |
| `API_LISTEN_URLS`, `STUDENT_LISTEN_URLS`, `ASSESSOR_LISTEN_URLS`, `CONSUMER_LISTEN_URLS` | Per-component listener configuration. Defaults use container port `8080`. Adjust matching port mappings and source URLs if the internal ports change. |
| `Sources__Student__BaseAddress`, `Sources__Assessor__BaseAddress` | Source URLs for the API. Defaults use `student-publisher` and `assessor-publisher` on port `8080`. |
| `Sources__Student__TimeoutSeconds`, `Sources__Assessor__TimeoutSeconds` | Source HTTP timeouts, default `10` seconds. |
| `ConnectionStrings__DefaultConnection` | API connection string. The local overlay initializes `assignments` for `assignment_app` using `ASSIGNMENT_PASSWORD`. |
| `SERVICE_BUS_CONNECTION_STRING`, `AssignmentFeedback__TimeoutSeconds` | Broker connection and feedback observation window. Empty broker selects HTTP-only. Feedback defaults to `60` seconds. |
| `Demo__TechnologyColleagues`, `Demo__ReferenceDate` | Enable additional demo identities and optionally set the [fixed demo date](setup.md#demonstration-date). |
| `CONTAINER_DB_PORT`, `EMULATOR_AMQP_PORT`, `EMULATOR_HTTP_PORT` | Local infrastructure ports `13306`, `15672`, `15300`. Pick unused ports when running multiple projects. |

Only the API and optional example preview publish application ports. The
MariaDB overlay adds an `assignment-data` volume. The emulator overlay adds
an `emulator-data` volume for SQL Server and loopback AMQP and health
mappings. Each named project gets its own default Docker network and named
volumes. Keep connection strings, test passwords and configuration files outside
source control. Use `config --quiet` to validate interpolation while keeping
resolved credentials out of terminal output. These local rehearsals use
loopback application ingress.

## Controlled simulation and restart

An operator with Docker access can run an ephemeral HTTP client in an isolated component's network namespace. The source change is sent from loopback and exercises the normal source publish workflow. The consumer mode route is reachable through its own namespace. Use this only against an isolated test project with fictitious data.

```powershell
$curl = 'curlimages/curl:8.20.0@sha256:b3f1fb2a51d923260350d21b8654bbc607164a987e2f7c84a0ac199a67df812a'
$student = & $compose @full ps -q student-publisher
$consumer = & $compose @full ps -q assessment-consumer
'{"enabled":false}' | docker run --rm -i --network "container:$student" $curl --max-time 15 -fsS --json '@-' http://127.0.0.1:8080/simulation/participations/3aab019d-61a0-d17b-28e3-996e779fb2da/enrollment
docker run --rm --network "container:$consumer" $curl --max-time 15 -fsS -X POST http://127.0.0.1:8080/api/mode/Failure
```

Use `Normal`, `Failure`, or `Silent` for the consumer mode and inspect `/api/state` through the same namespace. Source mutation requests from another container's own namespace return HTTP 403. The central API has neither control route. Publisher restarts reset changed source rows to fixture values. Consumer restarts reset mode to `Normal` and clear its in-memory activity. API restarts disconnect SignalR clients and reset server-side presence. Clients reconnect and rejoin. MariaDB retains assignment, audit, revision, outbox, and feedback records in the project volume.

Use `& $compose @full restart api` for a controlled API restart,
`& $compose @full stop` to stop while keeping containers, and
`& $compose @full down` to remove containers and networks while preserving
named volumes. Use the same project and overlay list for subsequent starts.
Use `& $compose @full logs --tail 100 api student-publisher assessor-publisher assessment-consumer servicebus`
to diagnose the running chain. Select only services present in your mode.
Run `& ./tools/Test-ContainerEnvironment.ps1` to check environment isolation
using Compose configuration rendering. See [testing](testing.md) and the
[demonstration guide](demo/README.md) for functional verification.
