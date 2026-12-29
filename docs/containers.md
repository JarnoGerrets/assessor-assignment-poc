# Run the PoC in containers

Use Docker with a Linux engine and Docker Compose v2. Commands run from the repository root in PowerShell. The image build supplies .NET 10. Run commands against a distinct Compose project while developing or testing.

## Build or select the images

```powershell
$project = 'assessor-container-demo'
$compose = 'infrastructure/Invoke-ContainerCompose.ps1'
$app = @('-p', $project, '-f', 'infrastructure/compose.app.yml')
$revision = git rev-parse HEAD
& $compose @app -f infrastructure/compose.build.yml --profile integration build --no-cache --build-arg "VCS_REF=$revision"
```

The build produces `assessor-assignment/api:local`, `assessor-assignment/student-publisher:local`, `assessor-assignment/assessor-publisher:local`, and `assessor-assignment/assessment-consumer:local`. To use prebuilt images, omit the build overlay and set `API_IMAGE`, `STUDENT_IMAGE`, `ASSESSOR_IMAGE` and `CONSUMER_IMAGE` to the four immutable image references for one release. Direct builds follow `docker build -f <project-directory>/Dockerfile --build-arg VCS_REF=<commit> -t <image> .`.

Dockerfiles pin the multi-platform SDK and ASP.NET image manifests by digest. `DOTNET_SDK_IMAGE` and `DOTNET_ASPNET_IMAGE` allow deliberate updates. `global.json` constrains the SDK family and the projects declare their package versions. The root `.dockerignore` limits context to the application build inputs and example fixtures. The final images contain the framework-dependent outputs and run as the base image's app user. Compose drops additional capabilities. Use `docker image inspect --format '{{.Size}} {{.Config.User}}' <image>` to measure image bytes and confirm the configured UID. Use `docker run --rm --entrypoint sh <image> -c 'ls -a /app; dotnet --list-sdks; id'` to inspect contents.

## Example frontend

```powershell
& $compose @app up -d --wait examples
```

Open `http://127.0.0.1:8081/?adapter=examples`. The API image serves the frontend and fictitious JSON fixtures in this mode. Stop it with `& $compose @app stop examples`. The Python preview remains available through the development instructions.

## Live HTTP

Copy the example and fill in the database connection string and a dedicated password. Paths ending in `.env` are ignored by Git. The Compose wrapper works from the same terminal as `setup.ps1`. For each call it temporarily removes the host connection strings, assignment passwords and ports, and the development emulator's SQL password and EULA setting. It restores the caller's environment even if Compose fails. Set these values in the explicit `--env-file` for the container project. Other shell overrides, such as image tags and container port mappings, keep their normal Compose precedence.

Use `ASPNETCORE_ENVIRONMENT=Development` for this isolated rehearsal so the API initializes the supplied database on startup. Give the app an existing, dedicated MariaDB 11.4 database and user that can apply its migrations.

```powershell
New-Item -ItemType Directory -Force .artifacts | Out-Null
Copy-Item infrastructure/container.env.example .artifacts/container.env
```

After editing `.artifacts/container.env`:

```powershell
$app = @('--env-file', '.artifacts/container.env') + $app
$local = $app + @('-f', 'infrastructure/compose.mariadb.yml')
& $compose @local config --quiet
& $compose @local up -d --wait --wait-timeout 180
```

Open `http://127.0.0.1:8080/` and `http://127.0.0.1:8080/health`. For an independently hosted MariaDB 11.4 server use `$app` in place of `$local` and set `ConnectionStrings__DefaultConnection` to the server's container-reachable address. Configure credentials and TLS for that server. Use the same image set in both cases.

## Full integration

For the local emulator, review the [Service Bus Emulator terms](https://learn.microsoft.com/en-us/azure/service-bus-messaging/test-locally-with-service-bus-emulator) and [SQL Server terms](https://www.microsoft.com/en-us/sql-server/sql-server-downloads). Supply `ACCEPT_EULA=Y`, a distinct `MSSQL_SA_PASSWORD` meeting SQL Server complexity requirements, and the emulator connection string from the environment example.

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

For a separately hosted broker, omit `compose.emulator.yml`, enable `--profile integration` and supply `SERVICE_BUS_CONNECTION_STRING` for an already provisioned Service Bus namespace or a reachable emulator with the same topology. Choose each local infrastructure overlay independently. Container-to-container URLs use DNS service names. From a container, `localhost` refers to that container.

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
| `Demo__TechnologyColleagues`, `Demo__ReferenceDate` | Enable additional demo identities and optionally set the fixed demo date (`yyyy-MM-dd`). |
| `CONTAINER_DB_PORT`, `EMULATOR_AMQP_PORT`, `EMULATOR_HTTP_PORT` | Local infrastructure ports `13306`, `15672`, `15300`. Pick unused ports when running multiple projects. |

Only the API and optional example preview publish application ports. Keep connection strings, test passwords and configuration files outside source control. Use `config --quiet` to validate interpolation without printing credentials. The normal application ingress should remain loopback in this rehearsal.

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

Use `& $compose @full restart api` for a controlled API restart, `& $compose @full stop` to stop without removing containers, and `& $compose @full down` to remove containers and networks while preserving named volumes. Use the same project and overlay list for subsequent starts. Run `& tools/Test-ContainerEnvironment.ps1` to check environment isolation using Compose configuration rendering. Use the [test commands in the development guide](../README.md#development-setup) and [demo verification procedures](demo/verification.md) to supplement validation of the running stack.
