# Assessor source ingestion (issue #20)

`AssessorListener` consumes `assessor-events` / `assignment-service` alongside
`StudentListener`. Set `SERVICE_BUS_CONNECTION_STRING` and apply the existing EF
migrations before starting the API, as described in [student-listener.md](student-listener.md).
Both listeners check database readiness, recover pending events at startup, use
manual settlement, one callback per processor, no prefetch and one DI scope per
delivery. Shutdown stops and disposes each processor; DI owns the shared client.
The central application has no reference to SimulationData.

## Shared processing and SQLite coordination

`AddStudentMessaging` and `AddAssessorMessaging` reuse one ServiceBusClient and one
singleton `SourceEventProcessingGate`. The small shared `SourceListener` base owns
the processor lifecycle. Topic-specific handlers select the permitted parser;
`SourceEventProcessor` owns the common settlement and recovery flow. Validation
continues to use `SourceEventReader`, EventEnvelope and EventJson.

The gate serializes both listeners' source transactions and entire recovery passes
across their separate scoped DbContexts. Cancellation while waiting does not settle
the message, and failure releases the gate. Broker settlement occurs outside the
gate, after durable processing and triggered recovery. `SourceEventStore` retains
the existing atomic source/inbox/position transaction, duplicate detection, stale
checks and explicit equal-timestamp conflicts.

This coordination is deliberately process-local for the single-instance local PoC.
It is not a distributed lock and does not coordinate arbitrary future HTTP writers
or other API instances. Such writers will need a shared database concurrency policy.
Direct low-level SourceEventStore callers must also serialize processing.

## Assessor mapping and missing references

`AssessorProjection` maps both existing contracts:

- AssessorUpserted preserves AssessorId and updates employee number, names and
  IsCertified, including false. A conflicting employee number is Invalid.
- AssessorQualificationUpserted upserts exactly the existing composite key
  (AssessorId, AssessmentId), including IsQualified=false. Both referenced rows
  must exist first; no placeholders are inserted.

Certification and assessment-specific qualification are independent. Changing one
does not infer or update the other. Unrelated pairs and existing assignments remain
untouched. The comment at the end of `AssessorProjection.ApplyAsync` is the #41
extension point: enqueue durable revalidation work before SaveChanges/commit in
the same transaction. This ticket performs no revalidation or outbound messaging.

`SourceEventDispatcher` dispatches all seven student/assessor event types during
recovery. A successfully applied event from either topic, including an applied
duplicate, triggers the same shared recovery. Each pending event rechecks its
original identity, timestamp, current position and dependencies in its own
transaction. Recovery repeats while a dependency chain makes progress. Blocked
events remain in SourceEvents across restart. Stale/conflicting recovered events
retain their terminal outcome in the inbox for inspection.

## Fixture identity and source positions

AssessorPublisher uses `AssessorFixtureEvents` solely for the immutable initial
dataset. Occurrence time is `2026-01-01T00:00:00Z`, matching StudentPublisher. IDs
are derived with the existing Identifiers SHA-256 convention from
`assessor-fixture:v1:{event type}:{assessor ID}` or, for qualifications,
`assessor-fixture:v1:{event type}:{assessor ID}:{assessment ID}`. The separate
student/assessor namespace and event type prevent cross-type identity aliasing.
Changing a fixture's content needs a deliberate fixture-version convention.
Genuine future mutations (#40) need fresh IDs and strictly newer occurrence times.

SourceEventPositions remains keyed by (EventType, EntityId). Assessor positions use
AssessorId. Qualification positions use the first 16 SHA-256 bytes of the UTF-8
string `assessor-qualification:v1:{assessor ID:D}:{assessment ID:D}`, interpreted
as a .NET Guid. Both IDs are included, so pairs sharing either reference receive
independent positions; the event-type key separates them from student/assessor
records. As with fixture GUIDs, this has the collision resistance of a 128-bit hash,
not a mathematical uniqueness guarantee over every possible pair of GUIDs. The
actual relationship has its database-enforced composite primary key.

No schema changes or migration were needed. Initial fixture replay cannot overwrite
a newer mutation. A different event ID at the same timestamp becomes Conflict and
does not overwrite committed state. This remains a controlled PoC convention with
one authoritative source per entity and trusted source times, not a production
ordering protocol.

## Validation

Run the Release solution build and all xUnit tests. Assessor tests use the existing
temporary SQLite infrastructure, actual migrations and settlement callbacks. They
cover independent flags, composite pairs, pending dependencies, cross-topic chains,
restart, duplicate/stale/conflicting events, replay after mutations, transaction
rollback, acknowledgement loss, and both registered handlers concurrently sharing
one database. Existing student and infrastructure tests remain in the suite.

For live validation reuse `infrastructure/docker-compose.student-test.yml` with a
distinct project name, for example:

```powershell
$env:POC06_SQL_PASSWORD = 'Poc08!' + [guid]::NewGuid().ToString('N')
docker compose -p poc08-assessor-listener-test -f infrastructure/docker-compose.student-test.yml up -d
```

This reuses loopback ports 5673/5301; ensure another isolated test is not using them.
Use a fresh SQLite file per publication-order scenario and the existing explicit
EF migration procedure. Run the Release API with both listeners, then the actual
StudentPublisher and AssessorPublisher. First test student-before-assessor, then
assessor-before-student against another empty database. In the latter scenario
verify 25 applied assessors and 75 pending qualifications before publishing students;
restart the API while those qualifications are pending to exercise durable recovery.
Publish both full datasets again after convergence.

Expected final counts are 5 domains, 250 students, 15 assessments, 30 sessions,
600 participations, 25 assessors, 75 qualifications, 1000 Applied inbox events,
1000 source positions, 0 Pending and 40 certified-and-qualified pairs. Compare full
table contents after replay and verify SQLite integrity/foreign keys. Use
non-destructive AMQP peeks on both subscriptions and dead-letter subqueues, also
while the API is stopped so receiver locks cannot disguise remaining messages.
Stop only the designated API and Compose project and retain test evidence.

Observed results and limitations are recorded in [assessor-listener-integration.md](assessor-listener-integration.md).
