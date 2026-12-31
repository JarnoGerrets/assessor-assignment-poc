# Testing

Run commands from the repository root. Start with the check that matches the
behavior under review. The [evidence index](evidence/README.md) records
historical results and the [POC-45 validation](evidence/poc-45-validation.md)
records the checks performed against the integrated application baseline.

## What each suite verifies

| Suite | Coverage and dependencies |
| --- | --- |
| .NET domain and contract tests | Assignment and eligibility rules, typed HTTP fixtures, event serialization and simulation data. |
| .NET API, persistence and integration tests | Domain scope, source clients, assessment and assessor views, write conflicts, assignment history, audit, revision, outbox, feedback, hosting and presence. Database tests use real MariaDB, with controlled source or broker actions where called for. |
| Live HTTP lifecycle | Starts the real central API and both HTTP source hosts. Verifies assignment commands, bulk decisions, domain scope, persisted records and absence of local source tables. Supports a dedicated database restart. |
| Fixture validator and Node tests | Validates the executable HTTP catalogue and tests the browser modules without starting the application or a browser. |
| Chromium preview | Frontend, assignment, results, transfer, refresh, details and navigation suites, negative controls and a separate memory probe. Exercises the example adapter and controlled HTTP responses, layout and interaction. |
| Isolated live broker and browser | Runs source mutation, message publication, real consumer feedback, recovery, SignalR and selected UI scenarios against the Service Bus Emulator. |
| Deployment regressions and rehearsal | Local preflight and cleanup regressions check the tooling. A separate Compose rehearsal exercises real containers, migration, TLS proxying, broker, persistence and smoke. |

### Build, .NET tests and live HTTP

Use the [.NET prerequisite](setup.md#prerequisites-and-checkout) and Docker
Desktop or an equivalent Linux container engine. Run the following in a fresh
PowerShell session and keep that session for database-backed commands. Pick an
unused Compose project name and free port for each independent run. The
explicit `COMPOSE_PROJECT_NAME` keeps the Python helpers and Compose on the same
project. The test scripts create and drop their own temporary schemas.

```powershell
$env:COMPOSE_PROJECT_NAME = 'assessor-doc-tests'
$env:ASSIGNMENT_TEST_PORT = '3317'
$env:ASSIGNMENT_TEST_PASSWORD = [guid]::NewGuid().ToString('N')
docker compose -f infrastructure/docker-compose.mariadb-test.yml up -d --wait
dotnet restore
dotnet build -c Release --no-restore
dotnet test -c Release --no-build
python tools/validate_phase2.py --restart-test-database
```

Reserve this test project exclusively for the run before using a restart
option. The HTTP harness starts its own hosts and uses dynamic ports. Omit
`--restart-test-database` for the application-only restart variant. To repeat
against an existing test project, reuse its port and password. When finished,
stop the same project with
`docker compose -f infrastructure/docker-compose.mariadb-test.yml stop`.

Run focused cases with `dotnet test -c Release --no-build --filter 'FullyQualifiedName~AssignmentTests.Management_'`.
For persistence and race cases see the [API tests](../tests/AssessorAssignment.Tests/Api/)
and [infrastructure tests](../tests/AssessorAssignment.Tests/Infrastructure/).
For timings, use the [planning workload](evidence/archive/phase-5.md#planning-peak-on-23-december-2026)
with `dotnet test -c Release --no-build --filter 'FullyQualifiedName~PlanningPeakTests' --logger 'console;verbosity=detailed'`.
Record the revision, environment, source transport, sizes, concurrency and
multiple observations. The historical medians are local measurements.

For focused regressions, use the same test database and Release build with
`dotnet test -c Release --no-build --filter 'FullyQualifiedName~CandidateParity_|FullyQualifiedName~Replace_SameAssessor_|FullyQualifiedName~Retry_post_|FullyQualifiedName~Elapsed_window_|FullyQualifiedName~Former_assessor_|FullyQualifiedName~Unlinked_assessor_'`.
Candidate checks compare ordered individual and group responses for assign,
replace and correct. The separate same-assessor test exercises the write guard. History
checks separate revocation from a later rename and verify domain visibility.
Each retry POST case starts from fresh state at one tick before, exactly at
or one tick after the feedback deadline. Only the first must return 409.
The notifier test advances a controlled timer. Its wall-clock timeout only
guards against a stalled test.

### HTTP fixtures and frontend modules

The PowerShell validator runs both the Python fixture consistency checks and
four typed .NET HTTP example tests. Its Python command also runs separately in
CI. Use Node.js 24 for the frontend tests.

```powershell
./tools/Validate-HttpContract.ps1
node --test tests/frontend/*.test.mjs
```

The [central HTTP contract](contracts/http-api.md) and [fixture manifest](examples/scenarios.json)
describe the expected exchanges. The [preview server](../tools/preview_frontend.py)
serves the same files for the running example adapter.

### Chromium preview

Use Node.js 24, Python 3 and the lockfile's Playwright Core 1.58.2. The
installers select full Chromium 145.0.7632.6 (revision 1208).

```powershell
npm.cmd ci --prefix tools --ignore-scripts --no-audit --no-fund
npm.cmd run browser:install --prefix tools
python tools/run_browser_tests.py
```

On Ubuntu 24.04, run `npm ci --prefix tools --ignore-scripts --no-audit --no-fund`,
then `npm run browser:linux --prefix tools` to install Chromium and its OS
dependencies, followed by `python3 tools/run_browser_tests.py`. The
[pinned runner image](../.github/workflows/ci.yml) supplies the CI browser,
libraries, Node and fonts. Keep the image, Node/browser versions and lockfile
in sync when updating the runner.

The runner starts a loopback preview on an available port, verifies the index
and fixtures, runs the suites in separate processes and stops the preview.
For a manual preview, set `FRONTEND_URL` to its origin, then run an individual
[browser script](../tools/) or the full runner. For a comparison with another
browser binary, set `CHROME_PATH` to that executable. Clear both overrides for
the default run.

Inspect `.artifacts/browser/run-*/run.log`, then `preview.log` and the affected
suite's `test.log` and available screenshots. The controls deliberately run
some failing child checks. Use the runner's overall result. For CI failures,
download the browser diagnostics promptly. The workflow retains them for
seven days.

### Confirmation, recovery and live navigation

The assignment suite uses real key presses on search fields, checkboxes,
radio buttons, text areas and confirmation buttons. It counts writes and
compares the submitted IDs with the complete selection after filtering.
The transfer suite checks the first attempt and resit in both Details and
Results, including reversed responses and withheld identities.

For focused checks, start the preview and set `FRONTEND_URL` as described
below. Run `node tools/validate_details_browser.mjs` and
`node tools/validate_memory_browser.mjs --behavior`. The latter also runs
`validate_navigation_browser.mjs`. These checks use Chromium with a controlled
clock and simulated HTTP responses and SignalR messages. They hold roster
and candidate reads, combine HTTP 503 with profile and transfer changes,
and verify warnings, focus, selection and redaction during navigation.
The live broker checks below cover actual message delivery separately.

### Navigation and retained screens

The runner starts `validate_memory_browser.mjs` twice, in separate processes.
The `--behavior` run checks keyboard navigation, selection, focus and delayed
responses. The measurement run opens DEMO-BULK, first with the original 31
rows and then with 269 additional synthetic rows in that tab. It records
the list at rounds 0, 10 and 20 of Details and Back, then the dashboard.
The test holds only weak references to the replaced lists. After layout
settles it requests garbage collection twice via CDP and reads
`Memory.getDOMCounters`. Compare old lists, DOM nodes and event listeners
within each browser version. Absolute counts vary between environments.

To compare an earlier revision, serve a separate checkout with
`python tools/preview_frontend.py --port 0`. From the checkout containing
the new probe, set `FRONTEND_URL` to that preview and `PREVIEW_SHA` to its
commit. Run `node tools/validate_memory_browser.mjs --baseline` to record the
old counts. Repeat against the current preview with its own SHA and omit
`--baseline` to assert that obsolete lists are collected. Use the same
Playwright installation and browser for both comparisons. Clear both
environment variables before running the full suite.

### Live broker and browser

Use the Release build, the dedicated test MariaDB and the
[isolated broker](service-bus-setup.md). The browser harness expects a local
Chrome or Edge installation or a path in `CHROME_PATH`. With the pinned browser
installed, set it from the `tools` directory with
`$env:CHROME_PATH = node -p "require('playwright-core').chromium.executablePath()"`.
Return to the repository root before running the harness. Run scenarios
sequentially and start each with empty subscriptions.

| Check | Command |
| --- | --- |
| Broker, outbox, feedback and load | `python -u tools/validate_events.py` |
| Targeted source mutations and optional broker restart | `python -u tools/validate_mutations.py`. See [restart conditions](service-bus-setup.md#exercise-publication-feedback-and-recovery). |
| D06 twice from fresh schemas and hosts | `python -u tools/validate_exchange.py` |
| Live assignment screen and targeted reads | `node tools/validate_live_browser.mjs` |
| Repeatable 300-row group and recovery of row 150 | `node tools/validate_live_browser.mjs --bulk-only` |
| Demo identity and restoration | `node tools/validate_live_browser.mjs --identity` |
| 300-participant dashboard or standard demonstration-date check | `node tools/validate_live_browser.mjs --dashboard` or `node tools/validate_live_browser.mjs --dashboard-demo-date` |
| Current transfer issues and targeted retry | `node tools/validate_live_browser.mjs --transfer-issues` |
| Presence or assessor overview | Set `LIVE_PRESENCE=1` or `LIVE_ASSESSORS=1` in the test shell and run `node tools/validate_live_browser.mjs`. Remove the selected variable before another scenario. |

Use [the demonstration guide](demo/README.md) for interactive checks.
The [historical records](evidence/README.md) identify dataset substitutions,
controlled failures and reviewer involvement.

### Comparing assignment behavior

The [distribution reference](../tests/frontend/distribution-reference.test.mjs)
runs with the Node suite. It enumerates the options for 10,000 small groups
generated by xorshift32 with seed `0x52c0ffee`. It checks coverage first,
then the sum of squared final workloads. A separate test checks fixed totals.
The ordered proposals are compared with the fingerprint from `0c7c4a1`.

For a before-and-after browser comparison, run the same `--bulk-only` driver
from each checkout with its own Release build. To test an older revision,
copy the new driver into its `tools` directory under a separate name and
run it from that checkout's root. The current directory also selects the
frontend served by the API. The driver supplies fixed synthetic participation IDs
over HTTP, uses the real API and MariaDB, and injects a temporary lock error
for one row. Compare the ordered command items across runs. Within each run
the other 299 assignment IDs and revisions must match exactly after recovery.

### Deployment tooling

```powershell
dotnet restore tools/DeploymentConfiguration/DeploymentConfiguration.csproj
python -m unittest discover -s tools/tests
./tools/Test-ContainerEnvironment.ps1
```

The Python regressions cover configuration validation, deployment stage guards
and smoke cleanup. The PowerShell check exercises the Compose wrapper against
real configuration interpolation. The [deployment guide](deployment.md)
describes the separate, deployed-browser and restart tests.

## GitHub Actions

[Continuous Integration](../.github/workflows/ci.yml) runs on pushes to
`main`, pull requests to its listed branches and manual dispatch.

| Job | Checks |
| --- | --- |
| Build and test | Release build, isolated MariaDB, .NET, live HTTP with database restart, Python HTTP fixture validator and Node tests. |
| Validate infrastructure | Render the development Compose specification with temporary configuration values. |
| Browser regression tests | Run the example preview suites and negative controls in the pinned Ubuntu/Playwright image. Keep diagnostics on failure. |

The [release build](deployment.md#build-validate-and-deploy) uses
`tools/deploy.py build` to build four application images from one Git commit
and write a release manifest with their digests.

The manual [Deploy Assessor Assignment](../.github/workflows/deployment.yml)
workflow selects a previously validated image set from the digest-pinned
manifest supplied in `DEPLOYMENT_RELEASE_JSON`. Both modes validate the
deployment configuration. In authorized deploy mode, the workflow pulls and
verifies the selected images, applies migrations and starts the Compose
services. It checks the running images and application health and runs a
functional smoke test.
Routine CI leaves the live emulator, browser rehearsal and external
infrastructure checks to their dedicated procedures.
