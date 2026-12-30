# Deploy and rehearse a specific release

The deployment automation starts a Docker Compose project on the machine
running `tools/deploy.py`. The external workflow requires a configured Linux
deployment runner with Docker access. A platform such as Azure Container Apps
or App Service would require its own configuration for networking, identities,
the one-shot migration and lifecycle management. The recorded rehearsals run
locally with simulated systems. Registry access, Azure services and Windesheim
hosting remain environment-specific verification.

The deployment uses four images built from the same Git commit. The release manifest records each image's build tag, manifest digest, and configuration digest. The deployment report records the requested profile, the actual image IDs on the running containers, and whether Docker exposed the manifest digest for independent verification. Some classic local image stores expose only the configuration digest. Use a digest-pinned registry reference or a store that exposes the manifest digest when both checks are required. Keep both files with the release evidence. Reuse an existing manifest to repeat a deployment or promote the same content to a second environment.

## Prepare independent local environments

Use Python 3.11 or later, the repository's .NET 10 SDK, OpenSSL, Docker Buildx,
and Docker Compose with support for `!reset`. Review the [Service Bus Emulator terms](https://learn.microsoft.com/en-us/azure/service-bus-messaging/test-locally-with-service-bus-emulator)
and [SQL Server terms](https://www.microsoft.com/en-us/sql-server/sql-server-downloads)
before enabling the emulator. From the repository root in PowerShell:

```powershell
python tools/prepare_rehearsal.py --directory .artifacts/rehearsal-a --project assessor-p49-a --https-port 18491 --broker-port 15691 --broker-health-port 15391 --network 172.30.49.0/24 --accept-emulator-eula
python tools/prepare_rehearsal.py --directory .artifacts/rehearsal-b --project assessor-p49-b --https-port 18492 --broker-port 15692 --broker-health-port 15392 --network 172.30.50.0/24 --accept-emulator-eula
```

Choose different unused ports and subnets if these are in use. Each project has its own network, MariaDB and emulator SQL volumes, generated test credentials, and localhost TLS certificate. The private environment file and database initialization SQL contain secrets. Report files can be shared separately. The rehearsal MariaDB grants DDL to the migration user and DML to the API user. The rehearsal uses HTTPS at the browser ingress and a private MariaDB link with the test-only TLS policy. Use verified MariaDB TLS in external deployments.

The application, migration, MariaDB, emulator and rehearsal Compose files isolate all direct application ports. The proxy exposes HTTPS on loopback. The emulator exposes loopback AMQP and its health endpoint for verification. The local student fixture proxy normally forwards to the student publisher. Its loopback control allows browser tests to supply a 300-participant roster while using the deployed API and assessor source.

## Build, validate and deploy

```powershell
$release = '.artifacts/release.json'
dotnet restore tools/DeploymentConfiguration/DeploymentConfiguration.csproj
python tools/deploy.py build --commit HEAD --release $release
$overlays = @('--overlay','infrastructure/compose.mariadb.yml',
              '--overlay','infrastructure/compose.emulator.yml',
              '--overlay','infrastructure/compose.rehearsal.yml')
$a = @('--project','assessor-p49-a','--env-file','.artifacts/rehearsal-a/rehearsal.env',
       '--release',$release,'--url','https://localhost:18491','--ca-file','.artifacts/rehearsal-a/cert.pem') + $overlays
$b = @('--project','assessor-p49-b','--env-file','.artifacts/rehearsal-b/rehearsal.env',
       '--release',$release,'--url','https://localhost:18492','--ca-file','.artifacts/rehearsal-b/cert.pem') + $overlays
python tools/deploy.py validate @a
python tools/deploy.py deploy @a --report .artifacts/rehearsal-a/deployed.json
python tools/deploy.py validate @b
python tools/deploy.py deploy @b --report .artifacts/rehearsal-b/deployed.json
```

The build reads committed inputs from `git archive`. It defaults to
`linux/amd64` and also accepts `--platform linux/arm64` when the selected
infrastructure supports it. Keep the same manifest for both projects and
compare each component's digests in the reports. Startup waits for
infrastructure, runs the API image's one-shot MariaDB migrator, starts the
services, then waits for readiness and runs the functional smoke check against
the HTTPS entry point.

Preflight uses the repository's .NET 10 SDK and the same MariaDB, Service Bus,
source and hosting validators as the applications. Restore the validator
dependencies once so validation can run offline. Preflight checks
configuration before starting services or running migrations. For a local
rehearsal it also checks that the HTTPS URL matches the selected proxy's
loopback port. Database connectivity, TLS trust and broker authorization
require the target infrastructure. Put the database connections, broker
connection, assignment passwords and emulator settings in the selected
environment file. The deployment command clears the legacy development
exports handled by the [Compose wrapper](containers.md#live-http), including
the default database and emulator connections. Start in a fresh terminal so
other exported target settings, including the migration connection and TLS
options, cannot override the profile unexpectedly.

The smoke check uses an independent cleanup deadline after creating an assignment. It terminates through the API only when the current assignment ID and revision match its create response. When the create response is lost, inspect the participation and request ID in the diagnostic before manual recovery. If cleanup or its feedback fails, the diagnostic identifies the assignment and revision alongside the original smoke failure.

Verify backlog and persistence in either project with its certificate:

```powershell
python tools/verify_rehearsal_recovery.py --project assessor-p49-a --url https://localhost:18491 --ca .artifacts/rehearsal-a/cert.pem
```

The recovery check stops and starts only the named rehearsal broker, confirms
the same event receives feedback while the API stays up, then compares counts
for the selected participation's assignment, audit, outbox and feedback records
across MariaDB, consumer and API restarts. It also checks the selected
transfer's event ID and confirmed status. Run with the separate browser
regression idle.

Run the deployed browser scenarios with the repository's pinned Playwright dependency and Chromium:

```powershell
npm ci --prefix tools --ignore-scripts --no-audit --no-fund
npm run browser:install --prefix tools
node tools/validate_deployed_browser.mjs --url https://localhost:18491 --project assessor-p49-a --ca .artifacts/rehearsal-a/cert.pem --date 2026-12-14
```

The deployed browser suite checks the expected processing and history views.
Its S05 and S07 scenarios send their processing commands through the API.
See the [technical evidence](evidence/README.md) for the recorded test scope
and known outstanding checks.

Stop an isolated rehearsal with the same project, environment file and overlays
used to start it.

```powershell
& ./infrastructure/Invoke-ContainerCompose.ps1 -p assessor-p49-a --env-file .artifacts/rehearsal-a/rehearsal.env -f infrastructure/compose.app.yml -f infrastructure/compose.migration.yml -f infrastructure/compose.mariadb.yml -f infrastructure/compose.emulator.yml -f infrastructure/compose.rehearsal.yml --profile integration --profile migration stop
```

Use the same arguments with `logs --tail 100 api proxy` for diagnostics or
`down` to remove containers and networks while preserving named volumes.

## Repeat, upgrade and recover

Prepare a tested manifest for a successor commit with the same build command. Reapply the original manifest to check an idempotent redeployment. Select the successor manifest and deploy again to the existing project. Keep the prior manifest and the deployment report so an operator can identify exactly which images were in use.

When migration fails, inspect the migration command outcome and preserve the prior release. Use the [MariaDB runbook](mariadb-deployment.md) to check the schema and migration history. A rejected preflight or migration prevents that run from reaching smoke verification. Resolve the cause and redeploy. After an application startup or smoke failure, inspect the named component and choose the previous validated manifest if the database schema is compatible.

Returning to a previous release uses its four original digests. The migrator and readiness require a complete migration history known to that release. A previous release with the same migration set can resume against the existing volume. If a changed schema cannot satisfy that release, the database owner and application owner decide whether to restore the tested backup or deploy a forward correction. Use the backup and recovery policy agreed for that environment. Deployment uses forward migrations and leaves schema downgrade decisions to those owners.

## Windesheim handoff

| Windesheim supplies | Verify before switching to external infrastructure |
| --- | --- |
| Hosting model, tenant, subscription, resource group, and an isolated runner or authorized Docker context | One continuously running central API, explicit deployment environment and target ownership. |
| Approved registry and an authorized release mechanism | Immutable image references, the ability to pull all four digests and evidence linking them to the selected Git commit. |
| MariaDB 11.4 DNS name, port, database name, TLS chain and backup policy | Verified hostname and CA, separately scoped migration and runtime accounts, migration repeat, persistence and recovery. |
| Service Bus namespace with topics, Managed Identity assignments and any required private routing | Validate the [four-topic topology](service-bus-hosting.md), token exchange, the scoped send/receive roles and recoverability. |
| Private network topology, proxy peer IPs, DNS record, HTTPS certificate and application access policy | Private component routes, HTTPS, trusted forwarding, WebSocket upgrade/reconnect, and availability with no browsing sessions. |
| GitHub deployment environment permissions and federated workload identity, where supported | Branch and approval controls, short-lived registry login, least-privilege scope, and safe secret injection. |
| Available Windesheim test-source endpoints and permission to use fictitious data | Contract test results for HTTP facts, events and health, including any explicit differences from the simulators. |

1. Prepare the approved release's four images using your registry publishing
   process. Supply a format 1 manifest with platform, full Git commit, image tags
   in the approved registry, configuration and manifest digests, and an
   exact `repository@sha256:…` reference for each image. The registry pull
   verifies the manifest and configuration digests and revision label.
2. Provide separately provisioned MariaDB and Service Bus. The registry
   deployment path checks that no local MariaDB or emulator services are in
   the Compose target. Use [hosting](hosting.md) for network, identity and
   runtime settings.
3. Configure the GitHub environment secrets `DEPLOYMENT_ENV_FILE` and
   `DEPLOYMENT_RELEASE_JSON`. Add `DEPLOYMENT_CA_PEM` if the HTTPS entry
   point uses a private CA. Set environment variables `DEPLOYMENT_PROJECT`,
   `DEPLOYMENT_URL` and, if needed, `DEPLOYMENT_OVERLAY`. Use the specific
   HTTPS origin and Compose project for the approved test target.
4. Dispatch [Deploy Assessor Assignment](../.github/workflows/deployment.yml)
   from the default branch in validation mode. An Ubuntu job verifies branch
   and deploy authorization before either mode reads the target settings.
   Validation mode runs target preflight on GitHub-hosted Ubuntu.
5. To deploy to a prepared target, select deploy mode and enable
   `authorize_deployment`. The job runs on a self-hosted Linux runner labeled
   `assessor-deployment`. It reruns preflight before registry login and
   deployment. Provide Docker, Compose and Python on the runner.
   For federated Azure registry pulls, configure `AZURE_ACR_NAME`,
   `AZURE_CLIENT_ID`, `AZURE_TENANT_ID` and `AZURE_SUBSCRIPTION_ID` as
   GitHub environment variables and grant the federated identity read access
   to the registry. This registry identity is separate from application
   identities used to access Service Bus.

The workflow uploads the deployment report and removes its temporary target
configuration. Review the report at the selected revision and verify service
readiness, application access, broker permissions, and persistence on the
approved infrastructure.
