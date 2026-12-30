# POC-45 documentation validation

The application baseline is [`20fb6d2369aa18de3f083f29d12e77a2ec39fac5`](https://github.com/JarnoGerrets/assessor-assignment-poc/commit/20fb6d2369aa18de3f083f29d12e77a2ec39fac5).
It includes repository cleanup and the container, hosting and deployment work
from [PR #113](https://github.com/JarnoGerrets/assessor-assignment-poc/pull/113),
[PR #114](https://github.com/JarnoGerrets/assessor-assignment-poc/pull/114),
[PR #115](https://github.com/JarnoGerrets/assessor-assignment-poc/pull/115) and
[PR #116](https://github.com/JarnoGerrets/assessor-assignment-poc/pull/116).
The validation ran on 30 December 2026 in an initially clean Git worktree
with dedicated database, broker and Compose resources and synthetic data.
It used Windows, .NET SDK 10.0.405, Python 3.13.9, Node.js 24.14.1,
Chromium 145.0.7632.6, Docker Engine 29.10.1 and Compose 5.8.1. Dependencies
and images could be cached on the machine.

## Executed checks

| Check | Result and scope |
| --- | --- |
| `dotnet restore`, then `dotnet build -c Release --no-restore` | Release build passed with zero warnings and errors. |
| `dotnet test -c Release --no-build` | 377 passed, zero failed or skipped, using the separate MariaDB 11.4.10 test service. |
| `python tools/validate_phase2.py --restart-test-database` | 29/29 valid. Lifecycle, partial response and rejection in a 300-row request with 270 unknown IDs, targeted retry, domain scoping and persistence after an isolated database restart passed. This HTTP-only run ended with 39 audit rows, 29 revisions, 36 assignment rows, 39 outbox rows and no feedback receipts. |
| `./tools/Validate-HttpContract.ps1` | 64 JSON files, 57 catalogued exchanges, fixture checks and four typed tests passed. |
| `node --test tests/frontend/*.test.mjs` | 84 passed. |
| `python tools/run_browser_tests.py` | Four preview suites and negative controls passed. Checked real Chromium rendering with the executable fixtures and preview routes. |
| `python tools/validate_exchange.py` | Two isolated D06 runs passed with equivalent business outcomes and independent transaction identities. Normal, Failure and Silent modes, targeted retries, withdrawal and assessor qualification changes were exercised. After each run all four subscriptions and their dead-letter queues were empty. |
| `python -m unittest discover -s tools/tests` | All 27 deployment preflight and smoke cleanup regressions passed after restoring the standalone deployment configuration project. |
| `./tools/Test-ContainerEnvironment.ps1` and Compose configuration checks | Passed configuration rendering for the host, test MariaDB and isolated broker, and environment scoping for the application Compose wrapper. |
| Host startup | Preview, live HTTP and full integration were exercised. Both live modes served the frontend, dashboard and six Technology sessions using the fixed demo reference date. Full integration used the dedicated emulator and started AssessmentConsumer. |
| Docker application build and startup | All four images built from the baseline. The example container served the application and scenario catalogue with dependencies disabled. The Live HTTP stack applied migrations and exposed a healthy API. Switching the same project to full integration made all four dependencies healthy and confirmed a previously pending transfer. |
| Current screen capture | Ten 1920 × 1080 PNGs cover S01–S08, group assignment with presence, and `Beoordelaars`. The Live HTTP capture run exercised creation, replacement, termination and history. It also checked the unqualified-assessor rejection, group proposal, presence and domain isolation. |
| Documentation checks | Checked 44 Markdown files, 593 relative links including 45 heading references, 71 pinned repository links including 26 heading references, 184 PNGs and 31 PowerShell examples. Rendered and inspected 12 Mermaid diagrams using Chromium and Mermaid 11.12.2, including four in the archive. |
| Actions definition check | Both workflow files passed `actionlint`. |

Development ports and the fixed development emulator names were already in
use. The local live checks used alternate ports, the documented PowerShell
database loader and the isolated emulator procedure. The first-install prompt
in `setup.ps1` remains to be verified on a machine with the default ports
available. See [testing](../testing.md) for reproduction commands.

## Independent reviews

| Perspective | Findings resolved |
| --- | --- |
| Technical accuracy | Corrected the deployment workflow runner sequence, the ordering of SignalR `Ready` and presence restoration, and the assessor overview refresh triggers. |
| Developer onboarding | Linked fresh demo runs directly to isolated resources, added the exact D04 example controls, preserved existing Compose settings on rerun and documented how to clear inherited deployment overrides. |
| Academic and handover | Distinguished the closed management issue from its pending joint check, clarified the 300-row HTTP harness and added a stale revision control to the demo. Clarified how to substitute a different demo API origin. Recorded the controlled migration failure and snapshot comparisons in the historical rehearsal summary. |

## Issue #108 acceptance evidence

The numbers follow the order of the checkboxes in
[issue #108](https://github.com/JarnoGerrets/assessor-assignment-poc/issues/108).

| Criterion | Evidence |
| --- | --- |
| 1. Inventory, screenshots and evidence | [Inventory](../inventory.md) lists all baseline documents and asset groups. The [evidence index](README.md) records applicability. |
| 2. Final structure and navigation | [README](../../README.md#documentation) routes readers to the current owners of each topic. |
| 3. Compact README | [README](../../README.md) covers the problem, audience, functionality, current image, architecture, quickstart and PoC boundaries. |
| 4. Architecture and ownership | [Architecture](../architecture.md) covers component boundaries, data ownership and six source-checked diagrams. |
| 5. Database model and ERD | [Data model](../data-model.md) maps entities, constraints, indexes and transaction boundaries to migrations and tests. |
| 6. Business rules | [Business rules](../business-rules.md) covers assignment, automatic distribution, revalidation, transfer and calculations. |
| 7. Frontend and interactions | [Frontend](../frontend.md) covers S01–S08, `Beoordelaars`, routing, presence and recovery. |
| 8. Reproducible setup | [Setup](../setup.md) and [containers](../containers.md) describe all three modes. See the startup results and default-port bootstrap status above. |
| 9. Integration contracts | [Central HTTP](../contracts/http-api.md), [source HTTP](../contracts/source-apis.md) and [messaging](../contracts/messaging.md) match the integrated interfaces. |
| 10. Test and CI commands | [Testing](../testing.md) covers suites, workflows, commands and scope. |
| 11. D01–D07 | [Demonstration guide](../demo/README.md) describes the scenarios, prerequisites, verification and reset. |
| 12. Historical evidence | [Evidence index](README.md) and [inventory](../inventory.md) connect phase reports, PRs, measurements and screenshots to revisions and reverification. |
| 13. Limitations and production | [Limitations](../limitations.md) and [hosting](../hosting.md) cover confirmed boundaries and production decisions. |
| 14. Current screenshots and diagrams | [Frontend](../frontend.md), [architecture](../architecture.md) and [data model](../data-model.md) tie the images and diagrams to the running application or source. |
| 15. Consolidation | [Inventory](../inventory.md) identifies current authority and archive for each legacy topic. |
| 16. Links, anchors and images | Markdown links, fragments and PNG files were checked across the current and archived documentation. |
| 17. Runtime paths | [Executable fixtures](../examples/) remain on their original paths. The moved HTTP contract is found by the Python validator. The preview suites, build and image checks exercise those paths. |
| 18. Source checks | The technical guides link directly to the integrated endpoint, project, persistence, workflow and configuration sources. |
| 19. Path mapping | [Inventory](../inventory.md) maps every baseline document and asset group to its disposition. |

## Remaining verification

PR #100 closed the management issue and recorded the joint comparison as
pending. The screen comparison in
[#46](https://github.com/JarnoGerrets/assessor-assignment-poc/issues/46) also
requires an independent operator and stakeholder input. The first install on a
new machine, the full integrated validation and the technical delivery report
belong to [POC-46](https://github.com/JarnoGerrets/assessor-assignment-poc/issues/109).
Registry access, Azure Service Bus connectivity, Managed Identity token
exchange and Windesheim hosting require an approved target environment.
