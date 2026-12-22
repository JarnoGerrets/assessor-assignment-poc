# Assessor Assignment — Proof of Concept

## Getting Started

### Run the application without broker or import

With the .NET 10 SDK, open two PowerShell windows at the repository root.
Run one command in each. These read-only modes work without Docker, SQLite,
Service Bus or the full setup script.

```powershell
dotnet run --project .\mocks\StudentPublisher -- serve
dotnet run --project .\mocks\AssessorPublisher -- serve
```

Check `/health` and `/openapi/v1.json` on `http://127.0.0.1:5181` (student)
and `http://127.0.0.1:5182` (assessor). Without `serve`, the existing
commands publish events to the configured broker.

Start the central application in a third PowerShell window using a fresh SQLite file.
Keep this shell and connection string for restarts.

```powershell
$db = Join-Path $env:TEMP ("assignment-" + [guid]::NewGuid() + ".db")
$env:ConnectionStrings__DefaultConnection = "Data Source=$db;Foreign Keys=True"
dotnet run --project .\src\AssessorAssignment.Api --launch-profile http -- --SERVICE_BUS_CONNECTION_STRING=
```

Open [the application](http://localhost:5140/). The central API reads and validates
against the two HTTP sources on demand. See the [phase 2 guide](docs/phase-2.md)
for ownership, migration safety, test results and limitations, and the
[source HTTP guide](docs/source-apis.md) for configuration and bulk contracts.

### Optional messaging setup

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
- Starts the Docker infrastructure.
- Verifies service bus readiness.
- Configures the local emulator connection string.
- Restores NuGet dependencies.
- Builds the .NET solution.
- Executes automated tests.

The environment is ready when the script reports:

```
Development environment ready.
```

### 6. Publish Synthetic Source Data

Execute the following commands from the same PowerShell
session used to run the setup script:

```powershell
dotnet run --project mocks/StudentPublisher
dotnet run --project mocks/AssessorPublisher
```

Expected publication results:

| Publisher | Events |
|---|---:|
| StudentPublisher | 900 |
| AssessorPublisher | 100 |
| Total | 1,000 |

### 7. Stop the Development Environment

To stop the local infrastructure:

```powershell
docker compose -f infrastructure/docker-compose.yml stop
```

To start the environment again, execute the setup script.

### 8. Troubleshooting and Documentation

- [Service Bus Setup Guide](docs/service-bus-setup.md)
- [Shared Message Contracts](docs/message-contracts.md)
- [Synthetic Demonstration Dataset](docs/synthetic-dataset.md)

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

## Current Development Status

The source servers and central assignment workflow are operational.
The legacy import path remains available through phase 2.

| Component | Status |
|---|---|
| Repository and branch protection | Configured |
| Continuous Integration | Operational |
| .NET solution structure | Established |
| Azure Service Bus Emulator | Operational |
| Docker Compose infrastructure | Operational |
| Shared message contracts | Implemented |
| Synthetic demonstration dataset | Implemented |
| StudentPublisher | Operational |
| AssessorPublisher | Operational |
| AssessmentConsumer | In development |
| Processing feedback infrastructure | Configured |
| Central application database | SQLite with EF migrations |
| Central application backend | HTTP sources and transactional assignment writes |
| Central application frontend | In development |
| Continuous Delivery | Planned |

## Architecture

Assignment decisions use live HTTP reads. The existing message paths are
shown separately, including the intended delivery and feedback flow.

```mermaid
flowchart TD
    SP[StudentPublisher]
    AP[AssessorPublisher]
    SB[Azure Service Bus]
    POC[Central Assessor Assignment Application]
    AC[AssessmentConsumer]

    POC -->|Scoped HTTP requests| SP
    POC -->|Scoped HTTP requests| AP
    SP -.->|Student and assessment events| SB
    AP -.->|Assessor and qualification events| SB
    SB -.->|Optional legacy import| POC
    POC -.->|Assignment outbox| SB
    SB -->|Assignment events| AC
    AC -->|Processing feedback| SB
    SB -->|Processing results| POC
```

The central application is responsible for assessor
assignments. Student, assessor, assessment and qualification
data remain externally managed.

The simulated applications exist solely to support
development, integration testing and demonstration.

## Technology Stack

| Technology | Purpose |
|---|---|
| C# / .NET 10 LTS | Application development |
| ASP.NET Core | Web applications and APIs |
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
│   └── AssessorAssignment.Tests/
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

## Getting Started

### Prerequisites

- Git
- Stable .NET 10 SDK
- Docker Desktop
- Docker Compose

### Build and Test

From the repository root:

```powershell
dotnet restore
dotnet build --configuration Release
dotnet test --configuration Release --no-build
```

### Start Local Infrastructure

```powershell
cd infrastructure
Copy-Item .env.example .env
```

Configure the local environment file with the required
development settings before starting the containers.

```powershell
docker compose up -d
docker compose ps
```

Verify service bus readiness:

```powershell
Invoke-WebRequest http://localhost:5300/health
```

The health endpoint should return HTTP 200.

### Publish Synthetic Source Data for Legacy Import Tests

Return to the repository root and configure the local
emulator connection string as described in the
Service Bus Setup Guide.

Run both simulated source applications:

```powershell
dotnet run --project mocks/StudentPublisher
dotnet run --project mocks/AssessorPublisher
```

The publishers generate 900 student and assessment
events and 100 assessor and qualification events.

Student and assessor source ingestion are implemented. Initialise the SQLite database
before starting the listeners; see [Student listener](docs/student-listener.md) and
[Assessor listener and isolated validation](docs/assessor-listener.md).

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
dotnet test --configuration Release
python tools/validate_phase2.py
node --test tests/frontend/*.test.mjs
.\tools\Validate-HttpContract.ps1
```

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

- [Frontend foundation and isolated preview (POC-03)](docs/frontend.md)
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
- [ ] Implement runtime source mutations
- [ ] Finalise technical architecture
- [x] Implement central application database
- [ ] Implement central application backend
- [ ] Implement central application frontend
- [ ] Implement functional and integration tests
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
