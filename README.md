# Assessor Assignment — Proof of Concept


### Quick Start (Windows)

Ensure Git, the stable .NET 10 SDK and Docker Desktop
are installed. Start Docker Desktop before running setup.

Clone the repository and execute:

```powershell
.\setup.ps1
```

The setup script automatically generates local development
credentials, starts the messaging infrastructure, restores
dependencies, builds the solution and runs automated tests.

No Azure subscription or shared credentials are required.

Existing local configuration is preserved on subsequent runs.

Run the simulated publishers from the same PowerShell session:

```powershell
dotnet run --project mocks/StudentPublisher
dotnet run --project mocks/AssessorPublisher
```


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

The technical foundation and simulated source applications
are operational. Development of the central application
has not yet started.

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
| Central application database | Planned |
| Central application backend | Planned |
| Central application frontend | Planned |
| Continuous Delivery | Planned |

## Architecture

The proof of concept follows an event-driven architecture.

```mermaid
flowchart TD
    SP[StudentPublisher]
    AP[AssessorPublisher]
    SB[Azure Service Bus]
    POC[Central Assessor Assignment Application]
    AC[AssessmentConsumer]

    SP -->|Student and assessment events| SB
    AP -->|Assessor and qualification events| SB
    SB -->|External source data| POC
    POC -->|Assignment state changes| SB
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

The dataset includes regular assessments, resits,
withdrawn students, expired qualifications, inactive
qualifications and uncertified assessors.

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

### Publish Synthetic Source Data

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

Central application message processing is not yet
implemented.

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

The latest verified local test run contains:

| Test category | Tests |
|---|---:|
| Message contract tests | 7 |
| Synthetic dataset integrity tests | 13 |
| Total | 20 |

All twenty tests passed during the latest verified
local execution.

These tests currently validate technical behaviour
and dataset integrity, rather than the functional
acceptance criteria of the central application.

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
- [ ] Implement central application database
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
