# Assessor Assignment — Proof of Concept

The Assessor Assignment Proof of Concept supports the assignment of assessors to students participating in scheduled assessments and submission-based assessments.

The application allows educational staff to manage assignments, correct existing assignments, replace assessors, terminate assignments and monitor the exchange of assignment information with external systems.

The proof of concept uses synthetic data and simulated external applications.

[Choose a demonstration and check its evidence](docs/demo/README.md) · [Local setup](#development-setup) · [Verification record](docs/demo/verification.md)

## Implemented functionality

| Capability | Description |
|---|---|
| Dashboard | Assignment progress, upcoming assessments and attention indicators |
| Assessment sessions | Search, filtering and assignment readiness |
| Participants | Enrollment status, current assignments and eligibility |
| Assignment management | Creation, correction, replacement and termination |
| Bulk processing | Manual distribution, automatic distribution and partial recovery |
| Assignment history | Historical relationships, revisions and audit records |
| Assessor overview | Qualified assessors and active assignment counts per domain |
| External integration | Event publication, processing feedback and controlled retries |
| Source revalidation | Reassessment of active assignments after relevant source changes |
| Live updates | SignalR notifications and session presence |

## System architecture

The application consists of a central .NET 10 API, a browser-based frontend, two simulated source systems and a simulated receiving application.

The central API owns the assignment lifecycle. External systems remain responsible for their respective source data.

```mermaid
flowchart LR

    UI[Browser]

    subgraph CentralApplication[Central application]
        API[ASP.NET Core API]
        HUB[SignalR Hub]
        WRITER[Assignment writer]
        LISTENERS[Source event listeners]
        PUBLISHER[Assignment publisher]
        FEEDBACK[Feedback listener]
    end

    subgraph SourceSystems[Simulated source systems]
        STUDENT[StudentPublisher]
        ASSESSOR[AssessorPublisher]
    end

    subgraph Messaging[Azure Service Bus emulator]
        SE[student-events]
        AE[assessor-events]
        ASSIGN[assignment-events]
        RESULT[assignment-feedback]
    end

    DB[(MariaDB / InnoDB)]
    CONSUMER[AssessmentConsumer]

    UI -->|HTTP| API
    API -->|Scoped HTTP| STUDENT
    API -->|Scoped HTTP| ASSESSOR

    API --> WRITER
    WRITER -->|Transactional persistence| DB
    API -->|Read assignments| DB

    STUDENT --> SE
    ASSESSOR --> AE

    SE --> LISTENERS
    AE --> LISTENERS

    LISTENERS -->|Revalidation| WRITER
    LISTENERS -->|Current facts| STUDENT
    LISTENERS -->|Current facts| ASSESSOR

    DB -->|Transactional outbox| PUBLISHER
    PUBLISHER --> ASSIGN
    ASSIGN --> CONSUMER
    CONSUMER --> RESULT
    RESULT --> FEEDBACK
    FEEDBACK --> DB

    API --> HUB
    HUB -->|Live notifications| UI
```

## Component responsibilities

| Component | Responsibility | Data ownership |
|---|---|---|
| AssessorAssignment.Api | HTTP endpoints, demo user context and live communication | Request and connection context |
| AssessorAssignment.Domain | Assignment lifecycle and eligibility rules | Domain behaviour |
| AssessorAssignment.Infrastructure | Persistence, source integration, queries and messaging | Central application storage and integration |
| AssessorAssignment.Contracts | Shared HTTP and event contracts | Message and data definitions |
| StudentPublisher | Students, educational domains, assessments, sessions and participations | Synthetic student and assessment data |
| AssessorPublisher | Assessor profiles, certification and qualifications | Synthetic assessor data |
| AssessmentConsumer | Processing assignment events and returning feedback | In-memory assignment state |
| MariaDB | Durable storage using InnoDB | Assignments, revisions, audit records, outbox messages and feedback receipts |
| SignalR | Live notifications and session presence | In-memory connection and presence information |
| Azure Service Bus emulator | Asynchronous communication between applications | Local message transport |

## Data ownership and consistency

The central application retrieves current source data through scoped HTTP requests.

Student profiles, assessment sessions, participations, assessor profiles and qualifications remain under the responsibility of the simulated source systems.

The central MariaDB database persists the following operational tables.

| Table | Purpose |
|---|---|
| Assignments | Active and historical assignment relationships |
| AssignmentRevisions | Current revision per participation |
| AssignmentAuditLogs | Recorded assignment changes, actors and reasons |
| OutboxMessages | Assignment events awaiting publication or recovery |
| FeedbackReceipts | Received processing feedback |

Each successful assignment change persists its relationship changes, revision, audit record and outgoing event within a single database transaction.

Bulk requests process individual participations independently. Successful changes remain committed when another participation fails. This is the provisional proof-of-concept decision for OB-05.

The application uses revisions to detect conflicting changes and prevent stale requests from overwriting newer assignment decisions.

## Event-driven integration

The application supports four Service Bus topics.

| Topic | Publisher | Subscriber |
|---|---|---|
| student-events | StudentPublisher | Central application |
| assessor-events | AssessorPublisher | Central application |
| assignment-events | Central application | AssessmentConsumer |
| assignment-feedback | AssessmentConsumer | Central application |

Source events trigger revalidation of affected assignments against current HTTP source data.

The transactional outbox separates local assignment persistence from external publication. Publication failures, processing failures and missing feedback do not undo a successfully committed local assignment.

The receiving application supports three processing modes.

| Mode | Behaviour |
|---|---|
| Normal | Processes the assignment and returns successful feedback |
| Failure | Rejects processing and returns SIMULATED_FAILURE |
| Silent | Processes the assignment without returning feedback |

Duplicate and outdated revisions are ignored by the receiving application.

Processing state and duplicate protection in AssessmentConsumer are held in memory and are lost when the receiving application restarts.

See the [assignment publisher](docs/assignment-publisher.md), [feedback processing](docs/assignment-feedback.md) and [Service Bus walkthrough](docs/demo/exchange.md).

## Live updates and collaboration

SignalR informs connected users about relevant changes within their authorized domain.

The browser retrieves current application data through the central HTTP API after relevant notifications, reconnection or returning to an existing tab.

Session presence allows users to see which colleagues have the same assessment session open.

Local assignment changes support live updates without Service Bus. External source notifications require the publishers and central listeners to use the same broker.

The current implementation assumes a single central API instance. Distributed SignalR scaling and shared presence storage are outside the current proof of concept.

See the [session presence walkthrough](docs/demo/presence.md).

## Operating modes

The application supports three operating modes.

| Mode | Frontend | Central API | MariaDB | HTTP sources | Service Bus | AssessmentConsumer |
|---|---|---|---|---|---|---|
| Example mode | Required | Optional | No | No | No | No |
| Live HTTP | Required | Required | Required | Required | No | No |
| Full integration | Required | Required | Required | Required | Required | Required |

### Example mode

Uses synthetic HTTP contract examples through the frontend example adapter.

Suitable for isolated frontend demonstrations, interface development and visual regression testing.

### Live HTTP

Uses the central API, MariaDB and both HTTP source applications.

Supports assignment management, eligibility validation, history, bulk processing and local live updates.

Outgoing events remain pending until messaging is enabled. Automatic revalidation through incoming source events is unavailable in this mode.

### Full integration

Extends the live HTTP configuration with the Azure Service Bus emulator and AssessmentConsumer.

Supports asynchronous assignment publication, processing feedback, controlled recovery and event-driven source revalidation.

See the [complete integration walkthrough](docs/demo/exchange.md).

Set `$env:Demo__ReferenceDate = '2026-12-14'` in the API window before starting to see the standard dataset's December and January sessions on the dashboard at a later demo. See the [dashboard guide](docs/demo/dashboard.md#set-a-reference-date-for-a-live-demo) for the other configuration sources and how to restore live dates.

## Container setup

See the [container guide](docs/containers.md) to build the four application images, run the example frontend, or start the live chain with local or external infrastructure.
See the [hosting guide](docs/hosting.md) for staging configuration, database migration, Service Bus identity and operational checks.
See the [deployment guide](docs/deployment.md) to build a versioned release and rehearse two isolated deployments.

## Development setup

The following instructions describe how to run the proof of concept locally on Windows.

All commands assume PowerShell and the repository root as the working directory unless stated otherwise.

### Prerequisites

| Software | Requirement | Purpose |
|---|---|---|
| Git | Stable release | Repository management |
| PowerShell | 5.1 or later | Local setup and development commands |
| .NET SDK | 10.0 stable | Building and running the solution |
| Docker Desktop | Linux containers | MariaDB and Service Bus infrastructure |
| Docker Compose | Included with Docker Desktop | Container orchestration |
| Python | 3.11 or later | Frontend preview and validation scripts |
| Node.js | Required for frontend tests | JavaScript tests and browser validation |

The frontend uses native JavaScript modules, HTML and CSS. Application startup requires no npm installation or frontend build. Some browser checks install Playwright Core separately.

The local environment does not require an Azure subscription or a separate MariaDB installation.

Installation resources:

- [Git](https://git-scm.com/downloads)
- [.NET 10 SDK](https://dotnet.microsoft.com/download/dotnet/10.0)
- [WSL](https://learn.microsoft.com/windows/wsl/install)
- [Docker Desktop](https://docs.docker.com/desktop/setup/install/windows-install/)
- [Python](https://www.python.org/downloads/)
- [Node.js](https://nodejs.org/)

### Verify prerequisites

Start Docker Desktop and verify the installed tools.

```powershell
git --version
dotnet --version
docker --version
docker compose version
docker info
python --version
node --version
```

The setup script requires a stable .NET 10 SDK. On Windows, use Docker Desktop with Linux containers. Example mode only requires the repository, Python and a browser.

### Clone the repository

```powershell
git clone https://github.com/JarnoGerrets/assessor-assignment-poc.git
Set-Location assessor-assignment-poc
```

### Initial environment setup

Run the setup script once before starting the live application or executing database-backed tests.

```powershell
.\setup.ps1
```

The script performs the following operations.

- Validates Git, Docker, Docker Compose and the .NET SDK.
- Requests acceptance of the applicable emulator and SQL Server licence terms when creating the local configuration.
- Generates local development credentials when required.
- Preserves existing local credentials.
- Creates the ignored `infrastructure/.env` configuration.
- Starts the development and test MariaDB services.
- Starts the Service Bus emulator and its supporting SQL Server instance.
- Verifies infrastructure availability.
- Configures the emulator connection for the current PowerShell process.
- Restores dependencies.
- Builds the solution in Release configuration.
- Executes the .NET test suite.

The setup script does not automatically start the application hosts.

### Local configuration

The following files support local configuration.

| File | Purpose |
|---|---|
| `infrastructure/.env` | Generated local credentials and infrastructure settings |
| `infrastructure/database.ps1` | Loads database configuration into the current PowerShell process |
| `infrastructure/docker-compose.yml` | Development database and messaging infrastructure |
| `infrastructure/docker-compose.mariadb-test.yml` | Isolated MariaDB test infrastructure |

Never commit local credentials or generated environment files.

Environment variables are scoped to the current PowerShell process. Load the required configuration again when opening a new terminal.

### Default local addresses

| Component | Address |
|---|---|
| Frontend preview | http://127.0.0.1:8765 |
| Central API and frontend | http://localhost:5140 |
| StudentPublisher | http://127.0.0.1:5181 |
| AssessorPublisher | http://127.0.0.1:5182 |
| AssessmentConsumer | http://localhost:5163 |
| MariaDB development | 127.0.0.1:3315 |
| MariaDB tests | 127.0.0.1:3316 |
| Service Bus emulator | localhost:5672 |
| Service Bus health endpoint | http://localhost:5300/health |

## Start from PowerShell

Choose one of the following operating modes before starting the application.

| Mode | Recommended use |
|---|---|
| Example mode | Frontend development and visual demonstrations |
| Live HTTP | Assignment management and database verification |
| Full integration | End-to-end messaging and feedback validation |

### Mode 1 — Example mode

This mode uses the standalone frontend preview and synthetic contract examples.

Only Python and a browser are required after cloning the repository.

```powershell
python tools/preview_frontend.py
```

Open the [frontend example application](http://127.0.0.1:8765/?adapter=examples).

Verify that the example-mode indicator is visible.

Changes made in example mode do not persist in the central MariaDB database.

Stop the preview using `Ctrl+C`.

### Mode 2 — Live HTTP

This mode runs the central API, both HTTP source applications and MariaDB.

Start the development database.

```powershell
docker compose -f infrastructure/docker-compose.yml up -d --wait mariadb
```

Open three PowerShell windows at the repository root.

Disable messaging in each window before starting its application.

```powershell
Remove-Item Env:SERVICE_BUS_CONNECTION_STRING -ErrorAction SilentlyContinue
```

#### Window 1 — StudentPublisher

```powershell
dotnet run --project .\mocks\StudentPublisher --no-launch-profile -- serve --urls=http://127.0.0.1:5181
```

#### Window 2 — AssessorPublisher

```powershell
dotnet run --project .\mocks\AssessorPublisher --no-launch-profile -- serve --urls=http://127.0.0.1:5182
```

#### Window 3 — Central API

Verify both HTTP sources.

```powershell
Invoke-RestMethod http://127.0.0.1:5181/health
Invoke-RestMethod http://127.0.0.1:5182/health
```

Load the local database configuration and start the API.

```powershell
. .\infrastructure\database.ps1

dotnet run --project .\src\AssessorAssignment.Api --launch-profile http
```

The central API applies database migrations during development startup. Keep the leading dot and space in the database command so that the settings stay in this terminal.

Open the [application](http://localhost:5140/) and select **Demo Technology**.

Verify that the dashboard and assessment sessions load successfully.

No initial message publication is required.

Without Service Bus, assignment changes remain stored locally and outgoing events remain pending. Automatic source-event revalidation and external processing feedback are unavailable.

### Mode 3 — Full integration

This mode enables the complete messaging chain, including source revalidation, assignment publication and processing feedback.

If switching from Live HTTP, stop the running application hosts before restarting them with messaging enabled.

Start the development infrastructure.

```powershell
docker compose -f infrastructure/docker-compose.yml up -d --wait
```

Verify the emulator.

```powershell
Invoke-RestMethod http://localhost:5300/health
```

Open four PowerShell windows at the repository root.

Set the following local emulator connection in all four windows before starting the applications.

```powershell
$env:SERVICE_BUS_CONNECTION_STRING = 'Endpoint=sb://localhost;SharedAccessKeyName=RootManageSharedAccessKey;SharedAccessKey=SAS_KEY_VALUE;UseDevelopmentEmulator=true;'
```

This connection string is intended exclusively for the local development emulator.

| Window | Application | Startup instructions |
|---|---|---|
| 1 | StudentPublisher | Use the Window 1 command from Live HTTP |
| 2 | AssessorPublisher | Use the Window 2 command from Live HTTP |
| 3 | Central API | Load the database configuration and use the Window 3 commands |
| 4 | AssessmentConsumer | Use the command below |

Keep the messaging environment variable configured in all four windows.

Start the receiving application.

```powershell
dotnet run --project .\mocks\AssessmentConsumer --launch-profile http
```

Verify the application hosts from an additional terminal.

```powershell
Invoke-RestMethod http://127.0.0.1:5181/health
Invoke-RestMethod http://127.0.0.1:5182/health
Invoke-RestMethod http://localhost:5140/health
Invoke-RestMethod http://localhost:5163/api/health
Invoke-RestMethod http://localhost:5163/api/state
```

The assignment publisher automatically processes pending outbox messages, including messages committed during earlier HTTP-only sessions.

The default feedback observation window is 60 seconds. To shorten the observation window for a controlled demonstration, set the following variable in the central API terminal before startup.

```powershell
$env:AssignmentFeedback__TimeoutSeconds = '15'
```

For reproducible messaging experiments, follow the dedicated [Service Bus setup](docs/service-bus-setup.md) and [D06 walkthrough](docs/demo/exchange.md).

### Stopping the application

Stop each application host using `Ctrl+C` in its terminal.

Stop the development containers when they are no longer required.

```powershell
docker compose -f infrastructure/docker-compose.yml stop
```

Stop the isolated test database separately.

```powershell
docker compose -f infrastructure/docker-compose.mariadb-test.yml stop
```

Stopping the containers preserves the existing database volumes.

Only stop infrastructure that is not being used by another developer or test process.

### Restarting the environment

The initial setup script does not need to be executed before every development session.

Restart the required containers and application hosts using the selected operating mode.

Reload the database configuration in every new terminal that runs the central API or database-backed tests.

```powershell
. .\infrastructure\database.ps1
```

## Troubleshooting

| Problem | Possible cause | Resolution |
|---|---|---|
| MariaDB test configuration missing | Environment variables have not been loaded | Run `. .\infrastructure\database.ps1` in the test terminal |
| Database connection refused | Required MariaDB container is stopped | Start the corresponding Docker Compose service |
| HTTP source unavailable | Publisher is stopped or listening on another port | Verify ports 5181 and 5182 and use the documented startup commands |
| Service Bus connection missing | Connection variable is absent | Configure the emulator connection before starting each host |
| Assignment remains pending | Messaging is disabled or publication is unavailable | Check the publisher and broker configuration |
| Feedback remains unconfirmed | Consumer is offline, delayed or running in Silent mode | Inspect the consumer state and feedback observation window |
| Frontend displays example data | Example adapter is active | Open the central application without `?adapter=examples` |
| Setup rejects the SDK | An unsupported SDK is selected | Verify `dotnet --version` and install a stable .NET 10 SDK |

## Technology stack

| Technology | Purpose |
|---|---|
| C# / .NET 10 | Application and domain logic |
| ASP.NET Core | Central API and simulated HTTP applications |
| Entity Framework Core 10 | Database access and migrations |
| MariaDB 11.4 / InnoDB | Transactional persistence |
| Azure Service Bus emulator | Local asynchronous messaging |
| Microsoft SQL Server 2022 | Internal storage for the Service Bus emulator |
| SignalR | Live updates and session presence |
| HTML, CSS and JavaScript | Browser-based user interface |
| JSON | HTTP and event serialization |
| Docker Compose | Local infrastructure orchestration |
| xUnit | Automated .NET testing |
| Node.js | Frontend testing and browser validation |
| Python | Frontend preview, validation and integration tooling |
| GitHub Actions | Continuous Integration |

## Repository structure

```text
assessor-assignment-poc/
├── .github/
│   └── workflows/
│       └── ci.yml
├── docs/
│   ├── demo/
│   ├── examples/
│   └── images/
├── infrastructure/
│   ├── servicebus/
│   │   └── Config.json
│   ├── database.ps1
│   ├── docker-compose.yml
│   └── docker-compose.mariadb-test.yml
├── mocks/
│   ├── SimulationData/
│   ├── StudentPublisher/
│   ├── AssessorPublisher/
│   └── AssessmentConsumer/
├── src/
│   ├── AssessorAssignment.Api/
│   │   └── wwwroot/
│   ├── AssessorAssignment.Contracts/
│   ├── AssessorAssignment.Domain/
│   └── AssessorAssignment.Infrastructure/
├── tests/
│   ├── AssessorAssignment.Tests/
│   └── frontend/
├── tools/
│   └── SqliteImport/
├── AssessorAssignment.sln
├── global.json
├── setup.ps1
└── README.md
```

The structure above highlights the principal projects and supporting directories.

### Application projects

| Project | Responsibility |
|---|---|
| [AssessorAssignment.Api](src/AssessorAssignment.Api) | HTTP endpoints, request validation, response mapping, demo user context, SignalR and frontend hosting |
| [AssessorAssignment.Domain](src/AssessorAssignment.Domain) | Assignment models, lifecycle rules and eligibility validation |
| [AssessorAssignment.Infrastructure](src/AssessorAssignment.Infrastructure) | Database persistence, queries, assignment processing, source clients and messaging |
| [AssessorAssignment.Contracts](src/AssessorAssignment.Contracts) | Shared source contracts, event envelopes and message definitions |

### Simulation projects

| Project | Responsibility |
|---|---|
| [SimulationData](mocks/SimulationData) | Deterministic synthetic source data |
| [StudentPublisher](mocks/StudentPublisher) | Student, assessment, session and participation information |
| [AssessorPublisher](mocks/AssessorPublisher) | Assessor profiles, certification and qualifications |
| [AssessmentConsumer](mocks/AssessmentConsumer) | Simulated receiving application and processing feedback |

### Supporting directories

| Directory | Contents |
|---|---|
| [docs](docs) | Technical documentation, contracts and implementation decisions |
| [docs/demo](docs/demo) | Demonstration walkthroughs and recorded results |
| [docs/examples](docs/examples) | Example HTTP contracts and synthetic responses |
| [infrastructure](infrastructure) | Local database and messaging configuration |
| [tests](tests) | Automated backend and frontend tests |
| [tools](tools) | Validation scripts, browser tooling and migration utilities |
| [.github/workflows](.github/workflows) | Continuous Integration configuration |

The SQLite import utility supports migration from earlier versions of the proof of concept. MariaDB is the current operational database.

See the [MariaDB migration documentation](docs/phase-5.md) for historical migration decisions and cutover instructions.

## Synthetic dataset

The simulated source applications use deterministic, exclusively synthetic data.

Identifiers are generated consistently to support reproducible test scenarios across application restarts.

### Dataset composition

| Entity | Quantity | Source |
|---|---:|---|
| Educational domains | 5 | StudentPublisher |
| Students | 250 | StudentPublisher |
| Assessments | 15 | StudentPublisher |
| Assessment sessions | 30 | StudentPublisher |
| Assessment participations | 600 | StudentPublisher |
| Assessors | 25 | AssessorPublisher |
| Assessor qualifications | 75 | AssessorPublisher |
| **Total source records** | **1,000** | |

### Participation characteristics

| Characteristic | Quantity |
|---|---:|
| Enrolled participations | 570 |
| Withdrawn participations | 30 |
| Enrolled resit participations | 45 |
| Completed assessment sessions | 1 |

Resit participations are included in the enrolled participation count.

The dataset includes students participating in multiple educational domains and students with multiple assessment attempts.

### Assessor eligibility

| Characteristic | Quantity |
|---|---:|
| Assessor and assessment combinations | 75 |
| Eligible combinations | 40 |
| Ineligible combinations | 35 |

An assessor must be certified and qualified for the relevant assessment.

The dataset deliberately includes certified assessors without the required qualification and qualified assessors without valid certification.

These scenarios support eligibility validation and reassessment of existing assignments.

### Dataset verification

The [dataset integrity tests](tests/AssessorAssignment.Tests/Simulation/DatasetIntegrityTests.cs) verify entity quantities, deterministic identifiers, relationships, enrollment characteristics and eligibility combinations.

Run the dataset tests independently.

```powershell
dotnet test --filter "FullyQualifiedName~DatasetIntegrityTests"
```

### Source data lifecycle

Each simulated source application exposes its current data through HTTP.

The `serve` argument starts the HTTP application. Runtime mutations affect the in-memory source state and are lost when that application restarts.

Running a publisher without arguments publishes its synthetic dataset to the configured Service Bus.

| Publisher | Events during a complete dataset publication |
|---|---:|
| StudentPublisher | 900 |
| AssessorPublisher | 100 |
| **Total** | **1,000** |

A complete dataset publication is unnecessary for normal HTTP operation.

Assignment relationships, revisions, audit records, outbox messages and feedback receipts remain stored in MariaDB independently of source application restarts.

See the [HTTP source contracts](docs/source-apis.md) and [runtime mutation walkthrough](docs/demo/mutations.md).

## Messaging infrastructure

The local development environment uses the Azure Service Bus emulator.

The messaging configuration is maintained in [Config.json](infrastructure/servicebus/Config.json).

| Topic | Subscription | Purpose |
|---|---|---|
| `student-events` | `assignment-service` | Notify the central application of student and assessment-related changes |
| `assessor-events` | `assignment-service` | Notify the central application of assessor and qualification changes |
| `assignment-events` | `assessment-consumer` | Distribute committed assignment states |
| `assignment-feedback` | `assignment-service` | Return processing results to the central application |

### Message processing

Messages use shared, versioned JSON contracts.

The central application processes relevant source changes by retrieving current information from the responsible HTTP source.

A confirmed loss of eligibility can terminate an affected assignment automatically. Inconclusive source information leaves the existing relationship unchanged until the situation can be resolved.

The configured subscriptions allow a maximum delivery count of five. Messages that cannot be processed successfully may require investigation through the dead-letter queue.

Assignment events contain participation-specific revisions. The receiving application uses these revisions to prevent duplicate or outdated messages from replacing newer state while its process remains active.

The message contracts remain provisional pending validation against production integration requirements and applicable OOAPI schemas.

### Related documentation

- [Local Service Bus configuration](docs/service-bus-setup.md)
- [HTTP source contracts](docs/source-apis.md)
- [Central HTTP API](docs/http-api.md)
- [Assignment publication](docs/assignment-publisher.md)
- [Feedback processing and recovery](docs/assignment-feedback.md)
- [End-to-end integration walkthrough](docs/demo/exchange.md)

## Testing and validation

The proof of concept uses multiple levels of testing to verify domain behaviour, API functionality, persistence, messaging and browser interaction.

Automated tests provide technical verification. Functional acceptance scenarios require additional walkthroughs using the running application.

### Test strategy

| Test category | Scope | Execution |
|---|---|---|
| Domain tests | Assignment lifecycle and eligibility rules | Automated |
| API integration tests | Endpoints, authorization, assignment processing and history | Automated |
| Database integration tests | Persistence, transactions, revisions and concurrency | Automated |
| Source integration tests | HTTP source contracts and scoped source queries | Automated |
| Messaging tests | Publication, feedback processing and recovery behaviour | Automated |
| Consumer tests | Normal, Failure and Silent processing modes | Automated |
| Dataset integrity tests | Synthetic data consistency and relationships | Automated |
| Contract tests | JSON serialization and HTTP examples | Automated |
| Frontend tests | JavaScript behaviour and client-side validation | Automated |
| Browser regression tests | Rendering, navigation and user interaction | Automated |
| End-to-end demonstrations | Complete business scenarios across running applications | Guided validation |

### Test infrastructure

Database-backed tests use an isolated MariaDB service with separate credentials and storage.

The development database and test database serve different purposes.

| Environment | Default port | Purpose |
|---|---:|---|
| Development | 3315 | Interactive application usage and demonstrations |
| Testing | 3316 | Automated database-backed tests |

The test infrastructure creates isolated database schemas for test execution.

Source integration tests start local HTTP servers using dynamically assigned loopback ports.

### Running the .NET test suite

Complete the initial environment setup before running database-backed tests.

Load the database configuration and start the isolated test database.

```powershell
. .\infrastructure\database.ps1

docker compose -f infrastructure/docker-compose.mariadb-test.yml up -d --wait
```

Restore dependencies, build the solution and execute the tests.

```powershell
dotnet restore
dotnet build AssessorAssignment.sln -c Release --no-restore
dotnet test AssessorAssignment.sln -c Release --no-build
```

### Running individual test categories

Use the fully qualified test name to execute a specific category.

#### Domain validation

```powershell
dotnet test -c Release --no-build --filter "FullyQualifiedName~Tests.Domain"
```

#### Assignment processing

```powershell
dotnet test -c Release --no-build --filter "FullyQualifiedName~Api.AssignmentTests"
```

#### Source integration

```powershell
dotnet test -c Release --no-build --filter "FullyQualifiedName~SourceIntegrationTests"
```

#### AssessmentConsumer behaviour

```powershell
dotnet test -c Release --no-build --filter "FullyQualifiedName~ConsumerStateTests"
```

#### Synthetic dataset integrity

```powershell
dotnet test -c Release --no-build --filter "FullyQualifiedName~DatasetIntegrityTests"
```

### HTTP contract validation

The repository contains example HTTP requests and responses that document the expected API behaviour.

Run the contract validation script from the repository root.

```powershell
.\tools\Validate-HttpContract.ps1
```

The script performs two checks.

- Python validation of HTTP example consistency.
- Typed .NET validation of the example contracts.

The Python validation can also be executed independently.

```powershell
python tools/check_http_examples.py
```

See the [HTTP API documentation](docs/http-api.md) and [contract examples](docs/examples).

### Frontend tests

The frontend test suite uses the built-in Node.js test runner.

Use Node.js 24 to match the Continuous Integration environment.

```powershell
node --test tests/frontend/*.test.mjs
```

These tests verify JavaScript behaviour without requiring a running browser, central API or database.

### HTTP integration validation

The HTTP integration script verifies the assignment lifecycle using running HTTP source applications and an isolated database.

Build the solution in Release configuration and load the test database configuration before execution.

```powershell
. .\infrastructure\database.ps1

docker compose -f infrastructure/docker-compose.mariadb-test.yml up -d --wait

dotnet build AssessorAssignment.sln -c Release

python tools/validate_phase2.py
```

The validation includes assignment persistence, history, audit records, revision handling, transactional outbox behaviour and domain isolation.

To include an isolated database restart, use the following command when no other tests are using the test database.

```powershell
python tools/validate_phase2.py --restart-test-database
```

### Browser regression testing

Browser regression scripts verify functionality that requires an actual browser, including rendering, navigation, keyboard interaction, selection behaviour and result presentation.

Install the locked Playwright Core dependency and its Chromium build from the repository root.

```powershell
npm.cmd ci --prefix tools --ignore-scripts --no-audit --no-fund
npm.cmd run browser:install --prefix tools
```

Run the shared test runner.

```powershell
python tools/run_browser_tests.py
```

The runner starts an isolated preview and runs all four browser suites and the negative controls. The frontend suite includes the combined navigation and targeted transfer check by default. See the [browser test guide](docs/browser-tests.md) for Linux installation, individual suites and failure diagnostics.

### Live browser and messaging validation

Live browser validation requires additional infrastructure, isolated test data and the appropriate messaging configuration.

Follow the dedicated reproduction instructions before executing these scenarios.

| Scenario | Documentation |
|---|---|
| Live updates and reconnect behaviour | [Phase 4 reproduction](docs/phase-4.md#reproduction) |
| Dashboard and live assignment progress | [Dashboard validation](docs/demo/dashboard.md) |
| Source mutations and automatic revalidation | [Source mutation walkthrough](docs/demo/mutations.md) |
| Assignment exchange and processing feedback | [Service Bus walkthrough](docs/demo/exchange.md) |
| Session presence | [Presence walkthrough](docs/demo/presence.md) |
| Database concurrency and migration | [Phase 5 validation](docs/phase-5.md) |
| Transfer issues and targeted recovery | [Transfer issue walkthrough](docs/demo/transfer-issues.md) |

Use isolated infrastructure for repeatable messaging experiments. Existing messages, pending outbox entries and previously stored assignments can influence the results.

## Continuous Integration

The repository uses [GitHub Actions](.github/workflows/ci.yml) to validate changes.

The workflow runs on pushes to `main`, pull requests targeting the configured branches and manual workflow dispatches.

### Build and test

The `Build and test` job runs on Ubuntu and performs the following operations.

1. Check out the repository.
2. Install the .NET 10 SDK.
3. Restore dependencies.
4. Build the solution in Release configuration.
5. Generate isolated test database credentials.
6. Start the MariaDB test service.
7. Execute the complete .NET test suite.
8. Validate the assignment lifecycle using live HTTP sources and a database restart.
9. Validate HTTP contract examples.
10. Install Node.js 24.
11. Execute the frontend test suite.

### Infrastructure validation

The `Validate infrastructure` job validates the development Docker Compose configuration using temporary credentials.

This verifies the Compose configuration. Full Service Bus integration is covered separately through local integration scenarios.

### Browser regression tests

The `Browser regression tests` job runs the shared preview runner in a pinned Ubuntu 24.04 Playwright image. On failure it uploads browser logs and available screenshots as workflow artifacts.

### Validation coverage

| Validation | Local execution | GitHub Actions |
|---|---|---|
| Release build | Yes | Yes |
| .NET tests | Yes | Yes |
| Isolated MariaDB tests | Yes | Yes |
| HTTP integration validation | Yes | Yes |
| HTTP contract examples | Yes | Yes |
| Frontend unit tests | Yes | Yes |
| Docker Compose configuration | Yes | Yes |
| Chromium browser regression tests | Yes | Yes |
| End-to-end Service Bus demonstration | Yes | No |
| Guided functional acceptance scenarios | Yes | No |

The current workflow provides Continuous Integration. Automated deployment is outside the implemented workflow. To repeat the CI database restart check, reserve the isolated test database for this run.

## Development workflow

Development takes place through dedicated branches and pull requests.

### Branch naming

| Prefix | Purpose |
|---|---|
| `feature/` | Functional changes |
| `fix/` | Defect corrections |
| `test/` | Additional test coverage |
| `docs/` | Documentation improvements |
| `refactor/` | Structural improvements |
| `infra/` | Infrastructure changes |
| `chore/` | Maintenance tasks |

### Recommended contribution process

1. Select the corresponding GitHub issue.
2. Create a dedicated branch from the current `main` branch.
3. Implement the change and its associated tests.
4. Update affected documentation.
5. Execute the relevant local validation.
6. Commit and push the changes.
7. Create a pull request referencing the issue.
8. Verify the Continuous Integration results.
9. Complete peer review and resolve outstanding feedback.
10. Merge the approved changes into `main`.

Draft pull requests can be used when implementation is available but additional validation or documentation is still required.

## Technical documentation

- [Demonstration routes D01–D07 and FO coverage](docs/demo/README.md)
- [Verification record and outstanding checks](docs/demo/verification.md)
- [HTTP contract and authorization rules](docs/http-api.md)
- [Source HTTP APIs](docs/source-apis.md)

- [MariaDB, concurrency and SQLite cutover](docs/phase-5.md)
- [Frontend foundation and isolated preview (POC-03)](docs/frontend.md)
- [S01 dashboard, drill-downs, screenshots and live bulk test (POC-31)](docs/demo/dashboard.md)
- [Service Bus Setup Guide](docs/service-bus-setup.md)
- [Shared Message Contracts](docs/message-contracts.md)
- [Synthetic Demonstration Dataset](docs/synthetic-dataset.md)


## Development Roadmap

### Completed

- [x] Establish repository and development environment
- [x] Configure Continuous Integration
- [x] Establish local Service Bus messaging infrastructure
- [x] Define shared HTTP and messaging contracts
- [x] Generate deterministic synthetic data
- [x] Implement simulated student and assessor source applications
- [x] Implement the simulated AssessmentConsumer with Normal, Failure and Silent modes
- [x] Implement runtime source mutations
- [x] Separate HTTP source ownership and event-driven revalidation
- [x] Implement MariaDB persistence with InnoDB
- [x] Implement the central assignment API
- [x] Implement assignment creation, replacement, correction and termination
- [x] Implement partial bulk processing and controlled recovery
- [x] Implement assignment history, audit logging and revision tracking
- [x] Implement transactional outbox publication and feedback processing
- [x] Implement the browser-based frontend
- [x] Implement dashboard and assessor overview
- [x] Implement SignalR live updates and session presence
- [x] Implement automated functional and integration tests
- [x] Demonstrate the local end-to-end Service Bus exchange
- [x] Simplify assignment navigation through assessment sessions
- [x] Provide targeted filtering and recovery of transfer issues

### Remaining validation and improvements

- [ ] Complete the joint management and bulk walkthrough (#35)
- [ ] Compare the implemented screens with the HTML prototype and functional design (#46)
- [ ] Finish outstanding reproducibility checks in the [verification record](docs/demo/verification.md) (#97)
- [ ] Complete the remaining usability and regression improvements
- [ ] Validate the proof of concept against the functional acceptance criteria

### Future work

- [ ] Configure Continuous Delivery
- [ ] Evaluate production deployment requirements

## Scope and limitations

- The API maps five fictional users to domains by default. Start the API with `--Demo:TechnologyColleagues=true` to add two fictional Technology colleagues for the [presence demonstration](docs/demo/presence.md). A demo header selects an identity. It provides no proof of identity.
- Use one central API instance. Presence and connections are held in memory. Refresh the authorized data after reconnecting.
- Each source host resets its in-memory changes on restart. MariaDB retains committed assignments and history. Restarting AssessmentConsumer clears its revision tracking, counters and duplicate protection.
- OB-04 and OB-05 remain provisional. Review the [HTTP contract](docs/http-api.md) before interpreting completed-session eligibility or partial bulk results.
- The synthetic calendar uses fixed dates. The upcoming list can be empty after the last scheduled moment. Record the reference date and Europe/Amsterdam time zone when comparing screenshots.

## Security and privacy

Use only synthetic participant and assessor data in demonstrations. Keep stakeholder feedback outside the public repository.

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
