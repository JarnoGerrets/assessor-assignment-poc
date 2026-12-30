# POC-44 repository audit

> English translation of the historical audit. See the [evidence index](../README.md) for scope and reverification and the [original Dutch report](https://github.com/JarnoGerrets/assessor-assignment-poc/blob/20fb6d2369aa18de3f083f29d12e77a2ec39fac5/docs/poc-44-repository-audit.md).

The base revision was `da9bbbd35079fe1bfd060822c11ea267089e650a`. The
merge commits for PRs #100 through #106 are its ancestors. All three original
CI jobs passed. [Issue and criteria](https://github.com/JarnoGerrets/assessor-assignment-poc/issues/107) · [Baseline CI](https://github.com/JarnoGerrets/assessor-assignment-poc/actions/runs/52597876105)

## Inventory and decisions

The audit started with all 580 Git blobs, including hidden files. It checked
path and symbol references, project and package graphs, JSON manifests, build
and test output, documentation links, blob IDs and image similarity. It also
considered SDK conventions, dependency injection, minimal endpoints, named
SignalR methods, EF model configuration and migrations, serialization, dynamic
browser imports, CSS classes in templates, Compose and workflow invocations.
Historical instructions and measurement reports were assessed against their
own phases.

| Item and original purpose | Use at the audited revision | Decision and verification |
| --- | --- | --- |
| `docs/.gitkeep` and `infrastructure/.gitkeep` kept empty folders in Git | Both folders contained tracked content referenced by restore, CI, setup and documentation. | Remove, low risk. Checked Git paths and three Compose configurations. |
| `.gitignore` excludes development output | Patterns covered `.env`, `.artifacts`, `bin`, `obj`, test output, Node and Python. SQLite backups can also use `.sqlite` or `.sqlite3` and sidecar files. | Retain and extend the relevant patterns. Checked local output, `.env.example`, lockfile, fixtures and `wwwroot` with `git check-ignore`. |
| `Persistence\Migration\` in the infrastructure project | The real EF migrations, designers and snapshot were under `Persistence/Migrations`. The empty SDK folder contributed no compilation inputs. | Remove, low risk. Checked the Release build and migration against isolated databases. |
| `mocks/AssessmentConsumer/appsettings.Development.json` set development log levels | It repeated `appsettings.json`, which loads in both environments. Environment variables and CLI arguments continue to override configuration. | Consolidate in the base configuration. Checked the Release build, consumer tests and live publication, processing and feedback. |
| `DatasetIntegrityTests.Dataset_ContainsCompletedAndScheduledSessions` checks dataset composition | The xUnit analyzer reported xUnit2031 for the filtered `Assert.Single`. | Retain and use the predicate overload. The same selection must yield exactly one result. Warnings went from one on the baseline to zero in the cleaned Release build. |
| Re-exports in `moments.js` and `results.js` | `assignment-status.js` defines both label sets. Only `assign.js` and two tests used the re-exports. | Remove the re-exports and import directly in the three callers. Verified identical labels, assertions and rendering in Node and Chromium at 1366 × 768, 1536 × 864 and 1920 × 1080. |
| `transfer-retry-not-allowed-request.json` was the request body for HTTP 409 | It matched `transfer-retry-request.json` exactly. The scenarios use the same body with different responses. Preview, example adapter and typed tests read the scenario manifest. | Point both scenarios at the shared body. All 57 exchanges and both response fixtures remain verifiable. |
| `poc20-before-s05-1920.png` showed S05 before POC-20 | The file was a byte-for-byte and visual copy of `poc18-after-s05-1920.png`. Both names represented the same screen in different evidence contexts. | Point both contexts to the POC-18 image. Updated the internal link and searched the removed duplicate filenames in GitHub descriptions and comments. |
| `AssessorAssignment.Domain.csproj` and `AssessorAssignment.Contracts.csproj` | The project files had identical text and distinct assembly identities and source. Writers and mappers use Domain. Sources, Service Bus, AssessmentConsumer and fixtures use Contracts. | Retain both assembly and project boundaries. |
| Source storage, old import chain, SQLite runtime and `AssignmentWriteGate` | The active API reads HTTP source facts and listeners query current state after targeted events. MariaDB stores assignments, revisions, audit, outbox and feedback. Older storage and gate appear in the phase reports. Delayed-event, outbox and concurrency handling remains active. | Retain the active chain and documented architecture history. Historical references preserve phase evidence. |
| API and contract types, DI, OpenAPI, demo configuration and `.http` | Endpoints define routes and response fields. Configuration binds by key. The host starts workers and SignalR. Development serves OpenAPI. The `.http` file provides manual requests. | Retain the callers, headers and JSON fields as implemented. |
| `tools/SqliteImport`, `backup_sqlite.py`, EF design package, migrations and `LegacyImportTests` | Backup reads the old source read-only. Importer checks and copies to an empty MariaDB schema. Tests cover import and rollback. SQLite belongs to the test and import graphs. The application uses MariaDB. | Retain import, recovery and EF design tooling. Ran backup and validation against a new file. |
| JavaScript, five CSS files, two frontend images and SignalR distribution | Imports and templates start at `index.html`. Status classes, details, filters, empty and error states and presence vary with state. `#toewijzingen` supports existing deep links. The SignalR distribution and license are bundled. | Retain. Checked CSS references in JS and HTML and exercised S01–S08 in the browser. |
| HTTP, preview, example and browser validation tools | CI runs the HTTP chain with restart. Python callers import `validate_phase2.py` helpers. Preview serves assets and fixtures. The runner starts four browser suites and negative controls. Live tests import scenarios as requested. | Retain paths used by CI, Python imports and demo and phase instructions. |
| `setup.ps1`, `global.json`, solution, Compose, SQL grants and launch profiles | Setup selects the stable SDK and starts MariaDB, broker and test database. Ten projects have runtime, test or import responsibilities. Compose and launch settings define development profiles. | Retain. A parallel local setup needs separate broker ports and container names. |
| Example fixtures, phase reports, measurement CSV, demonstrations and images | The runtime adapter, preview and validators use the examples. The phase reports, contracts, diagrams and captures record decisions, measurements and screen states. | Retain. The original audit assessed references for all PNGs and visually checked 39 similar-sized candidate pairs. Near-matches captured different conditions, viewports or phases. |
| Old CI branches, `coverlet.collector` and fixed development Compose names | Branch filters preserve CI for older targets. Coverlet supplies optional coverage. Local setups can depend on development names and ports. | Review in #109 before changing past PR checks, coverage or instructions. |

Five files were removed. Two were duplicates whose use was preserved under
existing paths. The audit moved, renamed and archived zero files. It identified
no unused direct package reference.

## Dependencies and baseline

The audit recorded these direct package versions. Its compared revisions used
the same dependency graph. Compose base images and the Chromium runner used
their own configuration.

| Project | Direct dependencies |
| --- | --- |
| API | Microsoft.AspNetCore.OpenApi 10.0.16, Microsoft.EntityFrameworkCore.Design 10.0.16, bundled SignalR browser client 10.0.0 |
| Infrastructure | Azure.Messaging.ServiceBus 7.21.0, Microsoft.Extensions.Hosting.Abstractions 10.0.16, Microting.EntityFrameworkCore.MySql 10.0.16 |
| Domain, Contracts, SimulationData | None |
| StudentPublisher and AssessorPublisher, per project | Azure.Messaging.ServiceBus 7.21.0, Microsoft.AspNetCore.OpenApi 10.0.16 |
| AssessmentConsumer | Azure.Messaging.ServiceBus 7.21.0 |
| SqliteImport | Microsoft.Data.Sqlite 10.0.16 |
| .NET tests | Microsoft.AspNetCore.TestHost 10.0.16, Microsoft.NET.Test.Sdk 17.14.1, xunit 2.9.3, xunit.runner.visualstudio 3.1.4, coverlet.collector 6.0.4 |
| Tools | Playwright Core 1.58.2 in the npm lockfile, Azure.Messaging.ServiceBus 7.21.0 in the file-based SDK probe |

The audit counted blobs and summed uncompressed sizes per path with
`git ls-tree -r -l -z <revision>`. It grouped paths by their first segment and
grouped exact duplicates by object ID. For image comparison it compared
96 × 54 RGB samples from images with the same original dimensions and
visually checked pairs differing by less than one channel level on average.
It listed packages with `dotnet list AssessorAssignment.sln package --include-transitive`.
The original PR compared the exact base and PR revisions.

| Directory | Baseline files | Baseline uncompressed bytes |
| --- | ---: | ---: |
| Root | 6 | 69,625 |
| .github | 1 | 3,838 |
| docs | 270 | 22,997,460 |
| infrastructure | 8 | 11,409 |
| mocks | 29 | 45,439 |
| src | 180 | 611,660 |
| tests | 55 | 454,664 |
| tools | 31 | 490,558 |
| Total | 580 | 24,684,653 |

The baseline had 200 C# files, 55 JavaScript files, five CSS files, nine Python
files, three PowerShell files, 29 documentation files, 177 PNGs and 31 project
or configuration files. The configuration count excluded the JSON fixtures
in `docs/examples/`. The backend grouping covered `src/` and `mocks/`
outside `wwwroot/`, the frontend grouping used `wwwroot/`, and test files
came from `tests/`. Scripts came from the tool extensions outside the
frontend and test groups.

The baseline passed 355 .NET tests (235 API, 34 source, 25 domain,
22 infrastructure, 15 simulation, 13 contract, six consumer and five
messaging tests) and 84 Node tests. The build had one warning. JSON validation
covered 65 files and 57 exchanges. The four preview suites, negative controls,
live HTTP with restart and Service Bus chain passed.

## Regression and reproducibility

Code and fixture changes were at `8057a8222a82b0d8813f74143bc7ef796ec6f426`.
The original PR records the local run and CI at its exact revision. The local
environment was Windows, .NET SDK 10.0.405, Python 3.13.9, Node 24.14.1,
Chromium 145.0.7632.6 and Docker Compose 5.8.1.

| Check | Command and observed result |
| --- | --- |
| Release | `dotnet restore`, then `dotnet build -c Release --no-restore -t:Rebuild -m:2` passed with zero warnings and errors. |
| .NET and migration | `dotnet test -c Release --no-build --logger "trx;LogFileName=poc44.trx"` ran against the test Compose project. The TRX contains 355 passes, including 22 infrastructure tests. |
| HTTP contract | `./tools/Validate-HttpContract.ps1` passed all four typed checks and checked 64 JSON files and 57 exchanges. |
| Frontend | `node --test tests/frontend/*.test.mjs` passed 84 tests. `npm ci --prefix tools --ignore-scripts --no-audit --no-fund` and `python tools/run_browser_tests.py` passed all four Chromium suites and negative controls, exercising Example mode. |
| Compose | `docker compose -p poc44-check -f <file> config --quiet` passed for all three Compose files with temporary test variables. |
| Live HTTP | `python tools/validate_phase2.py --restart-test-database` used a dedicated project and port. It found 29 of 29 valid assignments and consistent audit, revisions and outbox after restart. |
| Full integration | `python -u tools/validate_events.py` used a dedicated broker and temporary database schemas. On Windows, `dotnet run --no-cache --file tools/BusProbe.cs -- check` recovered a missing assembly in the SDK cache. |
| Setup | `./setup.ps1` ran from a second clean worktree. A temporary override supplied unique broker and SQL Server names and ports and routed health to that broker. MariaDB used separate ports and volumes. Existing local license acceptance was available. |
| SQLite backup | `python tools/backup_sqlite.py <temporary-source.sqlite3> <temporary-copy.sqlite3>` produced a readable copy, preserved source bytes and protected an existing copy from overwrite. |
| Links and Git | Checked Markdown targets and anchors, `git diff --check <baseline>`, `git ls-files -ci --exclude-standard` and `git check-ignore -v --no-index <path>`. |

## Handoff observations

- POC-45 should centralize current setup and demonstration instructions, identify
  the revision and measurement context of phase reports and keep executable
  examples with the contracts. [POC-45](https://github.com/JarnoGerrets/assessor-assignment-poc/issues/108)
- POC-46 should repeat initial setup on a Windows machine, including the license
  prompt and free-port prerequisites. It should review older CI target filters
  and record the browser, broker and SDK versions. Formal demonstration
  acceptance requires a separate walkthrough. [POC-46](https://github.com/JarnoGerrets/assessor-assignment-poc/issues/109)
