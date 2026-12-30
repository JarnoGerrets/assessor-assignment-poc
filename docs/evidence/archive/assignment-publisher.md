# Assignment publication (POC-24)

> Historical record. See the [evidence index](../README.md) for scope and reverification. [Baseline copy](https://github.com/JarnoGerrets/assessor-assignment-poc/blob/20fb6d2369aa18de3f083f29d12e77a2ec39fac5/docs/assignment-publisher.md).

## Operation

The API starts one [background service](../../../src/AssessorAssignment.Infrastructure/Messaging/AssignmentPublisher.cs) when `SERVICE_BUS_CONNECTION_STRING` is set. It shares the source listeners' client and owns one DI-managed sender for `assignment-events`. With messaging disabled, writes still commit and pending rows remain in MariaDB. Configure the broker and restart the API to pick them up. A temporary outage with a configured client needs no API restart.

[AssignmentWriter](../../../src/AssessorAssignment.Infrastructure/Assignments/AssignmentWriter.cs) commits the assignment, audit, revision and outbox row together per participation. A successful command wakes the worker once for the group. Source terminations also wake it after commit. Startup and a two-second idle check cover interrupted commands, missed signals and retries. The HTTP response contains the local transaction snapshot, so a later GET can already show a different transfer status.

Each [batch](../../../src/AssessorAssignment.Infrastructure/Messaging/AssignmentPublicationBatch.cs) uses a fresh DI scope and context. One consistent read selects up to 16 eligible rows by due time and event ID. The query finishes before any network sends. Up to 16 independent sends share the sender. The context remains idle with its connection closed. After all sends finish, a short transaction locks the selected outbox keys in one query and checks for early feedback and intervening retries before saving results. No source requests, distributed lock or global assignment gate participate in publication.

The worker validates the stored version 1 envelope and identifiers, rejects unknown fields and sends the original JSON as `application/json`. The subject is `AssignmentStateChanged` and MessageId is the existing EventId. Replays preserve the timestamp, source, participation, student, session, assignment, assessor, requirement flag and revision. Names, actor, reason and audit stay out of the message.

## Failures and ordering

| Observation | Durable state and next step |
|---|---|
| Local commit | `pendingPublication` until a result has been stored |
| Send acknowledged | Set UTC PublishedAt, clear LastError and NextAttemptAt, preserve RetryCount and the original row. HTTP returns `awaitingFeedback` unless matching feedback is already recorded. |
| Temporary send failure | Leave PublishedAt null, increment RetryCount and record a safe category. Retry after 2, 4, 8, 16, 32, then 60 seconds. A fully transient batch also pauses the worker for two seconds. |
| Invalid envelope or permanent send failure | Record failure and defer for five minutes to allow repair. No automatic deletion or silent skipping. Other participations continue. |
| Shutdown or status commit failure | A send may already have succeeded. Resume from the last durable state. The worker pauses five seconds after a database error. |

Failed publication maps to `failed` with `publicationFailed` and no manual retry. HTTP exposes a generic message. The worker records only categories, exception types or Service Bus reason codes. Each SDK send has a ten-second cancellation budget including internal SDK retries. RetryCount counts persisted application failures. It cannot count a crash before persistence or individual transport retries.

The worker uses the SDK's transient classification with one exception. During a live restart the emulator accepted connections before restoring the topic and returned `MessagingEntityNotFound`. This reason follows the temporary schedule too. A genuinely missing topic still requires configuration repair.

Only the earliest unpublished revision per participation qualifies, even while that revision is backing off. A permanently damaged row therefore holds later revisions of that participation until repair. No ordering is implied across participations. The design assumes one central API instance. Multiple publishers would need coordination.

Delivery is **at least once**. A crash between acceptance and the database update can replay up to one batch. The [broker configuration](../../../infrastructure/servicebus/Config.json) disables duplicate detection. [ConsumerState](../../../mocks/AssessmentConsumer/Services/ConsumerState.cs) ignores equal or lower revisions per participation, including after termination. The mock keeps state in memory. Restarting it loses this protection and its current view. An emulator reset can also lose already accepted messages. Published rows stay available for [feedback and controlled recovery](assignment-feedback.md).

After saving a status change, the worker enqueues at most one existing session hint per affected session per batch. Repeated failures do not trigger another refresh. A broken envelope without a trusted session cannot target a screen. LiveDispatcher merges hints, resolves scope via the existing source lookups only for connected domains and lets browsers reread authorized data. Slow publication may produce a later refresh. SignalR delivery has no effect on publication or acknowledgements. S08 remains a command snapshot.

## Upgrade

Apply [ScheduleOutboxRetries](../../../src/AssessorAssignment.Infrastructure/Persistence/Migrations/20261223152212_ScheduleOutboxRetries.cs) using the [MariaDB migration procedure](phase-5.md) before starting a non-Development instance. Development applies it on startup. A nullable UTC tick value persists the next attempt across restarts. CreatedAt and RetryCount alone cannot tell when the last failure happened. Existing null values make outstanding rows immediately eligible. The composite (PublishedAt, NextAttemptAt) index replaces the PublishedAt index so waiting retries can be excluded. The existing (ParticipationId, Revision) index supports the earlier-revision check. The downgrade discards scheduling times and retains the original outbox columns.

## Verification

Run the [isolated chain](https://github.com/JarnoGerrets/assessor-assignment-poc/blob/20fb6d2369aa18de3f083f29d12e77a2ec39fac5/docs/service-bus-setup.md) with empty subscriptions. Use `--load-only` for the planning measurements alone. [Publisher tests](../../../tests/AssessorAssignment.Tests/Messaging/PublisherTests.cs) use MariaDB and a controlled sender to cover uncommitted reads, rollback, message identity, retry timing, cancellation, invalid payloads and revision ordering. The live chain uses the real publisher and reads `GET /api/state`. A temporary database trigger rejects the first acknowledgement update. Restarting the API repeats the accepted send without changing assignments, history or audit. A separate replay of a lower revision tests the final terminated state.
