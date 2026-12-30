# Data integrity and controlled restarts

The verification uses the [fixed application revision](README.md#scope-and-application-baseline).
The live HTTP harness drove ordinary API commands with separate .NET hosts
for source facts and a fresh MariaDB schema. Its source facts were synthetic
and the broker was disabled. The deployed run used an additional dedicated
MariaDB, real consumer and local Service Bus Emulator. These checks cover
both stored pending publication and stored confirmed feedback.

| Property | Observation | Reproduction evidence |
| --- | --- | --- |
| Assignment and history | Lifecycle run verified create, replace, correct, terminate and reassign. The old relationship ended with the recorded reason. Selected changes, bulk operations and conflicts preserved expected relationships. | [Live HTTP lifecycle](regression-results.md#live-http-lifecycle-and-persisted-records) and `python tools/validate_phase2.py --restart-test-database` |
| Eligibility and scope | Real source HTTP calls provided enrollment and qualification facts. Domain cross-reads returned 404. Controlled failures included withdrawn enrollment, stale revision, duplicate rows and unknown participant IDs. | [Live HTTP lifecycle](regression-results.md#live-http-lifecycle-and-persisted-records) |
| Active uniqueness and audit FK | Independent queries on the rehearsal after negative smoke cases found zero participations with multiple active relationships and zero orphan audits. The migrations define a unique participation/active-marker index and the audit foreign key. | [Initial MariaDB migration](../../../src/AssessorAssignment.Infrastructure/Persistence/Migrations/20261223003424_InitialMariaDb.cs), [rehearsal](deployment.md) |
| Audit attribution and outbox | The HTTP harness verified full actor, action, timestamps, revision and outbox envelope against the expected result. The test broker run independently checked automatic source-event audit attribution and feedback correlation. | [HTTP lifecycle](regression-results.md#live-http-lifecycle-and-persisted-records), [messaging](integration-results.md) |
| Failed writes and retry | The integrated suite includes blocked replacement, rollback, independently committed bulk rows and targeted retry. The baseline regression passed all cases. | [Write conflict tests](../../../tests/AssessorAssignment.Tests/Api/AssignmentTests.WriteConflicts.cs), [regression](regression-results.md) |
| API and MariaDB restart | Ordered full HTTP records and roster responses matched. In full integration, equal hashes over all columns of six tables independently confirmed durable contents after MariaDB, consumer and API restarts. | [HTTP snapshot evidence](regression-results.md#live-http-lifecycle-and-persisted-records), [rehearsal hashes](deployment-persistence.json) |
| Feedback after broker recovery | The same event moved from pending publication to confirmed with the API still running. Receipt correlation uses its `OriginalEventId`, participation and revision. | [Deployed recovery](deployment.md#data-integrity-across-restarts) |

The 29-participant HTTP scenario compared all six tables directly, including
36 assignments, 29 revisions, 39 audit records, 39 outbox records and three
migrations. It expected zero feedback receipts in that mode. The full-stack
hash comparison captured seven outbox rows and five feedback receipts in a
settled state. Recovery changes the transfer state asynchronously before the
settled snapshot. Use the event and revision for correlation when comparing
across the interval during which publication is pending.

The [independent database follow-up](data-integrity-followup.md) repeated 35
focused cases and the Live HTTP lifecycle in a separate project and schema.
It preserves [actual IDs and complete event payloads](http-persistence.json)
for five revisions of one synthetic participation. The sample confirms
the predecessor's end, successor's start, audit and event use the same
transaction timestamp for both replacement and correction. A replay with a
stale revision preserved the original assignment and event and returned
`revisionConflict`. The client-supplied key is a request correlation field
under the documented command contract.
