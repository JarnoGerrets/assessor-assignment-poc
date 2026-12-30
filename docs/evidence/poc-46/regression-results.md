# Automated regression and HTTP lifecycle

Application baseline `231f335532f1f545491a184148c7510ec023275d`. The initial detached `poc46-regression` worktree contained only checked-out files. The Windows 11 host (build 26300) already had PowerShell 5.1.26100.10248, .NET SDK 10.0.405, Python 3.13.9, Node.js 24.14.1, npm 11.11.0, Docker Engine 29.10.1 and Compose 5.8.1. Playwright Core 1.58.2 selected the cached full Chromium 145.0.7632.6, revision 1208. Dependencies and images could be cached on this host.

The local run used the synthetic datasets from the baseline. A fresh `assessor-p46-regression` Compose project provided MariaDB 11.4.10 on loopback port 3317 with a dedicated named volume and a temporary password. Database-backed test cases used dedicated schemas. The live HTTP harness started both simulated-source publishers and the central API on operating-system-assigned loopback ports. Its Service Bus connection was disabled. The Chromium runner used a separate dynamic loopback preview, the example adapter and intercepted fixture responses.

## Local command evidence

Each duration is wall time around the command, including setup internal to that command. Running the browser and build/test lanes in parallel shortened elapsed verification time. Their durations are descriptive and unsuitable for comparing application performance.

| Command | Started UTC on 2026-12-30 | Seconds | Exit | Result | Log key |
| --- | --- | ---: | ---: | --- | --- |
| `node --test tests/frontend/*.test.mjs` | 01:21:45.779Z | 2.322 | 0 | 84 executed, 84 passed, 0 failed, 0 skipped. | `node-tests` |
| `docker compose -f infrastructure/docker-compose.mariadb-test.yml up -d --wait` | 01:21:45.952Z | 18.674 | 0 | Fresh database healthy. | `db-up` |
| `python tools/check_http_examples.py` | 01:21:48.389Z | 0.310 | 0 | 64 JSON fixtures and 57 catalogued exchanges passed, including unique keys, consistency and links. | `json-http` |
| `npm.cmd ci --prefix tools --ignore-scripts --no-audit --no-fund` | 01:21:48.709Z | 6.426 | 0 | Locked Playwright Core dependency restored. | `npm-ci` |
| `npm.cmd run browser:install --prefix tools` | 01:21:55.144Z | 1.051 | 0 | Pinned Chromium installer completed using the existing browser cache. | `browser-install` |
| `python tools/run_browser_tests.py` | 01:21:56.200Z | 107.046 | 0 | 4 preview suites and 1 controls suite executed, all passed, 0 skipped. | `browser` |
| `dotnet restore` | 01:22:04.685Z | 7.094 | 0 | Solution dependencies restored. | `restore` |
| `dotnet build -c Release --no-restore` | 01:22:11.789Z | 35.033 | 0 | Release build succeeded with 0 warnings and 0 errors. | `build` |
| `dotnet test -c Release --no-build --logger 'trx;LogFileName=full.trx' --results-directory .artifacts/p46` | 01:22:46.904Z | 190.241 | 0 | 377 executed, 377 passed, 0 failed, 0 skipped. | `dotnet-tests` |
| `python tools/validate_phase2.py --restart-test-database` | 01:25:57.168Z | 22.009 | 0 | One lifecycle scenario passed, 29/29 enrolled participants valid. | `phase2` |
| `./tools/Validate-HttpContract.ps1` | 01:26:19.185Z | 18.984 | 0 | Fixture validator repeated, then 4 typed tests executed and passed, 0 failed, 0 skipped. | `typed-http` |
| `dotnet restore tools/DeploymentConfiguration/DeploymentConfiguration.csproj` | 01:26:38.177Z | 2.552 | 0 | Standalone tooling dependencies restored. | `deployment-restore` |
| `python -m unittest discover -v -s tools/tests` | 01:26:40.740Z | 51.746 | 0 | 27 executed, 27 passed, 0 failed, 0 skipped. | `deployment-tests` |
| `docker compose -f infrastructure/docker-compose.mariadb-test.yml down --volumes` | 01:27:11.383Z | 2.727 | 0 | Project inventory checked first, then dedicated container, network and volume removed. | `db-down` |
| `docker compose -p assessor-p46-regression-broker-config -f infrastructure/docker-compose.student-test.yml config --quiet` | 01:27:31.693Z | 2.230 | 0 | Isolated broker specification rendered without starting services. | `broker-compose-config` |
| `./tools/Test-ContainerEnvironment.ps1` | 01:27:32.496Z | 5.205 | 1 | All assertions passed. The direct PowerShell caller retained native exit 1 from the expected invalid Compose option. | `compose-isolation` |
| `docker compose -f infrastructure/docker-compose.yml config --quiet` | 01:27:37.708Z | 1.216 | 0 | Development configuration rendered. | `compose-config` |
| `powershell.exe -NoProfile -File ./tools/Test-ContainerEnvironment.ps1` | 01:27:52.695Z | 6.336 | 0 | Repeated assertions passed and standalone process exited 0. | `compose-isolation-process` |

The four typed tests are included in the 377 .NET cases. The Python fixture run inside the typed wrapper repeats the standalone 64-file and 57-exchange check. The TRX categorizes the 377 cases by namespace as API 238, Consumer 6, Contracts 13, Domain 25, Infrastructure 25, Messaging 21, Simulation 15 and Sources 34. This is one test assembly. Database-backed integration, event, contract and concurrency cases are included within those groups. All comparable local counts match the supplied reference figures.

### Chromium assertions and negative controls

The preview loader verified the served index and two fixture files before any browser suite started. Each suite declares success at process level. The individual assertion count varies by suite, so the aggregate reports suites.

| Suite | Exit | Seconds | Observed coverage |
| --- | ---: | ---: | --- |
| Frontend | 0 | 44.78 | Navigation, example screen, roster and detail/error behavior, selection cleanup, HTTP header routing, keyboard/focus and negative layout controls. |
| Assignment | 0 | 23.00 | Individual and group workflows, example lifecycle, S05 and S07 dialogs, history, stale revisions, simulated mixed outcomes, targeted recovery and responsive scrolling. |
| Results | 0 | 4.64 | Mixed statuses and reasons, failed-only selection, redaction, announcement, keyboard operation and return without a second write. |
| Transfer | 0 | 23.23 | S02 and S03 navigation and filter combinations, S06 and S08, simulated withdrawal and completed or cancelled session access. |
| Controls | 0 | 9.13 | Uncaught exception, unhandled rejection, animation cancellation and replacement, infinite animation and missing element. |

| Injected condition | Expected detection | Local result |
| --- | --- | --- |
| Clipped progress label | Layout assertion reports clipped text. | Detected `Clipped text: 2 van 3 toegewezen`. |
| Overlapping progress elements | Layout assertion reports overlapping elements. | Detected `Overlapping text, icon or bar`. |
| Uncaught JavaScript exception | Child exits 1 with matching injected diagnostic. | Exit 1 and exact injected-exception diagnostic matched. |
| Unhandled rejected promise | Child exits 1 with matching injected diagnostic. | Exit 1 and exact injected-rejection diagnostic matched. |
| Cancelled animation followed by replacement | One cancellation is counted, and the replacement stabilizes. | One cancellation counted and replacement completed. |
| Infinite animation | Stabilization helper rejects at the 300 ms deadline. | Timeout matched. |
| Missing visible element | Stabilization helper rejects with the missing-element diagnostic. | Missing `main` diagnostic matched. |

The browser logs contain HTTP 404 and 503 console messages during preview controls. These responses were observable in the controlled preview runs. The runner reported all suites successful. The fixture and interception results cover browser behavior under those inputs.

### Live HTTP lifecycle and persisted records

The harness verified assessment discovery, candidate and group eligibility, individual creation, replacement, correction, termination and reassignment, explicit group creation/replacement/termination, withdrawn enrollment, stale revision, targeted retry and a duplicate participation in one request. It also checked the exact number of source requests per operation. Individual creation and the mixed 300-row request each performed one student and one assessor HTTP call. Terminations called only the student source. Three cross-domain read attempts each returned 404 and reached only the student source.

The mixed request submitted 30 fixture participations and 270 unknown IDs. It returned 27 processed, one unchanged and 272 failed. The failures were the unknown IDs, one stale revision and one withdrawn enrollment. The targeted retry advanced the selected participation to revision 4 and skipped its duplicate in the same request. This scenario provides HTTP contract and persistence coverage for the mixed outcomes.

The MariaDB read-only snapshot checked every column from the six expected InnoDB tables in a consistent transaction. Migration history contained the three expected migrations. No source projection tables existed. The harness independently checked assignment identity and end reason, audit actions and actor, revisions, complete outbox envelopes, EventId correlation, and the current participation and transfer responses. The comparison found equal ordered records and equal session and roster responses after the API stopped, MariaDB restarted and the API started again.

| Table | Initial | Before restart | After restart |
| --- | ---: | ---: | ---: |
| Assignments | 0 | 36 | 36 |
| AssignmentRevisions | 0 | 29 | 29 |
| AssignmentAuditLogs | 0 | 39 | 39 |
| OutboxMessages | 0 | 39 | 39 |
| FeedbackReceipts | 0 | 0 | 0 |
| __EFMigrationsHistory | 3 | 3 | 3 |

The initial snapshot was taken after startup migration. Pending publication and empty feedback receipts were expected with the broker disabled. The comparison used full record contents. The table shows counts for readability.

### PowerShell isolation

The script exercised clean interpolation, inherited database and broker variables, preservation of an intentional port override, HTTP-only rendering, and restoration of the caller after a deliberately invalid Compose option. All assertions passed. When checking only `$LASTEXITCODE` in the same PowerShell caller, the expected child failure left that variable at 1 even though `$?` was true and the script printed `PASS`. Running the same baseline script under `powershell.exe -NoProfile -File` returned process exit 0. This is a tooling behavior to account for when embedding the check in an automated caller.

## GitHub Actions on the baseline

[Push run #195](https://github.com/JarnoGerrets/assessor-assignment-poc/actions/runs/52653105828) had the exact baseline as its head SHA and concluded successfully.

| Job | UTC start on 2026-12-30 | Seconds | Result |
| --- | --- | ---: | --- |
| Build and test | 01:16:45 | 118 | 0 Release warnings, 377 .NET passed, 29/29 valid in the live HTTP lifecycle with database restart, 64 JSON fixtures, 57 exchanges and 84 Node tests passed. [GitHub job](https://github.com/JarnoGerrets/assessor-assignment-poc/actions/runs/52653105828/job/162942907764) |
| Validate infrastructure | 01:16:53 | 12 | Development Compose rendered. [GitHub job](https://github.com/JarnoGerrets/assessor-assignment-poc/actions/runs/52653105828/job/162942908135) |
| Browser regression tests | 01:16:37 | 78 | Four preview suites and controls passed in the Ubuntu 24.04 Playwright image with Chromium 145.0.7632.6. The failure-triggered diagnostic upload was skipped. [GitHub job](https://github.com/JarnoGerrets/assessor-assignment-poc/actions/runs/52653105828/job/162942907423) |

## Reproduce and inspect

Use the [testing commands](../../testing.md) on the pinned checkout. For the live HTTP scenario, keep `COMPOSE_PROJECT_NAME=assessor-p46-regression`, `ASSIGNMENT_TEST_PORT=3317` or another unused loopback port, and a fresh alphanumeric `ASSIGNMENT_TEST_PASSWORD` in the same shell through startup, test and teardown. Check that the selected project is dedicated before requesting a restart or removing its volume. For configuration-only rendering, the development Compose file needs temporary values for `ASSIGNMENT_PASSWORD`, `MSSQL_SA_PASSWORD` and `ACCEPT_EULA` as used by baseline CI. The isolated broker configuration uses a temporary `POC06_SQL_PASSWORD`. Rendering creates no services.

For the local run, the detached worktree kept raw console logs under `.artifacts/p46/<log key>.log`, timing records in `.artifacts/p46/steps.jsonl`, and the .NET result file in `.artifacts/p46/full.trx`. The browser runner saved per-suite logs, preview logs and screenshots under `.artifacts/browser/run-zdcvb11i/`. These are untracked diagnostics. The project-label inventory after teardown showed no regression database container, volume or network, and the temporary password file was removed. The checked-out application files and the retained build outputs support reruns.
