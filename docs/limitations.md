# PoC limitations and production considerations

Use the PoC with synthetic students, assessors and demo users. Keep local
configuration, credentials and confidential stakeholder feedback out of the
repository. See the [technical evidence](evidence/README.md) for what has been
exercised and the [hosting guide](hosting.md) for the staging configuration.

## Confirmed PoC boundaries

| Area | Implemented boundary | Operational consequence |
| --- | --- | --- |
| Identity | The API resolves a configured demo user from the request header. SignalR receives demo identity in its connection query. | Domain scoping is testable with fictional identities. An operator with access to the application can select another demo identity. |
| Domain access | The API scopes reads and writes to the selected demo user's domain. SignalR resolves that domain and checks session access when the user joins a presence group. | Use the same demo user when comparing HTTP data and live notifications. A different domain requires a user in that domain. |
| Simulated sources | StudentPublisher owns synthetic student, participation, assessment and session data. AssessorPublisher owns synthetic assessor and qualification data. Both reset in-memory mutations when restarted. | Confirm the sources reflect the intended demo state before using persisted assignments. Restarting a source leaves existing MariaDB assignments and history intact. |
| Simulated receiver | AssessmentConsumer provides `Normal`, `Failure` and `Silent` modes. Revision tracking, counters and current assignment state live in memory. | Restarting the consumer resets mode and duplicate tracking. A missing reply can mean the receiver already processed the assignment. |
| API topology | The API assumes a single replica. Presence membership is process-local. MariaDB serializes writes per participation through the revision row and enforces a unique active relationship. | Run one API instance. An API restart disconnects browsers and clears presence. Clients reconnect and refresh scoped data. |
| History | MariaDB stores assignment, revision, audit, outbox and feedback information. Read views combine stored identifiers and historical facts with current source data. | Keep backups with the required history. Source outages or changes may affect what current context can be displayed. |
| Delivery | The outbox records publication separately from the local assignment. Publication, receiver processing and feedback can fail independently. | A transfer alert represents the observed integration state. Follow [transfer recovery](demo/README.md) and inspect the underlying failure before retrying. |
| Time | Demo fixtures use fixed dates. A reference-date override changes the application calendar used for time-based views. | Record the configured date when comparing demonstrations. Remove the override when validating live-date behavior. |
| Workload and availability | The repository contains measurements for bounded local datasets and hardware. Deployment rehearsals used isolated Compose environments and simulated dependencies. | Treat these observations as evidence for the tested revisions and environments. Capacity, recovery objectives and cloud behavior require separate validation. |

The application still uses provisional choices around completed-session
eligibility and partial bulk processing. See [business rules](business-rules.md)
for the implemented behavior and the cases a production owner must confirm.

## Production decisions to validate

1. Establish institutional authentication and role assignment. Bind roles and
   domain claims to authenticated identity across HTTP and SignalR. Agree who
   can change an assignment and how access and actor history are audited.
2. Verify production source and receiving contracts, including identifier
   stability, missing data, cross-domain ownership, event versions, replay
   policy and durable receiver idempotency. Validate the provisional contracts
   with the owners of the actual systems.
3. Design multi-instance coordination before scaling out. Evaluate shared
   SignalR presence and notifications, verify the existing database write
   concurrency model across instances, and coordinate outbox workers. Load-test
   these choices against realistic workloads and failure scenarios.
4. Agree retention for assignments, audits, outbox messages and feedback.
   Define who can inspect the records, how personal data is minimized and how
   database backups and recovery are exercised.
5. Establish monitoring and ownership for stale outbox entries, failed or
   missing feedback, dead-lettered messages, source availability, database
   saturation and API health. Document operator access and incident response.
6. Confirm the hosting platform, ingress and WebSocket routing, database
   privileges and TLS, broker permissions, registry connectivity and secret
   handling. Verify migration, recovery and rollback using approved staging
   infrastructure before considering production use.
