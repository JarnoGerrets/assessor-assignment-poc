# Performance and concurrency

The [fixed application revision](README.md#scope-and-application-baseline)
ran on a Windows 11 development workstation with an AMD Ryzen AI 7 350
(8 cores, 16 logical processors), 24.7 GB physical memory and Docker
Desktop's Linux engine. MariaDB was 11.4.10. Benchmarks and diagnostic
observations have different boundaries. Timing excludes general prerequisite
installation. The PoC has no acceptance threshold for these measurements.

## Exclusive measurements

The [writer benchmark](planning-measurements.md) reproduced the archived
workload boundaries with one warmup and three measured repetitions per
workload. The 300-row median was 2,951.61 ms. For 300 Technology rows plus one
Business row it was 2,974.12 ms overall and 13.96 ms to Business completion.
The 4,506 measured rows committed with zero database retries, deadlocks or
lock timeouts. Those are writer and database observations over synthetic
in-process source responses.

In the separate exclusive loopback HTTP series, the medians were 23.30 ms
for one row, 46.46 ms for three and 299.41 ms for 20. Simultaneous distinct
same-session requests both committed, with a median 38.89 ms to the last
response. Simultaneous writes to one participation produced one commit and
one expected revision conflict in each run, with a median 35.23 ms.
Use the [writer CSV](planning-measurements.csv) and
[HTTP CSV](live-group-measurements.csv) for the raw observations and ranges.

## Live chain observations

These are individual diagnostic observations taken while other QA work was
active. Each scenario includes actual MariaDB and describes its browser,
loopback HTTP and broker boundaries separately.

| Workload | Observed outcome and timing | Boundary and evidence |
| --- | --- | --- |
| Browser management, one participation across four revisions | Assign 126 ms, replace 209 ms, correct 191 ms, terminate 128 ms | From Playwright click start until both the click and response headers were available. Four individual observations. [Browser lifecycle](browser-results.md#supplemental-browser-lifecycle) |
| D04 groups of 3 and 20 with one ineligible row | Final run POST 233 / 255 ms, targeted retry 44 / 45 ms | One sample per group. Partial batch timing spans request preparation through response headers. One-row retry timing starts at the browser click and ends once the click and headers are available. [Demonstration](demonstration-results.md) |
| Publication and feedback for browser create, replace, correct and terminate events | 89–185 ms publication and 205–431 ms feedback receipt | From each event's actual creation timestamp. One sample per action, all four confirmed. [Clock CSV](browser-clock.csv) |
| Technology 300 plus Business 1 over HTTP | Bulk response 6.910 s, individual response 0.306 s. All 301 confirmed, zero final publication errors, 303 publish attempts | Both launch together. About 43.4 processed bulk rows per second over the POST boundaries. Controlled 300-participant source fixture, real source hosts and emulator. [Broker load](integration-results.md#real-broker-load-observation) |
| Same integrated run through broker and feedback | First and last publication at 1.190 and 18.340 s. First poll observing 301 consumer deliveries at 22.059 s. First and last receipts at 1.503 and 26.285 s | All offsets start when the two POSTs launch. Two retries coincided with emulator throttling. [Broker load](integration-results.md#real-broker-load-observation) |
| Browser 300 and partial 299/300 | 300 successful in the group case. In the injected lock-error case, the targeted retry committed the one failed row and preserved the original 299 assignment IDs and revisions. | Controlled source proxy roster and a temporary MariaDB trigger. The browser suite recorded outcomes, without per-batch timing. [Deployed browser](browser-results.md#committed-deployed-browser-suite) |
| Broker outage and recovery | Pending event confirmed after recovery in the same API process. Overall verification 143.02 s, including the later MariaDB, consumer and API restarts. | Inclusive harness time. The broker-only recovery interval was not separately timed by this harness. [Deployment](deployment.md) |
| SignalR same-domain and unrelated-domain observers | Assignment change produced one hint and one roster GET in the same-domain observer and zero hints and zero API GETs in the unrelated-domain observer. Presence-only join caused zero API GETs in the observer. | Actual WSS frames and route reads. The competing update reduced an open two-item proposal to one and required review. [Browser evidence](browser-results.md#assessor-overview-and-competing-proposal) |

## Historical comparison boundaries

The [phase 5 series](../archive/phase-5.md#planning-peak-on-23-december-2026)
measured the writer phase with in-process synthetic HTTP responses and fresh
databases. Its SQLite baseline, MariaDB comparison and current application
SHA are different revisions. The archived writer timer excludes browser
rendering and asynchronous publication. The current live 300-plus-1 and browser
samples use HTTP, source-host serialization, transport, real broker activity
and possibly other host load. Separate database-only elapsed time was not
isolated for those observations. Comparing their durations directly with the
archived writer medians would mix those boundaries.

The [historical dashboard run](../archive/demo/dashboard.md#poc-37-live-checks--28-december-2026)
reported 7,771 ms to the 300-row response and 29,138 ms through 300
confirmations while the .NET suite overlapped. Its bulk browser request and
dashboard observation differ from the current concurrent 300-plus-1 POSTs.
The [prior deployment rehearsal](../deployment-rehearsals.md#deployed-behavior-and-recovery)
corroborates the 299/300 result at an earlier image revision. The pinned
baseline repeats the active ID and revision comparison. The observations
establish correctness in their measured scopes. They do not establish the
direction of a performance change across revisions.
