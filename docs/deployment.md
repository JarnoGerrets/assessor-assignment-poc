# Deploy and rehearse a specific release

The deployment uses four images built from the same Git commit. The release manifest records each image's build tag, manifest digest, and configuration digest. The deployment report records the requested profile, the actual image IDs on the running containers, and whether Docker exposed the manifest digest for independent verification. Some classic local image stores expose only the configuration digest. Use a digest-pinned registry reference or a store that exposes the manifest digest when both checks are required. Keep both files with the release evidence. Reuse an existing manifest to repeat a deployment or promote the same content to a second environment.

## Prepare independent local environments

Use Python 3, the repository's .NET 10 SDK, OpenSSL, Docker Buildx, and a current Docker Compose v2 with support for `!reset`. Review the [Service Bus Emulator terms](https://learn.microsoft.com/en-us/azure/service-bus-messaging/test-locally-with-service-bus-emulator) and [SQL Server terms](https://www.microsoft.com/en-us/sql-server/sql-server-downloads) before enabling the emulator. From the repository root in PowerShell:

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
$a = @('--project','assessor-p49-a','--env-file','.artifacts/rehearsal-a/rehearsal.env',
       '--overlay','infrastructure/compose.mariadb.yml','--overlay','infrastructure/compose.emulator.yml',
       '--overlay','infrastructure/compose.rehearsal.yml','--release',$release,
       '--url','https://localhost:18491','--ca-file','.artifacts/rehearsal-a/cert.pem')
python tools/deploy.py validate @a
python tools/deploy.py deploy @a --report .artifacts/rehearsal-a/deployed.json
```

For the second deployment, use project `assessor-p49-b`, its environment file and CA, and the URL `https://localhost:18492`. Keep the same release manifest. Check that the manifest digests in both reports match. Startup waits for infrastructure, runs the API image's one-shot MariaDB migrator, starts the services, then waits for readiness and runs the functional smoke check against the HTTPS entry point.

Preflight uses the repository's .NET 10 SDK and the same MariaDB, Service Bus, source and hosting validators as the applications. Restore the validator dependencies once so validation can run offline. Preflight checks configuration before starting services or running migrations. Database connectivity, TLS trust and broker authorization require the target infrastructure. Put the database connection, broker connection, assignment passwords and emulator settings in the selected environment file. The deployment command isolates those settings from PowerShell development exports and preserves other intentional shell overrides.

The smoke check uses an independent cleanup deadline after creating an assignment. It terminates through the API only when the current assignment ID and revision match its create response. When the create response is lost, inspect the participation and request ID in the diagnostic before manual recovery. If cleanup or its feedback fails, the diagnostic identifies the assignment and revision alongside the original smoke failure.

Verify backlog and persistence in either project with its certificate:

```powershell
python tools/verify_rehearsal_recovery.py --project assessor-p49-a --url https://localhost:18491 --ca .artifacts/rehearsal-a/cert.pem
```

The recovery check stops and starts only the named rehearsal broker, then verifies durable assignment, audit, outbox and feedback records across MariaDB, consumer and API restarts. Confirm results while the separate browser regression is idle. Stop the stack with the same project and overlay list. A Compose `down` without `--volumes` retains the rehearsal data for a later replay.

Run the deployed browser scenarios with the repository's pinned Playwright dependency and Chromium:

```powershell
npm ci --prefix tools --ignore-scripts --no-audit --no-fund
npm run browser:install --prefix tools
node tools/validate_deployed_browser.mjs --url https://localhost:18491 --project assessor-p49-a --ca .artifacts/rehearsal-a/cert.pem --date 2026-12-14
```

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

Run the manual **Deploy Assessor Assignment** workflow in validation mode before targeting a host. Set the GitHub environment secrets `DEPLOYMENT_ENV_FILE`, `DEPLOYMENT_RELEASE_JSON`, and `DEPLOYMENT_CA_PEM` if a private CA is used. Set `DEPLOYMENT_PROJECT`, `DEPLOYMENT_URL`, and optionally `DEPLOYMENT_OVERLAY` as environment variables. The release manifest must name the approved registry repository for each image and reference its verified digest. The project and URL must identify the approved test target.

The deploying workflow runs on a self-hosted runner labeled `assessor-deployment`. It requires a default-branch dispatch with `authorize_deployment` enabled. For federated Azure registry pulls, configure `AZURE_ACR_NAME`, `AZURE_CLIENT_ID`, `AZURE_TENANT_ID`, and `AZURE_SUBSCRIPTION_ID` and grant read access to that registry. Apply the [hosting configuration](hosting.md) before the deployment. Azure identity, registry and infrastructure connectivity require the Windesheim environment.
