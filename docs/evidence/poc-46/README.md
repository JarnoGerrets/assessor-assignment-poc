# POC-46 final integration verification

## Executive assessment

**Conditionally ready for PoC delivery** on the tested local profile. The
pinned application passed the
Release and regression suites, a clean-checkout installation on an established
Windows host, the three local modes, and a containerized HTTPS rehearsal.
The integrated checks reproduced assignment management, targeted recovery,
durable record preservation, broker delivery and live collaboration. The
remaining installation condition is to provision the documented prerequisites
on an authorized clean Windows host and complete the default `setup.ps1`
bootstrap with its default resources free.

The assessment applies to the tested technical PoC environment. Formal
acceptance of the demo and the Windesheim target verification have their own
review and evidence requirements.

## Scope and application baseline

This assessment tests whether an independent developer can install, configure,
start, test and demonstrate the Windesheim Assessor Assignment Proof of Concept
from its repository. [Issue #109](https://github.com/JarnoGerrets/assessor-assignment-poc/issues/109)
defines the 20 acceptance criteria. The [validation matrix](validation-matrix.md)
records their evidence and outstanding work.

Remote `main` was fetched on 30 December 2026 (Europe/Amsterdam). The fixed
application revision is
[`231f335532f1f545491a184148c7510ec023275d`](https://github.com/JarnoGerrets/assessor-assignment-poc/commit/231f335532f1f545491a184148c7510ec023275d).
The following first-parent merge commits were verified in its history.

| PR | Integrated merge commit |
| --- | --- |
| #100 | `d4281d82f7ec36ed3517836dd04f5ee284416e2e` |
| #101 | `36ac6255fa76dd6eea627a3cf5596fbbee98aec9` |
| #102 | `63b6dc2cc0be1874efc98edd50c07185c15831ed` |
| #103 | `d653a6aaca223d1433137dcfcb3ba8425f57406f` |
| #104 | `526a6f1ddc6879b8547199f333c5e9bfbcf14b33` |
| #105 | `da9bbbd35079fe1bfd060822c11ea267089e650a` |
| #106 | `40fd79dadc158e2075e61ccc9f2db484eee9b74c` |
| #113 (POC-44) | `97042aa1a5a2dc24da967521fa9bfafbebb227d5` |
| #114 (POC-47) | `986fc987468dca69a1ebfaa1c432ef11ca9271cc` |
| #115 (POC-48) | `b38a618378765ba9dc0e80023a7841cf36d4309a` |
| #116 (POC-49) | `20fb6d2369aa18de3f083f29d12e77a2ec39fac5` |
| #117 (POC-45) | `231f335532f1f545491a184148c7510ec023275d` |

Baseline [CI run #195](https://github.com/JarnoGerrets/assessor-assignment-poc/actions/runs/52653105828)
reported success for [Build and test](https://github.com/JarnoGerrets/assessor-assignment-poc/actions/runs/52653105828/job/162942907764),
[Validate infrastructure](https://github.com/JarnoGerrets/assessor-assignment-poc/actions/runs/52653105828/job/162942908135)
and [Browser regression tests](https://github.com/JarnoGerrets/assessor-assignment-poc/actions/runs/52653105828/job/162942907423).
Those jobs identify the application SHA. The report PR has its own CI run.

## Environment and method

The local runs used isolated Git worktrees on an existing Windows development
host with Windows PowerShell 5.1.26100.10248, .NET SDK 10.0.405, Python 3.13.9,
Node 24.14.1, npm 11.11.0, Docker Engine 29.10.1 and Compose 5.8.1. Installed
tools, package caches and local container images were available. A new Windows
host was outside the observed environment. The installed .NET and ASP.NET Core
10 runtimes included 10.0.16. MariaDB 11.4.10 ran in Linux containers.
The [historical evidence](../README.md) provides comparisons at separately
identified revisions.

Local HTTP runs used real loopback requests to the running .NET source
simulators. Broker runs used real AMQP delivery and feedback through the local
Service Bus Emulator. Browser previews used the example adapter and controlled
responses. Live browser runs used the served application. The selected
synthetic dataset and controlled failures are identified in the scenario
records. The emulator results apply to the local emulator environment.

### Resource allocation

| Validation | Checkout | Reserved resources |
| --- | --- | --- |
| Installation | `poc46-install` | `assessor-p46-install*`, separate volumes, DB 3340–3342, host HTTP 5440/5481/5482/5463, host preview 8865, container API/preview 5441/8866, dedicated emulator 5684/5314 |
| Regression | `poc46-regression` | `assessor-p46-regression`, MariaDB 3317, temporary schemas, dynamically allocated preview and HTTP ports |
| Data and concurrency | `poc46-database` | `assessor-p46-database`, MariaDB 3346, disposable schemas and loopback Kestrel on dynamic ports |
| Messaging | `poc46-integration` | `assessor-p46-messaging-db` on 3343, exclusive `assessor-p46-messaging-bus` on 5673/5301, single running harness at a time |
| Live browser and deployment | `poc46-browser` and `poc46-report` | `assessor-p46-rehearsal`, HTTPS 18496, AMQP 15696, broker health 15396, 172.30.56.0/24, separate runtime and migration identities |
| Demonstration | `poc46-demo` | Dedicated MariaDB on 3344 and isolated demo states respecting each route's starting conditions |
| Performance | `poc46-performance` | `assessor-p46-performance`, MariaDB 3345, fresh schema per writer workload and an exclusive test window |

The original checkout was on `feature/poc-31-dashboard`. The host already
had active development resources on 3315, 3316, 5672, 5300, 5140 and
8765–8768. The assignment reserved other resources before starting tests.
Temporary builds, raw logs, certificates and generated credentials lived
outside the tracked report paths. Only synthetic summaries and selected
reproducible evidence belong in the PR.

## What ran

| Area | Result |
| --- | --- |
| [Clean installation](installation.md) | Three host modes and their three container alternatives passed two startup and shutdown cycles apiece. The established host provides evidence for a clean repository checkout with new project data. Default bootstrap still needs a clean Windows host with its named resources free. |
| [Regression](regression-results.md) | 377 .NET cases, 84 frontend cases and 27 deployment regressions passed. The Release build had zero warnings and errors. The 64 JSON files, 57 HTTP exchanges, four typed tests and four Chromium previews matched the reference counts. Seven negative controls detected their intended conditions. The typed tests are part of the .NET count. |
| [Container deployment](deployment.md) | Four exact-revision images built and started. Preflight, migration, repeated deployment, HTTPS readiness, assignment and confirmed termination smoke passed. Failure and Silent controls exited 1 with expected feedback diagnostics and both local relationships ended. |
| [Data integrity](data-integrity.md) | Full record contents matched around host API/MariaDB restart and around deployed database/consumer/API restart. The tested broker outage left an outbox event pending and confirmed the same event on recovery. |
| [Messaging and recovery](integration-results.md) | Publishers reported 900 student and 100 assessor sends with matching API completion counts and empty queues. Targeted mutations and two D06 runs passed with independent transaction IDs. All 301 operations in the separate concurrent load received correlated feedback. |
| [Browser and SignalR](browser-results.md) | Chromium submitted replacement, correction and termination through the actual management dialogs and checked results, history and audit. The measured same-domain refresh spared the unrelated domain. Presence recovered after an API restart, and competing changes reconciled the affected proposal. Three desktop widths were sampled. |
| [Performance and concurrency](performance.md) | Real database tests confirmed same-revision conflict behavior and independent commits. The browser 299/300 case and targeted retry preserved the successful IDs and revisions. Live-chain timings and scoped writer timings have separate boundaries. |
| [Demonstration](demonstration-results.md) | The technical D01–D07 routes passed using their prescribed synthetic starting states. D04 needed an additional fixture lookup during the original walkthrough. The [subsequent F08 correction](demonstration-results.md#f08-documentation-correction) supplies both assessor IDs, the source check and the bulk and recovery steps in the guide. |
| [Documentation](documentation-review.md) | The static check matched 594 local references. Eight current and four archived diagrams rendered. Historical implementation reviews and outstanding joint acceptance are recorded separately. |

## Reproduce the verification

Start in the checkout containing this report. Use two worktrees so the
supplemental tools remain separate from the application under test.

```powershell
$reportRoot = (git rev-parse --show-toplevel).Trim()
$evidenceRoot = Join-Path $reportRoot 'docs/evidence/poc-46'
$baseline = '231f335532f1f545491a184148c7510ec023275d'
$applicationRoot = Join-Path $reportRoot '.artifacts/repro-baseline'
New-Item -ItemType Directory -Force (Split-Path $applicationRoot) | Out-Null
git worktree add --detach $applicationRoot $baseline
Set-Location $applicationRoot
git rev-parse HEAD
$rehearsalRoot = Join-Path $applicationRoot '.artifacts/p46-rehearsal'
```

Follow [local setup](../../setup.md) and [testing](../../testing.md) from
the application worktree. Run the supplemental scripts by absolute path
through `$evidenceRoot`. The browser, demonstration, HTTP persistence and
group-measurement scripts load dependencies or harnesses from the
application working directory. The rehearsal snapshot script imports the
existing recovery helper from the report worktree, where that file matches
the baseline. Its SQL reads the selected running rehearsal project.
Select unique projects, fresh volumes and free ports for new runs. Verify
resource labels before restarting or removing services. Run messaging
scenarios sequentially on an empty test broker.

Use the [findings register](findings.md) to review deviations and limits. It
records the default setup constraint, exit-code ambiguity in a PowerShell
caller, mutable test broker dependencies, local emulator throttling and the
earlier navigation design difference. Validate the remaining external
deployment conditions before making any production suitability decision.

## External verification

The local rehearsal establishes the Compose configuration, test TLS ingress,
simulated sources, emulator behavior and scoped local database roles that
were exercised. The Windesheim environment requires its own approved runner
and registry, continuously running API, MariaDB TLS chain and backup policy,
Azure Service Bus namespace and Managed Identity configuration, private
network and ingress topology, and authorized synthetic data for the real
source endpoints. The target checks are in the
[Windesheim handoff](../../deployment.md#windesheim-handoff). Formal stakeholder
acceptance and the joint walkthrough remain in the
[human review checklist](documentation-review.md#functional-acceptance-and-human-review).

## Resource preservation

The original checkout remained on `feature/poc-31-dashboard` with no tracked
or untracked changes reported by `git status --short --branch`. The final
comparison found all 27 original Docker volumes, the same four continuously
running containers, the same five observed API and preview processes and the
same two stopped containers in the historical `poc26-feedback-bus` project.
Preservation is supported by inventory and scoped resource ownership. The
contents of pre-existing volumes were outside inspection.
The deployment teardown removed the temporary project, network, volumes,
certificate and credentials. Only the four unique local release tags built
for POC-46 were removed. The report retains their image IDs and digests.
At 02:55:43 CET, the final check found zero POC-46 containers, volumes,
networks, image tags or listeners on the reserved ports.
Ignored worktrees, package caches and local diagnostic logs remain available.

## Execution record

Validation began at approximately 02:19:56 CET on 30 December 2026.
Independent agents covered installation (10m 25s), regression (6m 13s),
messaging (10m 26s), browser validation (about 8m), focused database work
(2m 16s), the demonstration (about 10m, including retries and cleanup), and
performance (8m 41s including preparation and waiting for exclusivity). The
exclusive measurement window began at 02:51:59 and the
final HTTP measurement finished at 02:53:37 CET. See the linked reports for
the wall times of individual commands and the exact timer boundaries.

Three fresh reviewers checked the consolidated report for technical
correctness, reproducibility and academic objectivity. They checked the
baseline job logs, test and machine evidence, local links, supplemental script
syntax and traceability. The review tightened replay and measurement wording,
made the two-worktree deployment and snapshot commands explicit, clarified
browser certificate handling and scoped the clean-host and human acceptance
claims. These were technical evidence reviews.
