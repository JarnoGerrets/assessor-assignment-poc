# Assessor Assignment — Proof of Concept

The central .NET 10 API owns assessor assignments, history, revisions, audit and the transactional outbox. The two mock systems own external facts. The browser uses the central API. All example data is synthetic.

[D06 · Follow an assignment through the local Service Bus](docs/demo/exchange.md) shows confirmation, rejection, missing feedback, controlled retry and automatic termination. Run the two-pass check or follow the steps in the browser.

```mermaid
flowchart LR
    UI[Browser] -->|HTTP| API[Central API]
    API -->|SignalR change hints by domain| UI
    API -->|Scoped HTTP| S[StudentPublisher]
    API -->|Scoped HTTP| A[AssessorPublisher]
    S -->|student-events| L[Central listeners]
    A -->|assessor-events| L
    L -->|Recheck via HTTP| S
    L -->|Recheck via HTTP| A
    L --> W[Assignment writer]
    API --> W
    W -->|One transaction per change| D[(MariaDB assignments, revisions, audit, outbox)]
    D -->|Committed outbox| P[AssignmentPublisher]
    P --> T[assignment-events]
    T --> C[AssessmentConsumer]
    C --> F[assignment-feedback]
    F -->|FeedbackListener| D
```

With `SERVICE_BUS_CONNECTION_STRING` configured, the [assignment publisher](docs/assignment-publisher.md) automatically sends committed changes, including existing pending rows, on startup and during use. The [feedback listener](docs/assignment-feedback.md) records consumer replies in MariaDB. Local assignments stay saved through publication failures, rejection and silence. Start `dotnet run --project .\mocks\AssessmentConsumer` with the same broker in another window and open `/api/state` on its listening address to check receipt.

Check `GET /api/participations/{id}/transfer` with the demo user header. The observation window starts at publication and defaults to 60 seconds. Set `$env:AssignmentFeedback__TimeoutSeconds = '15'` before starting the API for a shorter experiment. When `retryAllowed` is true, the [retry endpoint](docs/assignment-feedback.md#controlled-retry) reuses the saved event and revision. The extended UI belongs to #39.

[Phase 5](docs/phase-5.md) moves the original four operational tables to MariaDB 11.4 with InnoDB. Independent participations can commit concurrently. See the [SQLite cutover](docs/phase-5.md#controlled-cutover) before starting with existing data.

[Phase 4](docs/phase-4.md) adds live updates to the existing screens. Open the same assessment session in two Technology windows to see changes. The browser rereads authorized data over HTTP after a relevant signal, reconnect or return to a tab. [Session filtering](docs/phase-4.md#external-changes) keeps unrelated rosters and the overview idle on student name changes. Local writes stay live without Service Bus. External notifications require both publishers and the listeners to use the same broker.

[Phase 3](docs/phase-3.md) explains processing, migration safety, test evidence and the remaining integration work. See the [HTTP source contracts](docs/source-apis.md), [central routes](docs/http-api.md) and [first assignment walkthrough](docs/demo/first-run.md).

## Start from PowerShell

Run `.\setup.ps1` once with Docker Desktop running. This prepares both database services, starts the existing emulator and builds and tests the project. Later, use `docker compose -f infrastructure/docker-compose.yml up -d --wait` to restart the development services. For HTTP only you can start just `mariadb` by appending its name to that command. No local MariaDB installation is required.

Use three windows at the repository root. Start the sources first. **Choose the messaging mode before starting any process.** For HTTP only, run the following in each window.

```powershell
Remove-Item Env:SERVICE_BUS_CONNECTION_STRING -ErrorAction SilentlyContinue
```

For events, follow the [emulator instructions](docs/service-bus-setup.md). Set the emulator connection in **all three** windows.

```powershell
$env:SERVICE_BUS_CONNECTION_STRING = 'Endpoint=sb://localhost;SharedAccessKeyName=RootManageSharedAccessKey;SharedAccessKey=SAS_KEY_VALUE;UseDevelopmentEmulator=true;'
```

Window 1 runs the student source.

```powershell
dotnet run --project .\mocks\StudentPublisher -- serve
```

Window 2 runs the assessor source.

```powershell
dotnet run --project .\mocks\AssessorPublisher -- serve
```

Window 3 loads the ignored local configuration. Development applies EF migrations to the selected MariaDB schema. The named volume retains existing data.

```powershell
Invoke-RestMethod http://127.0.0.1:5181/health
Invoke-RestMethod http://127.0.0.1:5182/health
. .\infrastructure\database.ps1
dotnet run --project .\src\AssessorAssignment.Api --launch-profile http
```

Open [the application](http://localhost:5140/) and select Demo Technology. To restart the API on the same database, repeat only the last command in window 3. No initial publication is required. With messaging enabled, try the [targeted mutations](docs/demo/mutations.md) from a fourth shell. Without messaging, reads and manual commands function, outbox entries remain pending and automatic revalidation is offline.

Set `$env:Demo__ReferenceDate = '2026-12-14'` in the API window before starting to see the standard dataset's December and January sessions on the dashboard at a later demo. See the [dashboard guide](docs/demo/dashboard.md#set-a-reference-date-for-a-live-demo) for the other configuration sources and how to restore live dates.

## Development setup

This guide describes how to configure the local development
environment on a Windows machine from scratch.

### 1. Prerequisites

The following software must be installed:

| Software | Required version |
|---|---|
| Windows | Supported Windows 10 or Windows 11 |
| PowerShell | 5.1 or later |
| Git | Latest stable |
| .NET SDK | 10.0 LTS (stable) |
| WSL | WSL 2 |
| Docker Desktop | Latest stable |
| Docker Compose | Included with Docker Desktop |

No Azure subscription, separate SQL Server installation,
or shared development credentials are required.

### 2. Install Required Software

Skip any software that is already installed.

#### Git

```powershell
winget install --id Git.Git --exact
```

#### .NET 10 SDK

```powershell
winget install --id Microsoft.DotNet.SDK.10 --exact
```

#### Windows Subsystem for Linux (WSL)

Open PowerShell as Administrator:

```powershell
wsl --install --no-distribution
```

Restart Windows if requested.

After restarting, update WSL:

```powershell
wsl --update
```

#### Docker Desktop

```powershell
winget install --id Docker.DockerDesktop --exact
```

After installation:

- Launch Docker Desktop.
- Accept the applicable licence terms.
- Ensure the WSL 2 backend is enabled.
- Ensure Docker is using Linux containers.

Docker Desktop must be running before executing the
automated development setup.

### 3. Verify Prerequisites

Open a new PowerShell window:

```powershell
git --version
dotnet --list-sdks
wsl --version
docker --version
docker compose version
docker run --rm hello-world
```

All commands should execute successfully.

If a newly installed command is not recognised, close
and reopen PowerShell.

### 4. Clone the Repository

Navigate to your preferred development directory:

```powershell
git clone https://github.com/JarnoGerrets/assessor-assignment-poc.git
cd assessor-assignment-poc
```

### 5. Automated Development Setup

Execute the setup script from the repository root:

```powershell
.\setup.ps1
```

If PowerShell prevents script execution, run:

```powershell
Unblock-File .\setup.ps1
Set-ExecutionPolicy -Scope Process -ExecutionPolicy RemoteSigned
.\setup.ps1
```

The automated setup performs the following operations:

- Validates the required development tools.
- Generates local development credentials when required.
- Creates the local environment configuration.
- Preserves existing local credentials.
- Starts MariaDB development and test containers on loopback ports 3315 and 3316, plus the emulator and SQL Server.
- Verifies database and service bus readiness.
- Configures the local emulator connection string.
- Restores NuGet dependencies.
- Builds the .NET solution.
- Executes automated tests.

The environment is ready when the script reports:

```
Development environment ready.
```

### 6. Verify messaging

Run the three hosts as described above. Use [the isolated broker test](docs/service-bus-setup.md) for a full fixture replay. Stop only your own processes with Ctrl+C. See the emulator guide before shutting down a shared development environment.

Official installation documentation:

- [Git](https://git-scm.com/downloads)
- [.NET 10 SDK](https://dotnet.microsoft.com/download/dotnet/10.0)
- [WSL](https://learn.microsoft.com/windows/wsl/install)
- [Docker Desktop](https://docs.docker.com/desktop/setup/install/windows-install/)

## Overview

This project explores how assessor assignments can be
centrally registered, managed and distributed across an
educational application landscape using event-driven
integration.

The proof of concept focuses on establishing a central
source of truth for the relationship between students,
assessors and individual assessment participations.

## Project Objectives

- Centralised registration of assessor assignments.
- Individual and bulk assessor assignment.
- Assessment-specific assessor eligibility validation.
- Assignment replacement and termination.
- Historical traceability of assignment changes.
- Event-driven communication with external systems.
- Domain-based data access.

## Technology Stack

| Technology | Purpose |
|---|---|
| C# / .NET 10 LTS | Application development |
| MariaDB 11.4 / EF Core 10 | Assignment history, audit, revisions and outbox |
| ASP.NET Core | Web applications and APIs |
| SignalR | Domain-scoped screen updates with a locally pinned JavaScript client |
| Azure Service Bus Emulator | Asynchronous messaging |
| Microsoft SQL Server 2022 | Service bus internal storage |
| Docker | Local infrastructure |
| Docker Compose | Container orchestration |
| xUnit | Automated testing |
| GitHub Actions | Continuous Integration |
| JSON | Message serialisation |

## Repository Structure

```text
assessor-assignment-poc/
├── .github/
│   └── workflows/
├── docs/
├── infrastructure/
│   └── servicebus/
├── mocks/
│   ├── SimulationData/
│   ├── StudentPublisher/
│   ├── AssessorPublisher/
│   └── AssessmentConsumer/
├── src/
│   ├── AssessorAssignment.Api/
│   ├── AssessorAssignment.Contracts/
│   ├── AssessorAssignment.Domain/
│   └── AssessorAssignment.Infrastructure/
├── tests/
│   ├── AssessorAssignment.Tests/
│   └── frontend/
├── tools/
├── AssessorAssignment.sln
├── global.json
└── README.md
```

## Synthetic Dataset

The simulated source applications use a deterministic
dataset containing exclusively synthetic information.

| Entity | Quantity |
|---|---:|
| Educational domains | 5 |
| Students | 250 |
| Assessors | 25 |
| Assessments | 15 |
| Assessment sessions | 30 |
| Assessment participations | 600 |
| Assessor qualifications | 75 |
| Total source events | 1,000 |

The dataset includes mixed regular/resit sessions, cross-domain participation, a completed session, withdrawn students, unqualified assessors and uncertified assessors.

## Messaging Infrastructure

| Topic | Subscription |
|---|---|
| student-events | assignment-service |
| assessor-events | assignment-service |
| assignment-events | assessment-consumer |
| assignment-feedback | assignment-service |

All applications exchange messages through shared,
versioned JSON message contracts.

The message contracts are provisional and have not yet
been validated against production OOAPI schemas.

## Automated Testing

Run the .NET suite, frontend tests and central HTTP example checks from the repository root.
The source integration tests start two local Kestrel servers on dynamic loopback ports.
Node.js 24 and Python 3 are needed for the frontend and example checks respectively.

```powershell
. .\infrastructure\database.ps1
docker compose -f infrastructure/docker-compose.mariadb-test.yml up -d --wait
dotnet build -c Release
dotnet test -c Release --no-build
python tools/validate_phase2.py
node --test tests/frontend/*.test.mjs
.\tools\Validate-HttpContract.ps1
```

See the [isolated Service Bus run](docs/service-bus-setup.md) for automatic publication, duplicate delivery, load and outage checks. See [phase 5](docs/phase-5.md) for controlled concurrency, migration, restart and performance checks. See [phase 4 reproduction](docs/phase-4.md#reproduction) for the real three-context Chromium test and browser dependency.

## Development Workflow

The main branch is protected.

Development takes place through dedicated branches,
pull requests and code reviews.

Typical branch naming conventions:

- feature/
- fix/
- infra/
- chore/
- docs/
- test/
- refactor/

GitHub Actions validates the solution, executes
automated tests and validates Docker Compose
configuration.

## Technical Documentation

- [MariaDB, concurrency and SQLite cutover](docs/phase-5.md)
- [Frontend foundation and isolated preview (POC-03)](docs/frontend.md)
- [S01 dashboard, drill-downs, screenshots and live bulk test (POC-31)](docs/demo/dashboard.md)
- [Service Bus Setup Guide](docs/service-bus-setup.md)
- [Shared Message Contracts](docs/message-contracts.md)
- [Synthetic Demonstration Dataset](docs/synthetic-dataset.md)

## Development Roadmap

- [x] Establish repository and development environment
- [x] Configure Continuous Integration
- [x] Establish local messaging infrastructure
- [x] Validate end-to-end messaging
- [x] Define shared message contracts
- [x] Generate deterministic synthetic data
- [x] Implement simulated source applications
- [ ] Complete the simulated receiving application
- [x] Implement runtime source mutations
- [x] Separate HTTP source ownership and event-driven revalidation
- [x] Implement central application database
- [ ] Implement central application backend
- [ ] Implement central application frontend
- [x] Implement functional and integration tests for the assignment and revalidation workflows
- [ ] Configure Continuous Delivery
- [ ] Validate the proof of concept

## Security and Privacy

All data used in this repository is synthetic.

Do not commit:

- Real student or employee information.
- Production credentials or connection strings.
- Organisation-specific infrastructure details.
- Confidential research or design documentation.
- Local environment files.

This repository is intended exclusively for educational,
research, development and demonstration purposes.

## Disclaimer

This project is a proof of concept and is not intended
for production use.

Successful operation within the simulated environment
does not establish production compatibility, security,
scalability or full functional compliance.
