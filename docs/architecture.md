# Architecture

The central application manages assessor assignments for assessment participations. It combines current facts from two domain-scoped HTTP sources with assignment state in MariaDB. Source events prompt checks against current HTTP facts. Assignment state and processing feedback travel through Service Bus. The browser reads the central API and uses SignalR hints to decide when to read again.

## System context and data ownership

```mermaid
flowchart TD
    Employee["Browser"] <-->|"HTTP and SignalR"| Central["Central API"]
    Central <-->|"Scoped HTTP"| Students["StudentPublisher"]
    Central <-->|"Scoped HTTP"| Assessors["AssessorPublisher"]
    Central <-->|"Reads and writes"| DB[("MariaDB")]
    Students -->|"Source events"| Bus["Service Bus"]
    Assessors -->|"Source events"| Bus
    Bus -->|"Source events and feedback"| Central
    Central -->|"Assignment events"| Bus
    Bus -->|"Assignment events"| Consumer["AssessmentConsumer"]
    Consumer -->|"Feedback"| Bus
```

| Owner | Authoritative data and responsibilities |
| --- | --- |
| `StudentPublisher` | Serves domains, students, assessments, assessment sessions and enrolment for individual participations. A participation represents one assessment attempt, so a resit has its own identity. |
| `AssessorPublisher` | Serves assessor profiles, certification and qualification for an assessment. |
| Central API and MariaDB | Manage the assignment relationship, its current revision, audit history, publication state and feedback receipts. External IDs are references. Read models such as dashboard, roster and assessor overview combine local records with current HTTP facts. |
| `AssessmentConsumer` | Simulates applying the latest assignment revision per participation in a downstream system. Its processing result reports the transfer outcome. A failed transfer leaves the centrally committed assignment intact. |
| Browser and SignalR | Hold interactive state and transient routing information. The API resolves the selected demo identity to its domain for each protected operation. |

The publishers serve fictitious data from [SimulationData](../mocks/SimulationData). In `serve` mode their mutable snapshots live in memory. Running either publisher without arguments publishes a fixture replay. The consumer keeps its mode, latest applied state and bounded activity list in memory. A restart of a source or consumer resets its own simulated state. MariaDB persists the central assignment data independently of those processes. The [source contracts](contracts/source-apis.md) specify the facts and reverse lookups the API uses.

## Application components

```mermaid
flowchart TD
    Web["HTML, CSS and JavaScript"] -->|"Same-origin HTTP and SignalR"| Api["AssessorAssignment.Api"]
    Web -->|"Explicit examples adapter"| Fixtures["Packaged JSON fixtures"]
    Api --> Infra["AssessorAssignment.Infrastructure"]
    Api --> Domain["AssessorAssignment.Domain"]
    Infra --> Domain
    Infra --> Contracts["AssessorAssignment.Contracts"]
    Infra --> ServiceBus["AssessorAssignment.ServiceBus"]
    Publishers["StudentPublisher and AssessorPublisher"] --> FixturesLib["SimulationData"]
    Publishers --> ServiceBus
    Publishers --> Contracts
    Consumer["AssessmentConsumer"] --> Contracts
    Consumer --> ServiceBus
    FixturesLib --> Contracts
```

| Project | Boundary |
| --- | --- |
| [AssessorAssignment.Api](../src/AssessorAssignment.Api) | ASP.NET Core minimal APIs, request and response DTOs, demo identity and domain resolution, static frontend hosting, operational probes, SignalR hub, and live dispatch. It composes dependency injection, typed source clients and optional broker workers. |
| [AssessorAssignment.Domain](../src/AssessorAssignment.Domain) | Assignment model and eligibility logic, independent of HTTP, EF Core and messaging. |
| [AssessorAssignment.Infrastructure](../src/AssessorAssignment.Infrastructure) | EF Core persistence and migrations, source HTTP clients, read composition, row-based writer, source-triggered revalidation, outbox publishing and feedback receipt handling. It implements shared source and event contracts. |
| [AssessorAssignment.Contracts](../src/AssessorAssignment.Contracts) | Shared types for source HTTP, event envelopes, incoming changes, assignment state and processing feedback. Central browser-facing DTOs live in the API project. |
| [AssessorAssignment.ServiceBus](../src/AssessorAssignment.ServiceBus) | Shared client construction and validation for the Service Bus connection string or an Azure namespace and Managed Identity. Broker configuration and role assignments are part of [Service Bus hosting](service-bus-hosting.md). |
| [StudentPublisher](../mocks/StudentPublisher) and [AssessorPublisher](../mocks/AssessorPublisher) | Separate HTTP source hosts and fixture publishers. They share source-host helpers and SimulationData, which supplies deterministic synthetic records and fixture event factories. |
| [AssessmentConsumer](../mocks/AssessmentConsumer) | Simulation host with a background listener, processing modes, state endpoint and activity display. |

Kestrel serves the [frontend](frontend.md) from `wwwroot`. The HTML, CSS and JavaScript modules use a same-origin HTTP adapter by default and a vendored SignalR client for live updates. The example adapter explicitly selects fixtures and simulates changes in browser memory. The example-only API host serves the packaged JSON without starting persistence, source clients or a hub. A separate static preview tool serves the same frontend and fixtures for development and CI.

The [setup guide](setup.md) describes all three modes. Live HTTP mode runs against MariaDB and both HTTP source hosts. It commits assignments and records pending outbox work with no broker configured. Full integration starts the listeners and publisher and connects the downstream simulator through the emulator or a configured Azure Service Bus namespace. The emulator uses its own SQL Server for broker state. The [hosting guide](hosting.md) describes the reverse proxy boundary, HTTPS and WebSockets.

## Assignment commands

```mermaid
sequenceDiagram
    participant UI as Browser
    participant API as Central API
    participant Sources as HTTP sources
    participant DB as MariaDB
    participant Hub as Live dispatch
    UI->>API: Send command rows and expected revisions
    API->>Sources: Read scoped participation and eligibility facts
    Sources-->>API: Current facts
    loop Each unique participation
        API->>DB: Lock participation revision and check state
        alt Accepted state change
            API->>DB: Commit relationship, revision, audit and outbox
        else Unchanged or rejected
            API->>DB: Roll back provisional work
        end
    end
    API->>Hub: Signal committed sessions
    API-->>UI: Ordered results
```

Read and write operations derive the domain from the API's demo directory. Scoped source clients reject missing, inconsistent or out-of-scope facts as defined by the [HTTP contracts](contracts/http-api.md). The writer batches source reads before opening its transactions, then processes each unique participation independently. Selection and proposed distribution in the browser still pass through server-side validation on submission.

The MariaDB revision row serializes changes to one participation. Expected revision and current active assignment checks are made under that lock. The transaction closes the existing relationship when necessary and persists one resulting state with its audit and outbox record. The [data model](data-model.md) describes the additional uniqueness constraint and the retry boundary. Ordered per-row results expose known failures in a partially successful bulk request. If the operation is interrupted or a commit is uncertain, read current state before retrying. See the [business rules](business-rules.md) for assignment, replacement, correction, termination and validity.

## External source mutations

```mermaid
sequenceDiagram
    participant Operator
    participant Source as Source host
    participant Bus as Service Bus
    participant Listener as Central source listener
    participant DB as MariaDB
    Operator->>Source: Apply a simulated mutation
    Source->>Source: Update the in-memory HTTP snapshot
    Source->>Bus: Send a change event
    Bus-->>Listener: Deliver source event
    Listener->>Source: Read current scoped HTTP facts as needed
    alt Confirmed loss requiring termination
        Listener->>DB: Recheck incumbent and revision, then commit termination
    end
    Listener->>Listener: Queue a live hint after a successful check
    Listener->>Bus: Complete delivery
```

The [source listeners](../src/AssessorAssignment.Infrastructure/Messaging) accept supported, versioned events. Participation, certification and qualification events can trigger termination only when current facts establish a rule violation. Session events can change visibility and status without terminating a relationship. Informational changes can refresh screens even when no local assignment matches. Revalidation searches the known domains using batch HTTP lookups, checks the observed assignment ID and revision again inside the writer and records the source event ID in audit when it terminates. A replay rechecks current state, so an old payload cannot override newer HTTP facts. A restored source fact can make an assessor eligible again. Reinstatement is an explicit new command.

The simulator changes its HTTP snapshot before sending the event. When broker acknowledgement is uncertain it returns `publicationUnconfirmed`. The change remains visible over HTTP. Central listeners dead-letter invalid events and abandon retryable handling failures after a bounded delay, subject to the broker delivery limit. For a missed or dead-lettered change, inspect the existing assignment and current source state, then reissue the affected signal when appropriate. HTTP reads alone do not repair an invalid assignment. There is no scheduled reconciliation after missed signals, including a change that races a write after its source facts were read.

## Event publication and feedback

```mermaid
sequenceDiagram
    participant DB as MariaDB
    participant Pub as AssignmentPublisher
    participant Bus as Service Bus
    participant Consumer as AssessmentConsumer
    participant Feedback as FeedbackListener
    Pub->>DB: Read eligible outbox rows
    Pub->>Bus: Send assignment event with stable ID
    par Publication bookkeeping
        Pub->>DB: Mark published or schedule retry
    and Downstream delivery
        Bus-->>Consumer: Deliver assignment event
        Consumer->>Consumer: Apply state or simulate an outcome
        opt Feedback enabled by consumer mode
            Consumer->>Bus: Send processing result
        end
        Consumer->>Bus: Complete assignment delivery
    and Feedback receipt
        opt Consumer sent feedback
            Bus-->>Feedback: Deliver feedback
            Feedback->>DB: Record receipt and update transfer
            Feedback->>Bus: Complete feedback delivery
        end
    end
```

The transactional outbox avoids holding a database transaction across broker I/O. One `AssignmentPublisher` worker checks durable state on startup and after wake-ups or idle waits. It sends a batch of up to 16 eligible messages, with at most one outstanding revision per participation in the batch. Older unpublished revisions block newer ones for that participation. A failed send schedules a retry. If broker acceptance succeeds but recording it fails, the same event can be sent again. The consumer ignores equal or lower revisions per participation during its process lifetime. It can still acknowledge that state with fresh feedback.

Feedback handling locks the current revision and outbox state, inserts one receipt per feedback event ID and only updates a matching current transfer. Correlation uses the original event ID, participation and revision. An early matching result proves publication even if the publisher has yet to record its acknowledgement. Stale outcomes remain receipts without altering the current transfer. Successful feedback takes precedence over rejection. A deliberate transfer retry republishes the same state and event identity, without creating an assignment revision. The [messaging contracts](contracts/messaging.md) describe topic and subscription names, settlements, retry schedules, correlation and result states.

## Realtime updates and recovery

```mermaid
sequenceDiagram
    participant Work as Change producers
    participant Dispatch as LiveDispatcher
    participant Sources as HTTP sources
    participant Hub as SignalR group
    participant UI as Browser
    participant API as Central API
    Work->>Dispatch: Enqueue a screen change
    opt Impact needs external routing facts
        Dispatch->>Sources: Batch scoped reverse lookups
    end
    Dispatch->>Hub: Send a scoped refresh hint
    Hub-->>UI: Changed
    UI->>API: Read the current view if affected
    opt Connection interrupted
        UI->>Hub: Reconnect with demo identity
        Hub-->>UI: Ready
        UI->>Hub: Rejoin current session with SetSession
        UI->>API: Read authoritative current state
    end
```

`LiveDispatcher` coalesces in-memory hints and resolves impact for connected domains only. It routes committed assignment changes to the known session and resolves external changes through domain-scoped reverse lookups. A lookup failure or queue overflow can trigger a broader indicator within the group. Browsers skip unaffected sessions and queue refreshes rather than rebuilding an in-progress action or replacing its result. Presence is separate from change routing. Each joining tab's session is checked against the student source, peers are scoped to the same domain and session, and multiple tabs for one identity count as one person. Presence sends ordered snapshots containing peer display names only. A visit number prevents a delayed join from overriding a newer navigation or leave.

`FeedbackTimeoutNotifier` is a background worker that finds current transfers crossing their feedback deadline and queues hints for connected screens. The API derives the same deadline on read, so it remains visible if a hint is missed. `LiveDispatcher` and `FeedbackTimeoutNotifier` run in live HTTP and integration modes. The source listeners, `AssignmentPublisher` and `FeedbackListener` are enabled by broker configuration. The source and feedback workers require an initialized database when they start.

Hints are transient. Reconnecting, returning to a visible tab or reloading can retrieve the current view after a missed signal. A failed refresh preserves the distinction between an old view and a successful current read. Realtime routing and presence are process-local. Combined with the single outbox publisher design this is a single API instance topology. See [limitations and production considerations](limitations.md).

## Design history

| Decision | Recorded basis |
| --- | --- |
| Serve source data over HTTP and remove local source projections. | The HTTP cutover and subsequent removal of the local tables eliminated the need to import a fixture replay before operations. Source changes can be handled without maintaining a second copy, inbox ordering positions or projection dependency recovery. [PR #70](https://github.com/JarnoGerrets/assessor-assignment-poc/pull/70) |
| Use MariaDB transaction and row-lock boundaries. | The migration moved assignment writes from SQLite's process-wide gate to participation-level serialization. Separate domains can proceed on separate keys. The recorded comparisons changed storage, pooling and locking together. [PR #76](https://github.com/JarnoGerrets/assessor-assignment-poc/pull/76) |
| Keep broker delivery separate from local success and browser refresh. | Durable publication rows protect locally committed changes from a broker outage. Separate downstream feedback identifies application-level processing. Minimal live hints keep business decisions and domain checks on the scoped HTTP request path. [PR #75](https://github.com/JarnoGerrets/assessor-assignment-poc/pull/75), [PR #79](https://github.com/JarnoGerrets/assessor-assignment-poc/pull/79), [PR #81](https://github.com/JarnoGerrets/assessor-assignment-poc/pull/81), [PR #83](https://github.com/JarnoGerrets/assessor-assignment-poc/pull/83) |

See the [evidence index](evidence/README.md) for tested revisions, results and the scope of each historical check.
