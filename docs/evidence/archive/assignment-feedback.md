# Assignment feedback and controlled recovery (POC-26)

> Historical record. See the [evidence index](../README.md) for scope and reverification. [Baseline copy](https://github.com/JarnoGerrets/assessor-assignment-poc/blob/20fb6d2369aa18de3f083f29d12e77a2ec39fac5/docs/assignment-feedback.md).

## Setup

Apply [RecordAssignmentFeedback](../../../src/AssessorAssignment.Infrastructure/Persistence/Migrations/20261223160404_RecordAssignmentFeedback.cs) after ScheduleOutboxRetries using the [MariaDB procedure](phase-5.md). Development migrates at startup. The upgrade retains payloads, publication dates and schedules. It adds nullable outbox metadata and an initially empty FeedbackReceipts table. A downgrade discards feedback and replay protection. Keep a backup. No receipt cleanup policy has been defined.

Configure `SERVICE_BUS_CONNECTION_STRING` for both the API and AssessmentConsumer. Without it the API still accepts local writes and retry requests. Queued work waits for a configured publisher. `AssignmentFeedback:TimeoutSeconds` is a positive integer with a default of 60. The environment variable is `AssignmentFeedback__TimeoutSeconds`. Restart to change the window. It also applies to previously published rows without feedback.

## Transfer state

[TransferMapper](../../../src/AssessorAssignment.Api/Mappers/TransferMapper.cs) supplies the roster, details, command results, transfer GET and retry check. The roster joins outbox rows to current revisions once per session. Command results describe the transaction snapshot. Use a fresh GET for subsequent changes.

| Observation for the current revision | HTTP status field | Error code | Manual retry |
|---|---|---|---|
| Revision zero | notApplicable | none | no |
| Committed or requeued | pendingPublication | none | no |
| Send failed, publisher backs off | failed | publicationFailed | no |
| Published, window still open | awaitingFeedback | none | no |
| Deadline reached without feedback | unconfirmed | feedbackTimeout | yes |
| Consumer rejected the state | failed | externalProcessingFailed | yes |
| Consumer succeeded, including late success | confirmed | none | no |

The deadline is PublishedAt plus the window. Reads compute it directly, even with messaging disabled. For connected screens a one-second check looks up current rows crossing that deadline. Feedback, publication and retry enqueue session hints after commit. LiveDispatcher coalesces them and resolves domain access. Reloading retrieves authoritative data if a hint is missed.

## Controlled retry

Read `GET /api/participations/{id}/transfer` with `X-Demo-User-Id`. For a deliberate retry send `POST /api/participations/{id}/transfer/retry` with that user, a UUID `Idempotency-Key` and the [JSON body](../../examples/transfer-retry-request.json) populated from revision and eventId. Invalid input returns 400. The live student source checks scope before the transaction. Unknown and foreign IDs return the same 404. A stale revision yields 409 `revisionConflict`. An event mismatch or a state without retry permission yields 409 `transferRetryNotAllowed`.

HTTP 200 echoes the key in the response header. The transaction clears publication, scheduling, errors and current feedback and stamps RetriedAt on the same row. The original EventId, payload, creation time, historical technical failure count, assignment, audit and revision remain intact. The response is pendingPublication with retryAllowed false. Repeating the request rechecks the current state under lock. The key provides correlation. See [HTTP section 6](https://github.com/JarnoGerrets/assessor-assignment-poc/blob/20fb6d2369aa18de3f083f29d12e77a2ec39fac5/docs/http-api.md) for examples.

## Ordering and redelivery

The [listener](../../../src/AssessorAssignment.Infrastructure/Messaging/FeedbackListener.cs) consumes `assignment-feedback/assignment-service`. Invalid version 1 envelopes, unexpected source or consumer and malformed payloads go to dead-letter. Temporary failures follow the source processor's delayed abandon and redelivery policy. Only a committed receipt permits completion. The feedback envelope EventId is the receipt primary key. Its correlation, outcome, consumer timestamp and local receipt time survive API and database restarts.

Feedback and retry lock the participation revision before reading the current outbox row for update. This serializes them with the assignment writer. Old and unknown replies leave only a receipt. A matching reply requires OriginalEventId, ParticipationId and Revision. Success is terminal for this revision. Duplicate deliveries and unchanged outcomes send no hint. A rejection retains a technical reason such as SIMULATED_FAILURE. Free-form consumer messages stay out of HTTP.

An early matching reply proves delivery. Its receipt time fills a missing publication timestamp. After broker I/O the publisher locks the batch by outbox primary key and reads fresh metadata. It can refine that timestamp on success. It skips an intervening retry and never schedules a technical retry over received feedback. No transaction spans a broker call or an external HTTP request.

Version 1 identifies a state and a reply, but has no attempt ID. A distinct delayed rejection from an earlier attempt can therefore look like a rejection of a retry before confirmation. Consumer clocks cannot reliably order those attempts. A later success still wins. The [publisher](assignment-publisher.md) assumes one API instance. The mock's duplicate protection lasts for the consumer process lifetime.

## Local measurements on 23 December 2026

[Isolated chain](https://github.com/JarnoGerrets/assessor-assignment-poc/blob/20fb6d2369aa18de3f083f29d12e77a2ec39fac5/docs/service-bus-setup.md) on Windows with MariaDB 11.4.10, the Service Bus Emulator and AssessmentConsumer. The test uses controlled HTTP participations because the standard fixture has at most 29 enrolled per session. The observation window was eight seconds. Times are seconds from command start. Publication and feedback use stored UTC timestamps. Consumer completion uses observation of `/api/state`.

| Run | Local POST for 300 | First / last publication | Consumer complete | First / last feedback | Technical retries | Final confirmed |
|---|---:|---:|---:|---:|---:|---:|
| 300 Technology plus 1 concurrent Business | 5.382 | 1.028 / 5.409 | 19.631 | 1.286 / 24.327 | 0 | 301/301 |
| 300 more during broker outage | 3.462 | 55.257 / 56.018 | 77.723 | 57.649 / 78.683 | 64 | 300/300 |

The Business POST took 0.429 s. The broker was healthy again at 54.317 s. Feedback can arrive after this short experimental window. Both runs ended with one successful receipt per event. Additional Failure and Silent cases each recovered in Normal mode. Silent had already applied the state and counted the replay as ignored. The test compared all other transfers, relationships, revision counters and audits before and after each retry.

[MariaDB tests](../../../tests/AssessorAssignment.Tests/Messaging/FeedbackTests.cs) exercise early feedback, concurrent retries and local changes, lost settlement after commit, invalid correlations, delayed rejection, authorization, deadline hints and consistency across HTTP responses.
