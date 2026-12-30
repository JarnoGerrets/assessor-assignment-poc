# Clean-checkout installation and startup

| Field | Observation |
| --- | --- |
| Application | `231f335532f1f545491a184148c7510ec023275d` |
| Started | 30 December 2026, 02:21:33 CET |
| Cleanup verified | 30 December 2026, 02:31:57 CET, approximately 10 min 25 s elapsed |
| Checkout | New detached worktree. `git rev-parse HEAD` matched the application SHA and `git status --porcelain --ignored` had empty output at the start. |
| Environment | Existing Windows 11 development workstation. Git 2.54.0.windows.1, Windows PowerShell 5.1.26100.10248, .NET SDK 10.0.405, Python 3.13.9, Node 24.14.1, npm 11.11.0, Docker Engine 29.10.1 and Compose v5.8.1. |
| Runtime dependencies | MariaDB image `mariadb:11.4.10`, Playwright Core 1.58.2 and full Chromium 145.0.7632.6. Local emulator and SQL Server images matched the image IDs of the pre-existing local broker. |
| Isolation | Fresh MariaDB volumes and test-only credentials in `assessor-p46-install-host` and `assessor-p46-install-containers`. The latter also had a fresh emulator SQL volume. The host full integration and container full integration runs used the isolated emulator sequentially. |

The host already had the required developer tools, a browser cache and installed Docker images. The checkout contained no project configuration, generated files or application build outputs. The run did not measure cold acquisition of all of the machine prerequisites.

## Prerequisites and setup script

The commands were taken from [local setup](../../setup.md), [containers](../../containers.md), [isolated Service Bus](../../service-bus-setup.md), [deployment](../../deployment.md) and [browser testing](../../testing.md#chromium-preview). Timings are wall clock in this development environment. The build and restore timings represent one run.

| Command | Exit | Duration | Observed result |
| --- | ---: | ---: | --- |
| `dotnet restore` | 0 | 5.93 s | Restored solution project assets in the new worktree. |
| `dotnet build -c Release --no-restore` | 0 | 29.06 s | Release outputs generated, zero warnings and zero errors. |
| `npm.cmd ci --prefix tools --ignore-scripts --no-audit --no-fund` | 0 | 28.66 s | Installed the locked Playwright dependency. |
| `npm.cmd run browser:install --prefix tools` | 0 | about 3 s | Selected the available full Chromium build. Browser execution reported 145.0.7632.6. |
| `'QA-CANCEL' \| powershell.exe -NoProfile -File ./setup.ps1` | 0 | 17.63 s | Validated SDK and Docker, displayed license links and prompted for acceptance. The supplied response selected cancellation. `infrastructure/.env` remained absent. |
| PowerShell `.env` generation and `. ./infrastructure/database.ps1` | 0 (driver continued) | — | Generated dedicated alphanumeric passwords and selected database ports 3340 and 3341. The loader provided the connection to the isolated host database. |
| `docker compose --env-file infrastructure/.env -p assessor-p46-install-host -f infrastructure/docker-compose.yml up -d --wait mariadb` | 0 | 18.83 s | Initialized a new MariaDB volume and reached healthy. Compose warned about unset SQL Server password and EULA for unused services, as described in the guide. |

Preflight identified the normal application, database and broker ports and the two fixed broker container names in use. The original `setup.ps1` path was stopped at its license prompt. Continuing the script would target the default broker addresses and fixed container names. Successful execution of the whole script remains an open check on a clean Windows host with the required ports free. The documented alternate-port procedure was used for the workload checks. The container emulator used the established local acceptance recorded by the existing local emulator and SQL Server containers. No new agreement was accepted.

The restricted command sandbox could read Compose's version but could not read the user's Docker CLI configuration. Docker engine work and loopback browser/process checks ran with host execution access. Two preliminary failures belonged to the supplemental browser check. Playwright's default launch searched for the optional headless shell, whereas the documented installer fetches full Chromium. Launching the installed full executable fixed it. The next comparison matched `Demo Technology` against the entire option label. Selecting the rendered `Demo Technology · Technology` fixed that timeout. The application code and fixtures were unchanged throughout.

## Host modes

| Mode and action | Startup timing, first / second | Functional result | Shutdown and restart |
| --- | --- | --- | --- |
| Example, `python tools/preview_frontend.py --port 8865` | 0.60 / 1.37 s to HTTP 200 | Both browser runs returned exit 0. `Demo Technology` showed `Voorbeeldmodus. Wijzigingen gelden alleen in dit tabblad.` and four `Toetsmomenten` rows. No page exceptions. | Delivered Ctrl+Break to each dedicated preview process group. Both listeners closed. Python returned Windows control-event code `3221225786`. A fresh browser context loaded the restarted preview. |
| Live HTTP, documented Release `dotnet run` commands with alternate addresses | StudentPublisher 3.12 / 2.94 s, AssessorPublisher 3.25 / 4.60 s, API 11.44 / 4.45 s | Both source endpoints returned 200. API liveness and readiness returned 200. Database and both sources `Healthy`, broker `Disabled`. `migration-status` returned exit 0 with three applied and zero pending both times. Both Chromium runs returned exit 0, showed six `Toetsmomenten` rows and opened `/live/assignments` as a WebSocket. No page exceptions. | Both publisher processes and the API returned exit 0 after receiving Ctrl+Break. All three endpoints closed. Restart used the same dedicated MariaDB volume. |
| Full integration, Live HTTP hosts plus AssessmentConsumer and isolated broker | StudentPublisher 2.32 / 1.72 s, AssessorPublisher 1.68 / 2.24 s, AssessmentConsumer 2.17 / 1.63 s, API 3.41 / 2.89 s | Both source endpoints and consumer `/api/health` and `/api/state` returned 200. API liveness and readiness returned 200 with all four dependencies `Healthy`. `migration-status` exited 0 with three applied and zero pending. Both Chromium runs exited 0 and showed six rows, a real WebSocket and no page exceptions. | All four .NET hosts returned exit 0 after receiving Ctrl+Break and each listener closed. The restarted hosts recovered the same assignment ID, EventId and confirmed revision from MariaDB. |

The StudentPublisher listened on 5481, AssessorPublisher on 5482, and the API on 5440. The full integration consumer listened on 5463. The API ran with `ASPNETCORE_ENVIRONMENT=Development`, the matching `Sources__Student__BaseAddress` and `Sources__Assessor__BaseAddress`, and `Demo__ReferenceDate=2026-12-14`. Live HTTP omitted the broker connection in every host. Full integration used the emulator from the dedicated Compose overlay, with AMQP on 5684. It took 43.09 s to observe `healthy` after Compose returned from a 2.86 s cold `up -d servicebus` on the new emulator volume.

In full integration the Chromium run followed the [opening D01 assignment](../../demo/README.md#d01-first-assignment). It selected `STU-0002`, opened `Toewijzen`, chose `Assessor 001`, submitted the dialog and reached processing results. The actual consumer feedback was observed as `confirmed` on the matching event and revision 1. The elapsed time from dialog submission to the confirmation poll was 1.51 s for this single observation. After the four workstation hosts restarted, the API returned assignment `a316d1ff-8486-48fa-ba29-27774cad6121`, EventId `a3ccbfb2-2f2b-4773-8415-8672b6d0509c` and revision 1 with status `confirmed`, matching the pre-restart response.

## Container modes

The wrapper `infrastructure/Invoke-ContainerCompose.ps1` received an explicit environment file, project name and overlays. The application images used the four local tags built from the full baseline SHA by the delivery rehearsal. The example API listened on 8866, the live API on 5441, dedicated MariaDB on 3342, and the emulator on 5684 (AMQP) / 5314 (HTTP). The committed Compose overlay files were used directly. `config --quiet` exited 0 for each overlay selection.

| Mode and action | `compose up` wall clock, first / second | Functional result | Shutdown and restart |
| --- | --- | --- | --- |
| Example, `compose.app.yml`, `up -d --wait examples` | 3.02 / 2.13 s | API liveness, readiness and dependencies returned 200, with all dependencies `Disabled`. Both browser runs returned exit 0 and showed the example banner and four rows. | `stop examples` exited 0 in both cycles. The listener closed each time. |
| Live HTTP, app and MariaDB overlays, `up -d --wait --wait-timeout 180` | 16.67 / 6.69 s | Liveness and readiness returned 200, with database and both sources `Healthy`, broker `Disabled`. Both browser runs returned exit 0, showed six rows and opened the real API's SignalR WebSocket. | Both `stop` operations exited 0, closing the API listener. The second startup used the same dedicated database volume. |
| Full integration, app, MariaDB and emulator overlays with `--profile integration` | 7.30 / 6.50 s for `up -d --wait --wait-timeout 180` after the broker became healthy. Broker readiness after initial `up -d servicebus` 43.09 s, after broker restart 42.51 s. | All seven services ran, with API liveness and readiness returning 200 and all four dependencies `Healthy`. Both browser runs returned exit 0, showed six rows and opened the SignalR WebSocket without page exceptions. Chromium created the D01 assignment and observed confirmation 0.82 s after dialog submission. | Stopping the full stack closed the API and broker listeners. Restarting all services preserved assignment `b6185c29-c56d-4be0-aea9-dc6f65863de9`, EventId `c00ff16e-ed70-4cd9-b5be-947377135518`, revision 1 and status `confirmed`. |

## Reproduce the checks

1. Check out the recorded SHA in a clean worktree. Follow the [alternate-port instructions](../../setup.md#use-alternative-ports-and-a-dedicated-project) with unique names and unused loopback ports. Generate the dedicated host configuration as described in the [Live HTTP preparation](../../setup.md#prepare-live-http-only), setting `ASSIGNMENT_PORT=3340` and `ASSIGNMENT_TEST_PORT=3341` for this layout. Initialize MariaDB with empty storage.
2. Open `/?adapter=examples` for the preview and `/` for the live modes. In each, select `Demo Technology · Technology`, open `Toetsmomenten` and compare the banner and row counts above. For the live modes inspect the WebSocket in browser developer tools and compare `/health/live`, `/health/ready` and `/health/dependencies` with the table. Stop and start each environment and repeat with a fresh browser context.
3. Use the [container instructions](../../containers.md) and rebuild the four local tags from the baseline as shown in the [rehearsal instructions](deployment.md#reproduction-and-recorded-outcomes). The original tag references are in the [deployment result](deployment-result.json). Prepare an ignored environment file from [the container template](../../../infrastructure/container.env.example), with `API_PORT=5441`, `EXAMPLES_PORT=8866`, `CONTAINER_DB_PORT=3342`, `EMULATOR_AMQP_PORT=5684`, `EMULATOR_HTTP_PORT=5314`, `Demo__ReferenceDate=2026-12-14` and temporary credentials. Apply the relevant overlays. Use `Endpoint=sb://localhost:<AMQP port>` for workstation hosts and `Endpoint=sb://servicebus` for containers. Use the same Compose project and environment file for each corresponding shutdown and restart.
4. For full integration, follow the D01 browser instructions with a fresh schema. Read `GET /api/participations/{participationId}/transfer` using the active demo user header. Compare the assignment ID, EventId and revision from the creation and confirmed transfer before and after the restart. The two environments here each used their own MariaDB and one independent assignment.

## Cleanup

Both named installation projects were brought down with their own volumes. Each removal exited 0. No containers, volumes, networks or listeners allocated to this installation remained. The two credential files were deleted. The four active pre-existing development containers retained the same IDs and uptimes observed at the initial inventory. The four baseline application image tags were left for the other verification runs.

The local supplemental harness captured screenshots and process diagnostics under the installation worktree's ignored `.artifacts/install-raw` directory. The tables record the machine-observed results. The browser contexts used synthetic fixture identities and data.
