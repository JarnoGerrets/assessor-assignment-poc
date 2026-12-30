# POC-49 deployment rehearsal evidence

The local reports and [PR #116](https://github.com/JarnoGerrets/assessor-assignment-poc/pull/116)
record two isolated Compose environments on 29 December 2026. A and B used
different projects, networks, ports, credentials and volumes. Each had
MariaDB 11.4 with separate migration and runtime users, Service Bus Emulator,
four application containers and an HTTPS/WebSocket reverse proxy. The
simulation applications used fictitious data. See the [deployment guide](../deployment.md)
for reproduction steps.

## Release and verification

| Environment and operation | Image source commit | Verified at (UTC, 29 December) | Elapsed | Result |
| --- | --- | --- | --- | --- |
| A, initialize on a fresh environment | `35bfabad11ed483ba2a8e3a770261d2b70ed28ac` | 20:51:58 | Unrecorded | Migration current, liveness, readiness and functional smoke passed. |
| B, independent fresh deployment | `23ab11de4549c48767e881d5f0f0b2f26fef9b1f` | 20:55:10 | 117.75 s | Migration current, liveness, readiness and functional smoke passed. |
| A, repeat deployment | `35bfabad11ed483ba2a8e3a770261d2b70ed28ac` | 20:56:44 | 49.85 s | Migration and smoke passed. The saved assignment, audit, outbox and feedback snapshot matched. |
| A, controlled migration failure | Baseline with an invalid migration password | Unrecorded | Unrecorded | Migration exited 1. The existing API container and saved snapshot were unchanged. No successful smoke report was created. |
| A, apply successor release | `e50c5e03a094e55ed173d109dea88623c23a7847` | 20:58:04 | 54.59 s | Migration and smoke passed. The saved durable snapshot matched. |
| B, apply same successor release | `e50c5e03a094e55ed173d109dea88623c23a7847` | 20:58:50 | 50.19 s | Migration remained current, smoke passed and images matched A. |
| A, return to compatible earlier release | `35bfabad11ed483ba2a8e3a770261d2b70ed28ac` | 20:58:59 | 48.19 s | Earlier images resumed with the same migration history, passed smoke and matched the saved durable snapshot. |

Smoke creates a test assignment, verifies correlated feedback and terminates
the assignment. The A upgrade and B final reports confirm the same four
running image IDs and the same manifest and configuration digests. Both reports
record successful manifest verification. The saved snapshots were the
comparisons recorded in the PR and cover the sampled application records.
The figures are local report durations.

| Image at `e50c5e0` | Manifest digest | Configuration digest |
| --- | --- | --- |
| API | `sha256:819934e4c8508feac72c3e0b19cd8b0e5eb56a3f4a6da61815a9105a1269e3ec` | `sha256:75ce2050f8983b229937c75be1a2f7965eda3bd3afd77f8008b9eb18151950d9` |
| StudentPublisher | `sha256:f307cca7e9a2757b91e80bfdf4b1bc8de49b2b2bd386420ffb62d2851fb42a74` | `sha256:438d3513f98ea8ca929684566f500b9c4b8ef804b82387972092387f75d730ad` |
| AssessorPublisher | `sha256:463b8402df91f70c762601a63cbb756ccd87bd7230aa2c60cd3b1301fc30967c` | `sha256:ad9bae2a0f0aaf53f380eac4452fa4c0608a566debad799159e4c00289e404bf` |
| AssessmentConsumer | `sha256:86940c3c38af252d8440207b92ab556e93ef03ecba79c74355acf6adf2d612fb` | `sha256:031848fd9c2bf5d2a8fa212281a156b4e65ab1e03d23316e53985b1442e52053` |

## Deployed behavior and recovery

- Ten deployed Chromium checks passed again on B after recovery. They covered
  the dashboard, assessor overview, session and participation navigation,
  demonstration date, restored identity, presence and reconnect, assignment
  results and history, feedback and retries, source mutations and automatic
  terminations. S05 correction and replacement and S07 termination sent their
  processing commands through the API. The browser check observed the S06
  details and the history and audit results. [Browser test](../../tools/validate_deployed_browser.mjs)
- The deployed group check submitted a controlled synthetic roster of 300
  through the browser. The partial-processing check committed 299 and retried
  only the one failed participation, preserving the earlier IDs and revisions.
  The fixture proxy supplied the enlarged roster. [Browser test](../../tools/validate_deployed_browser.mjs)
- During the final B broker outage, an assignment committed with pending
  publication. After the broker returned, background processing confirmed the
  same event while the API process stayed active. MariaDB, consumer and API
  restarts preserved the sampled participation's counts of three assignment
  rows, five audit entries, five outbox rows and five feedback receipts. The
  test checked that the selected transfer retained its event ID and confirmed
  status. Its persistence observation is limited to these counts and the
  selected transfer. [Recovery test](../../tools/verify_rehearsal_recovery.py), [PR #116](https://github.com/JarnoGerrets/assessor-assignment-poc/pull/116)

## Deployment tooling correction

Commit [`6648540`](https://github.com/JarnoGerrets/assessor-assignment-poc/commit/6648540)
updated preflight checks and smoke cleanup while reusing the `e50c5e0`
application image set. In a separate live rehearsal, Normal returned exit 0.
Failure and Silent returned exit 1. Each case left one ended relationship,
two revisions, two audit entries and zero active smoke assignments. All 27
deployment regressions passed, including invalid or missing configuration,
stale assignment scope, ambiguous creation, cleanup timeout and failed
feedback. [PR #116](https://github.com/JarnoGerrets/assessor-assignment-poc/pull/116),
[corrective CI run](https://github.com/JarnoGerrets/assessor-assignment-poc/actions/runs/52629888788)

The [POC-45 validation](poc-45-validation.md) reran local regression checks and
container startup against the integrated source baseline. The deployment
figures above belong to their listed releases. The
[Windesheim handoff](../deployment.md#windesheim-handoff) records the still
required target validation for registry access, Azure Service Bus, Managed
Identity token exchange and the configured deployment runner.
