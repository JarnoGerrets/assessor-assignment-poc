# Assessor Assignment Proof of Concept

This application gives Windesheim educational staff a central place to assign
qualified assessors to students taking scheduled or submission-based
assessments. It brings participation and qualification data together so staff
can review the workload, make assignments, see who changed them, and follow
their delivery to a receiving application.

The PoC was built as part of a multidisciplinary HBO-ICT graduation-year
project at Windesheim University of Applied Sciences. This repository is for
developers continuing the work, infrastructure and application administrators,
technical architects, project stakeholders and academic assessors.

## What you can do

- Use the dashboard to find upcoming assessment sessions, unassigned work,
  incomplete source data and transfer issues within the selected domain.
- Create an individual assignment, allocate selected participants to specific
  assessors, or automatically distribute new assignments.
- Correct, replace or terminate an assignment. Inspect the active relationship,
  assignment history, audit details and transfer status.
- Review qualifications and active workload in `Beoordelaars`.
- Follow live changes and see which colleagues have the same assessment session
  open. Refresh and retry affected records after a conflict or transfer failure.

![Dashboard with assignment progress, attention indicators and upcoming assessment sessions for the fictional Technology domain](docs/images/current-dashboard.png)

The [frontend guide](docs/frontend.md) explains the Dutch screens. The
[demonstration guide](docs/demo/README.md) provides seven guided walkthroughs
with expected results and reset instructions.

## How it works

The frontend is served by an ASP.NET Core API. The API reads enrollment,
assessment and assessor data from two simulated HTTP sources. MariaDB stores
assignment relationships, revisions, audit records, outbox records and feedback
receipts. SignalR notifies browsers when the HTTP data they are viewing may have
changed.

In full integration mode, the API publishes committed changes through Azure
Service Bus or the local emulator. A simulated receiving application returns
processing feedback. Source applications also publish mutation events so the
API can recheck affected assignments against current HTTP data.

| Mode | What runs | Use it to |
| --- | --- | --- |
| Example | Browser and executable JSON fixtures | Explore screens and fixture scenarios in isolation. |
| Live HTTP | API, MariaDB and both simulated HTTP sources | Verify stored assignments, history and local live updates. |
| Full integration | Live HTTP stack, broker and AssessmentConsumer | Follow publication, feedback, retries and source revalidation. |

## Quickstart

For the example frontend you need Git, Python 3.11 or later and a current
browser. Run these commands in PowerShell.

```powershell
git clone https://github.com/JarnoGerrets/assessor-assignment-poc.git
Set-Location assessor-assignment-poc
python tools/preview_frontend.py
```

Open [the example frontend](http://127.0.0.1:8765/?adapter=examples) and select
`Demo Technology`. The indicator identifies example mode. Stop the preview
with <kbd>Ctrl</kbd>+<kbd>C</kbd>.

For live modes, install the .NET 10 SDK and Docker with the Compose v2 plugin
and a Linux container engine. Follow the [local setup guide](docs/setup.md)
for configuration, startup order, verification and safe shutdown. Follow the
[container guide](docs/containers.md) to build images and launch the Compose
stack.

## Documentation

### Develop and demonstrate

- [Local setup](docs/setup.md) covers the three modes and the demonstration date.
- [Frontend](docs/frontend.md) covers S01–S08, `Beoordelaars`, deep links and
  recovery.
- [Demonstration guide](docs/demo/README.md) covers D01–D07 and their evidence.
- [Testing and CI](docs/testing.md) covers reproducible automated and manual checks.

### Understand and integrate

- [Architecture](docs/architecture.md) covers responsibilities, ownership and
  data flows.
- [Data model](docs/data-model.md) covers MariaDB persistence and integrity.
- [Business rules](docs/business-rules.md) covers eligibility, assignment
  management, transfer and calculations.
- Contracts cover the [central HTTP API](docs/contracts/http-api.md),
  [source HTTP APIs](docs/contracts/source-apis.md) and
  [messaging and SignalR](docs/contracts/messaging.md).

### Deploy, operate and hand over

- [Containers](docs/containers.md), [hosting](docs/hosting.md) and
  [deployment](docs/deployment.md) cover local containers, environment
  configuration and a configured Compose deployment runner.
- [Technical evidence](docs/evidence/README.md) records the verified scope and
  revision of test results. The [documentation inventory](docs/inventory.md)
  maps previous documents to their current or archived locations.
- [Limitations and production considerations](docs/limitations.md) explains the
  decisions that affect a Windesheim deployment.

## PoC boundaries

The demo identity selector uses fictional users and provides domain scoping
without authentication. The source applications and receiving application
simulate external systems using synthetic data. The API runs as a single
instance with process-local SignalR presence. MariaDB serializes writes to
each participation.

Deployment automation targets Docker Compose on a configured runner.
Windesheim hosting and real Azure identity, registry and broker connectivity
still require environment-specific verification. The formal functional design,
technical design and research report are separate academic deliverables.
