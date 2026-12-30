# Exclusive writer and HTTP measurements

The application revision was
`231f335532f1f545491a184148c7510ec023275d`, a detached checkout with the
unchanged Release build. The Windows 11 host had an AMD Ryzen AI 7 350
(8 cores, 16 logical processors) and 24.7 GB physical memory. Docker Desktop
reported 16 logical CPUs and 12.02 GB memory for its Linux x86-64 engine.
The benchmark used .NET SDK 10.0.405 and a MariaDB 11.4.10 InnoDB container
in `assessor-p46-performance`, exposed only on `127.0.0.1:3345`. It
initialized a new named volume in 11.57 s at 02:45:32 CET. The
resolved local MariaDB image ID was
`sha256:3b4dfcc32247eb07adbebec0793afae2a8eafa6860ec523ee56af4d3dec42f7f`.
The measurements were scheduled after the other QA workloads finished.

## Writer workload

The unchanged [PlanningPeakTests](../../../tests/AssessorAssignment.Tests/Api/PlanningPeakTests.cs)
record one single-row warmup followed by three repetitions of each of the
same five workloads as the [phase 5 series](../archive/phase-5.md#planning-peak-on-23-december-2026).
Each group creates a fresh migrated MariaDB schema. Scoped writers use typed
clients with synthetic in-process source responses and distinct eligible
participations. The first student lookup waits until the independent writers
have started. The total starts before the first writer call and ends once all
writers finish. The Business wait and completion are offsets on that same
clock. Verification and schema creation are outside the timer. The clock
includes the real MariaDB writes over pooled loopback TCP. SignalR hints are
measured at the queue, before dispatch. The writer route covers neither
browser rendering nor broker publication and feedback.

| Workload | Current total median and range, ms | Phase 5 MariaDB median and range, ms | Phase 5 SQLite median, ms | Current committed / failed per repetition | Source requests / hints per repetition | Current committed rows/s at median |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| One | 12.98 (11.54–20.19) | 17.84 (17.31–37.65) | 40.08 | 1 / 0 | 2 / 1 | 77.04 |
| Technology 300 | 2,951.61 (2,930.39–4,114.14) | 4,307.16 (4,259.37–5,942.21) | 7,069.24 | 300 / 0 | 2 / 1 | 101.64 |
| Technology 300 + Business 1 | 2,974.12 (2,923.17–3,360.51) | 4,614.68 (4,259.41–5,585.59) | 7,895.61 | 301 / 0 | 4 / 2 | 101.21 |
| Two domains of 300 | 3,204.27 (3,203.45–3,244.50) | 5,325.86 (4,889.30–5,772.42) | 14,363.03 | 600 / 0 | 4 / 2 | 187.25 |
| Five domains of 60 | 819.52 (764.30–860.65) | 1,296.15 (1,155.80–1,415.01) | 6,665.74 | 300 / 0 | 10 / 5 | 366.07 |

The test passed with 4,506 measured rows committed across 15 samples. Database
checks verified active assignment IDs, revision 1, audit linkage and outbox
rows for each workload. The telemetry recorded zero retries, zero deadlocks
and zero lock timeouts, including the 545.97 ms warmup. In the 300-plus-1
case, Business issued its first source request at median 1.74 ms
(1.11–3.01 ms) and finished at median 13.96 ms (13.07–14.29 ms).
The historical MariaDB Business medians were 1.27 ms and 17.57 ms. The
current Business request finished while Technology was still processing in
all three samples. [Current writer samples](planning-measurements.csv),
[archived sample series](../archive/phase-5-measurements.csv).

The 300-row median differed from the archived instrumented MariaDB series
by 1,355.55 ms. Both used the same workload code, MariaDB version, Windows
host OS and .NET SDK. The archive establishes the earlier MariaDB application
revision `1ab127c` and SQLite benchmark revision `f73905f`. Historical
hardware, Docker resource allocation and concurrent workstation activity
are unverified. The current writer adds session checking and outbox signaling,
and the outbox schema has additional columns and a different publication
index. The current first 300-row sample took 4,114.14 ms, versus 2,951.61
and 2,930.39 ms in the following rounds despite zero write retries. That
within-run variation and the large one-row warmup show the sensitivity of
this sample to execution conditions. The available observations cannot
attribute the difference to the newer code. The SQLite results also used
unpooled file access and different locking. Separate database-only elapsed
times were outside both writer measurements.

## Live HTTP groups and same-session concurrency

The supplemental [measurement driver](measure_live_groups.py) ran the real
API and both source simulators with standard 29-participant fixture data and
broker disabled. Each of three rounds started a new API and migrated MariaDB
schema with one warmup write. Both source processes stayed up through all
three rounds. Each timer started at the client HTTP call and stopped after the
complete response body. The concurrent interval spans the first client
start through the last response across two POSTs. Fixture reads,
assertions and SQL verification were outside the timed interval. Two client
threads departed the same barrier in the concurrent cases.

| Workload | Median and range across 3 rounds, ms | Committed / failed each time | POSTs / student requests / assessor requests |
| --- | ---: | ---: | ---: |
| Individual | 23.30 (22.73–36.32) | 1 / 0 | 1 / 1 / 1 |
| Group of 3 | 46.46 (45.16–64.29) | 3 / 0 | 1 / 1 / 1 |
| Group of 20 | 299.41 (267.78–326.53) | 20 / 0 | 1 / 1 / 1 |
| Concurrent distinct participations in the same session | 38.89 (37.76–40.22) | 2 / 0 | 2 / 2 / 2 |
| Concurrent writes to the same participation | 35.23 (32.76–38.50) | 1 / 1 | 2 / 2 / 2 |

Across each round the database contained 28 expected active assignment IDs,
28 audits, 28 revisions, 28 pending outbox rows and no feedback receipts.
The same-participation loser returned `revisionConflict` at revision 1 with
the winner's assignment ID. The three warmup POSTs ranged from 225.32 to
290.08 ms. These HTTP samples use distinct boundaries from the writer table
and the browser's injected 299/300 case. [Live HTTP samples](live-group-measurements.csv).

## Run record and cleanup

| Command or operation | Start (CET, 30 December 2026) | Elapsed | Exit | Observation |
| --- | --- | ---: | ---: | --- |
| Filtered Release `dotnet test` | 02:51:59.670 | 42.34 s | 0 | One test passed, zero failed or skipped. One warmup and 15 measured samples. |
| Initial `measure_live_groups.py` | 02:52:42.052 | 8.43 s | 1 | Supplemental driver omitted the required source timeout settings. Startup stopped before measurements. Raw error retained. |
| Corrected `measure_live_groups.py` | 02:53:16.763 | 20.28 s | 0 | Used the baseline harness's 10-second source settings. All three rounds passed with 15 measured and three warmup observations. |
| Dedicated Compose teardown | 02:54:08.443 | 4.34 s | 0 | Removed the checked project-scoped container, volume, network and test credential. Verified zero matching resources or listeners on port 3345. |

The exclusive measurement window ran for approximately 1 min 37 s from
the writer command start through the final HTTP rerun. Raw logs and the TRX
remain in the performance checkout's ignored `.artifacts` directory. Only the
aggregate samples and supplemental driver are included here.

## Reproduction

Run the following from the baseline checkout after a Release build. Use a
fresh project with the reserved loopback port and verify both are unused.
The supplemental HTTP script lives in the report checkout and imports the
baseline tools from the working directory. Use the report
[path variables](README.md#reproduce-the-verification).

```powershell
$env:COMPOSE_PROJECT_NAME = 'assessor-p46-performance'
$env:ASSIGNMENT_TEST_PORT = '3345'
$env:ASSIGNMENT_TEST_PASSWORD = [guid]::NewGuid().ToString('N')
$env:PLANNING_RUNS = '3'
New-Item -ItemType Directory -Force .artifacts | Out-Null
docker compose -p assessor-p46-performance -f infrastructure/docker-compose.mariadb-test.yml up -d --wait
dotnet test -c Release --no-build --filter FullyQualifiedName~PlanningPeakTests --logger 'console;verbosity=detailed'
python (Join-Path $evidenceRoot 'measure_live_groups.py') .artifacts/live-group-measurements.csv
docker compose -p assessor-p46-performance -f infrastructure/docker-compose.mariadb-test.yml down --volumes
```

The [live-chain measurements](performance.md#live-chain-observations) record
the different browser, broker and transfer timing boundaries.
