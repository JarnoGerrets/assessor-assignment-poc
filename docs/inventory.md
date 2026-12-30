# Documentation inventory

This inventory covers the 34 Markdown files, 174 screenshots, 64
executable example fixtures, one demonstration evidence JSON and one
measurement CSV on [integrated main at `20fb6d2`](https://github.com/JarnoGerrets/assessor-assignment-poc/commit/20fb6d2369aa18de3f083f29d12e77a2ec39fac5).
The [repository README](../README.md) is the entry point for the current guides.
The [evidence index](evidence/README.md) identifies which results apply to which
revisions. Archived pages preserve historical instructions and findings with
links rebased for the archive. The POC-44 audit is an English translation with
a link to the original Dutch report. The two PNG files in the application's
[`wwwroot/images`](../src/AssessorAssignment.Api/wwwroot/images/) folder
are runtime artwork retained at their original paths.

## Baseline Markdown

| Baseline path | Disposition | Current authority or archive |
| --- | --- | --- |
| `README.md` | Rewritten | [README.md](../README.md) |
| `docs/assessor-listener-integration.md` | Consolidated and archived | [contracts/messaging.md](contracts/messaging.md) · [archive](evidence/archive/assessor-listener-integration.md) |
| `docs/assessor-listener.md` | Consolidated and archived | [contracts/messaging.md](contracts/messaging.md) · [archive](evidence/archive/assessor-listener.md) |
| `docs/assignment-feedback.md` | Consolidated and archived | [contracts/messaging.md](contracts/messaging.md) · [archive](evidence/archive/assignment-feedback.md) |
| `docs/assignment-publisher.md` | Consolidated and archived | [contracts/messaging.md](contracts/messaging.md) · [archive](evidence/archive/assignment-publisher.md) |
| `docs/browser-tests.md` | Consolidated and archived | [testing.md](testing.md) · [archive](evidence/archive/browser-tests.md) |
| `docs/containers.md` | Updated at original path | [containers.md](containers.md) |
| `docs/demo/README.md` | Rewritten | [demo/README.md](demo/README.md) |
| `docs/demo/assessors.md` | Consolidated and archived | [demo/README.md](demo/README.md) · [archive](evidence/archive/demo/assessors.md) |
| `docs/demo/dashboard.md` | Consolidated and archived | [demo/README.md](demo/README.md) · [archive](evidence/archive/demo/dashboard.md) |
| `docs/demo/exchange.md` | Consolidated and archived | [demo/README.md](demo/README.md) · [archive](evidence/archive/demo/exchange.md) |
| `docs/demo/first-run.md` | Consolidated and archived | [demo/README.md](demo/README.md) · [archive](evidence/archive/demo/first-run.md) |
| `docs/demo/management.md` | Consolidated and archived | [demo/README.md](demo/README.md) · [archive](evidence/archive/demo/management.md) |
| `docs/demo/mutations.md` | Consolidated and archived | [demo/README.md](demo/README.md) · [archive](evidence/archive/demo/mutations.md) |
| `docs/demo/presence.md` | Consolidated and archived | [demo/README.md](demo/README.md) · [archive](evidence/archive/demo/presence.md) |
| `docs/demo/transfer-issues.md` | Consolidated and archived | [demo/README.md](demo/README.md) · [archive](evidence/archive/demo/transfer-issues.md) |
| `docs/demo/verification.md` | Archived | [evidence/README.md](evidence/README.md) · [archive](evidence/archive/demo/verification.md) |
| `docs/deployment.md` | Updated at original path | [deployment.md](deployment.md) |
| `docs/frontend.md` | Rewritten | [frontend.md](frontend.md) |
| `docs/hosting.md` | Updated at original path | [hosting.md](hosting.md) |
| `docs/http-api.md` | Moved and rewritten | [contracts/http-api.md](contracts/http-api.md) |
| `docs/mariadb-deployment.md` | Updated at original path | [mariadb-deployment.md](mariadb-deployment.md) |
| `docs/message-contracts.md` | Moved and rewritten | [contracts/messaging.md](contracts/messaging.md) |
| `docs/phase-2.md` | Archived | [evidence/README.md](evidence/README.md) · [archive](evidence/archive/phase-2.md) |
| `docs/phase-3.md` | Archived | [evidence/README.md](evidence/README.md) · [archive](evidence/archive/phase-3.md) |
| `docs/phase-4.md` | Archived | [evidence/README.md](evidence/README.md) · [archive](evidence/archive/phase-4.md) |
| `docs/phase-5.md` | Archived | [evidence/README.md](evidence/README.md) · [archive](evidence/archive/phase-5.md) |
| `docs/poc-44-repository-audit.md` | Archived | [evidence/README.md](evidence/README.md) · [archive](evidence/archive/poc-44-repository-audit.md) |
| `docs/service-bus-hosting.md` | Updated at original path | [service-bus-hosting.md](service-bus-hosting.md) |
| `docs/service-bus-setup.md` | Updated at original path | [service-bus-setup.md](service-bus-setup.md) |
| `docs/source-apis.md` | Moved and rewritten | [contracts/source-apis.md](contracts/source-apis.md) |
| `docs/student-listener.md` | Consolidated and archived | [contracts/messaging.md](contracts/messaging.md) · [archive](evidence/archive/student-listener.md) |
| `docs/synthetic-dataset.md` | Updated at original path | [synthetic-dataset.md](synthetic-dataset.md) |
| `docs/transfer-feedback-ui.md` | Consolidated and archived | [frontend.md](frontend.md) · [archive](evidence/archive/transfer-feedback-ui.md) |

## Baseline assets and data

| Baseline path | Disposition | Current location |
| --- | --- | --- |
| `docs/images/**/*.png` (174 files) | Archived as historical images. Each path keeps the same name and subdirectory beneath the new root. | [Historical screenshots](evidence/screenshots/) |
| `docs/examples/*.json` (64 files) | Retained at the original runtime paths with unchanged contents. | [Executable examples](examples/) |
| `docs/demo/exchange-runs.json` | Archived unchanged. | [D06 reports](evidence/archive/demo/exchange-runs.json) |
| `docs/phase-5-measurements.csv` | Archived unchanged. | [Phase 5 measurements](evidence/archive/phase-5-measurements.csv) |

The [frontend guide](frontend.md) uses newly captured images in [the current
image directory](images/). New guides cover [architecture](architecture.md),
[data model](data-model.md), [business rules](business-rules.md),
[setup](setup.md), [testing](testing.md) and [limitations](limitations.md).

The central HTTP example validator follows the contract to
`docs/contracts/http-api.md`. A few references in test and tooling comments
follow the consolidated demos and setup guide. Runtime paths used by the
preview, tests and container image still resolve to `docs/examples/`.
