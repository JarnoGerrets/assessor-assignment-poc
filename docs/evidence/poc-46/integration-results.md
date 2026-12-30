# Service Bus integration and D06

The messaging tests used application commit
`231f335532f1f545491a184148c7510ec023275d` from the initially clean detached
`poc46-integration` worktree. Windows PowerShell 5.1 ran the repository's
Python 3.13.9 and Node 24.14.1 harnesses against a .NET 10.0.405 Release build.
Playwright Core 1.58.2 selected full Chromium 145.0.7632.6. Cached tooling and
container images were available on this workstation.

The synthetic student and assessor source applications served actual HTTP
requests and published real AMQP messages locally. The API and consumer used
the Service Bus Emulator. The SQL Server container is the emulator's backing
store. The application stores assignments, audit and transfer state in the
separate MariaDB 11.4.10 service. Azure-hosted namespace behavior, Managed
Identity and Windesheim source applications require their own verification.

| Dependency | Resolved local image digest |
| --- | --- |
| Service Bus Emulator `latest` | `sha256:5a96d893b245031740f7d46e0fe5ff282d24b78c4b7d761dd57590f3f010a9b3` |
| SQL Server `2022-latest` | `sha256:aa8b3d8c1fcfbc2613c30c9f47df4cdb83cca7d1af3793809be23d9268dc8aff` |
| MariaDB `11.4.10` | `sha256:3b4dfcc32247eb07adbebec0793afae2a8eafa6860ec523ee56af4d3dec42f7f` |

## Reproduction and isolation

Use the [dedicated broker guide](../../service-bus-setup.md) and
[testing guide](../../testing.md#live-broker-and-browser). On this host the
historical `poc26-feedback-bus` containers existed. We left them in their
original stopped state and used the unused project
`assessor-p46-messaging-bus` on 5673/5301 with new SQL Server backing storage.
We used `assessor-p46-messaging-db` on 3343 with a new named volume, temporary
credentials and a new database schema per harness scenario. The harnesses
selected ephemeral loopback ports for the API, source hosts and consumer.

1. Set `COMPOSE_PROJECT_NAME=assessor-p46-messaging-db`,
   `ASSIGNMENT_TEST_PORT=3343`, an alphanumeric test password and a separate
   complex `POC06_SQL_PASSWORD` in the test shell. Confirm 5673, 5301 and 3343
   are free and neither target project has existing resources. Start the
   broker with `docker compose -p assessor-p46-messaging-bus -f infrastructure/docker-compose.student-test.yml up -d`.
   Start MariaDB with `docker compose -f infrastructure/docker-compose.mariadb-test.yml up -d --wait`.
   Start only with established emulator license acceptance.
2. With the broker healthy at `http://127.0.0.1:5301/health`, run
   `dotnet run --file tools/BusProbe.cs -- check`. The probe peeks the four
   subscriptions and the corresponding dead-letter queues. Exit 0 means all
   eight peeks returned no message at that checkpoint.
3. Use `dotnet restore`, `dotnet build -c Release --no-restore` and
   `npm.cmd ci --prefix tools --ignore-scripts --no-audit --no-fund`. For
   D06, point `CHROME_PATH` at the pinned full Chromium executable and set
   `Demo__ReferenceDate=2026-12-14`.
4. Execute the test commands below sequentially. Run the broker probe
   after each command, with the harness-owned consumers stopped.

The `--restart-test-database` option targets MariaDB through the
test shell's Compose project. The broker-restart option in the baseline
scripts targets the literal Compose project `poc26-feedback-bus`.
We left that option disabled on the shared host. The separately isolated
[deployment rehearsal](deployment.md) covers actual broker unavailability.

Initial Compose config validation and startup passed. Both services were ready
45.41 s after the start at 01:30:08 UTC on 30 December 2026. Package restore,
Release build and npm restore exited 0 in 4.17 s, 9.28 s and 9.27 s respectively.
The Release build reported zero warnings and errors.

| Command | Start (UTC, 30 December 2026) | Wall time | Exit |
| --- | --- | ---: | ---: |
| Initial `dotnet run --file tools/BusProbe.cs -- check` | 01:30:54.534 | 6.608 s | 0 |
| `python -u tools/validate_events.py --restart-test-database` | 01:31:01.175 | 237.882 s | 0 |
| Broker probe after `validate_events.py` | 01:34:59.074 | 2.721 s | 0 |
| `python -u tools/validate_mutations.py` | 01:35:01.801 | 145.886 s | 0 |
| Broker probe after `validate_mutations.py` | 01:37:27.701 | 2.805 s | 0 |
| `python -u tools/validate_exchange.py`, both D06 runs | 01:37:30.514 | 132.468 s | 0 |
| Final broker probe | 01:39:42.995 | 2.731 s | 0 |
| Scoped broker and MariaDB cleanup | 01:40:15.677 | 18.109 s | 0 |

## Event lifecycle and 1,000-event replay

`python -u tools/validate_events.py --restart-test-database` used actual
publishers, the central API, the emulator, AssessmentConsumer and the
dedicated MariaDB. The source outage in this run disabled the API's
controlled HTTP proxy to StudentPublisher. The source retained authority
to mutate and publish throughout that interruption.

| Scenario | Expected | Observed |
| --- | --- | --- |
| Individual and group assignment, API and MariaDB restart | Three assignments and confirmations survive the restart | Three active relationships and confirmed transfers, with equal complete DB snapshots before and after the database and API restart. |
| Enrollment, qualification, certification and repeated source data | Revalidate current source facts, end affected relationships, keep other relationships and require a fresh assignment after restoration | Five automatic closures across the full sequence. A deliberately delayed withdrawal envelope sent twice completed twice without closing an eligible current relationship. |
| Controlled StudentPublisher HTTP interruption | No premature mutation, then apply redelivery using authoritative source facts | Exactly one logged source-processing failure. The same source event closed the intended assignment after HTTP recovered. Repeat publication left the preserved state intact. |
| Bulk publication replay | Publish 900 student and 100 assessor events, complete all 1,000 and preserve business state | The actual publisher CLIs reported 900 and 100 successful sends. The replay log segment had 900 student and 100 assessor completion markers. Across the lifecycle the API logged 907 student and 104 assessor completions. All four subscriptions and their dead-letter queues were empty. |
| Persisted state and correlated feedback after replay | Keep the exact assignment and outbox history with one current active assignment | Complete ordered snapshots before and after replay matched. The state contained six assignments, three participation revisions (2, 3 and 6), eleven audit rows, eleven outbox rows and eleven successful feedback receipts. The consumer held one active assignment. |
| Failed assignment write and failed post-send database update | Roll back the failed write and replay the pending event after API restart | A test-only SQL trigger aborted the first write. The full snapshot was unchanged. For the lost-ack case, the next event was delivered before the API restarted, while the outbox still showed pending. The same EventId was replayed and the consumer ignored duplicate application. After accounting for the new publication and feedback fields and receipts, complete snapshots matched. |
| Replacement, correction, termination and older redelivery | Preserve active state and latest revision on a delayed older event, isolate an invalid outbox row | Latest lifecycle feedback confirmed revisions 4, 5 and 6 for the targeted participation. The delayed revision was ignored. The deliberately malformed row had a retry and error recorded and stayed pending in the disposable schema. The valid latest transfer stayed confirmed. |

### Real broker load observation

The harness used a controlled source lookup for 300 synthetic Technology
participants and a standard Business participant. The API operated on two
concurrent HTTP requests and used MariaDB and the actual emulator. Durations
are seconds from launch of the two POSTs, with infrastructure and application
hosts already running. There was one repetition. Other QA work was underway,
so the figures describe observed behavior and separate publication and
feedback boundaries.

| Signal | Observed |
| --- | ---: |
| Business POST response | 0.306 s |
| Technology 300-row POST response | 6.910 s |
| First / last outbox publication | 1.190 / 18.340 s |
| First successful poll observed 301 consumer deliveries | 22.059 s |
| First / last persisted feedback | 1.503 / 26.285 s |
| Received / processed / unique correlated / confirmed | 301 / 301 / 301 / 301 |
| Publish attempts / retries | 303 / 2 |

The Business request completed while the Technology request was in flight.
All 301 rows had revision 1. State held by the consumer matched the outbox
payload for each participation. Durable receipts covered every original
EventId and the final rows carried no publication error.

The emulator logged namespace throttling (`50002`) on the assignment-event
and feedback receivers at 01:34:18 UTC. It then logged two AMQP publish
failures with the same code at 01:34:19.242 and 01:34:19.244 UTC. This
corroborates transient broker throttling during the load. Those emulator
warnings do not identify the application EventIds of the two retries.

The same harness exercised Failure and Silent against two ordinary source
participations. With the consumer restored to Normal, targeted retry took
each original event through `pendingPublication` to `confirmed`. The Silent
case was already applied at the consumer, so the repeat was ignored for
business purposes and yielded confirmation. Assignment, revision and audit
snapshots stayed equal. The only outbox changes were the selected row's
expected status metadata.

## Targeted source mutations

`python -u tools/validate_mutations.py` also started both source hosts with
messaging disabled. Requests to change enrollment, qualification and
certification returned 503 and left source facts and the broker unchanged.
With messaging enabled, unknown IDs and an absent qualification pair returned
404. Malformed or unexpected JSON returned 400, and the wrong content type
returned 415. These requests left source facts unchanged and published no
message.

The positive route tracks STU-0002's January resit, a second assessment and
another domain. Its baseline fixture exposes nine enrolled attempts for that
student. The harness independently compares committed assignment, audit and
outbox rows under controlled withdrawal and qualification or certification
revocation. It waits for the completion of the exact source event before
restoring its flag.

The run observed ten distinct valid source envelopes, each peeked on the
expected subscription before the API listener started and then completed by
the API. First withdrawal and qualification revocation each ended only
the resit assignment. Certification revocation ended both qualifying active
Technology relationships. The Social Sciences relationship stayed intact.
Restores and repeated changes left ended assignments ended. The final source
restart restored all fixture facts with no republished messages and no durable
history changes. The subscriptions and dead-letter queues were empty.

## D06 reproduction with live Chromium

Run `python -u tools/validate_exchange.py` against empty subscriptions. Each
execution of the browser scenario starts fresh source and consumer processes,
a distinct MariaDB schema, and two independent browser contexts. The script
assigns from the actual browser and initiates targeted retries with
`Opnieuw aanbieden`. Source facts change through the simulation HTTP endpoints.
The first browser stays on processing results (S08) and the second on details
(S06). Browser and API correlation include the participation, assignment,
revision, audit actor and timestamp, outbox event and payload, and feedback
receipt. The fixed demonstration date remains a dashboard reference. The
harness checks technical write and event times against the actual system clock.

| Route | Expected observation |
| --- | --- |
| A | Normal assignment produces a confirmed revision 1. S08 and S06 show `Bevestigd`. |
| B | Failure produces `Verwerking mislukt`. Targeted retry later confirms the same EventId and revision 1. |
| C | Silent applies the assignment without feedback. After the four-second deadline, both screens show `Bevestiging uitgebleven`. Targeted retry confirms the same EventId and revision 1 without applying another assignment at the consumer. |
| D | Enrollment withdrawal automatically ends the resit at revision 2 with audit reason `Participation withdrawn`. Restoring enrollment preserves the ended history. |
| E | Reassignment confirms at revision 3. Qualification revocation ends the relationship at revision 4 with audit reason `Assessment qualification revoked`. Restoring qualification preserves the ended history. |

Both runs passed all five steps with equivalent business outcomes and
disjoint assignment, audit and outbox EventIds. Each started with empty
queues and zero consumer deliveries. The dedicated emulator was reused with
empty subscriptions and empty dead-letter queues between the two runs.
All eight queues were again empty after each run. Each run ended with eight
deliveries, six applied operations, one rejection, one ignored duplicate,
four assignment records with two active, six audit entries, six
distinct outbox events and seven feedback receipts (one failure). All six
outbox events had confirmed feedback by the end, with zero pending events.
Source facts were restored and fresh schemas provide the initial assignment
state for repeat execution. The [historical D06 run](../archive/demo/exchange.md)
at `a9a5e2f` reported the same business outcomes.

The [structured D06 evidence](d06-exchange-runs.json) gives first recorded
event times of 01:37:45.597 and 01:38:50.994 UTC. From the first recorded
write to visible final qualification closure, the intervals were 43.067 s
and 41.134 s. The overall command duration includes setup, queue inspections
and source restoration. Failure retry feedback was persisted 64 and 67 ms
after retry in runs 1 and 2, respectively. Silent retry feedback took 68
and 67 ms. The already-processed Silent request had no receipt until retry.

The 1440 × 900 screenshots from run 2 show the actual
[S08 Silent timeout and retry](d06-silent.png) and the
[S06 automatic closure, history and system actor](d06-qualification.png).
The latter shows the January fixture session calendar alongside December
technical timestamps for assignments, audits and feedback.

## Cleanup

The first cleanup scope check exited 1 because Windows PowerShell did not
preserve the Go template's embedded quotes. It stopped before removing any
resources. A retry read the Compose labels as JSON and verified both
project names. `docker compose down --volumes` then removed only those
projects' test containers, networks and volumes. The post-check found no
matching containers, networks, volumes or listeners on the three reserved
ports. The existing `poc26-feedback-bus` containers retained their original IDs
and stopped state. The private test environment file was deleted.
