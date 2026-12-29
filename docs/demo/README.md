# Demonstration guide and evidence

Use the [startup instructions](../../README.md#start-from-powershell) for the current application. All identities and records are fictional. Use disposable data for repeatable writes. Use the same domain after a refresh and record which user is selected. Keep stakeholder comments and private source material outside the repository.

## Choose a route

| Route | Mode and starting point | What to check | Evidence and remaining work |
|---|---|---|---|
| D01 | Live HTTP, [first assignment](first-run.md) | Open the January Java Programming session and check the first saved assignment after reload. | Part of the joint D01/D02/D05 evidence below. Independent MariaDB replay open. |
| D02 | Live HTTP, [second assignment and negative check](first-run.md) | Use a different qualified assessor for the second student. Reject an unqualified choice without writing a relationship. | Same historical evidence. Repeat the negative control on MariaDB. |
| D03 | Live HTTP, [management and history](../frontend.md#acceptance-and-d03) | Reject an invalid replacement, preserve the original, replace successfully and terminate without a successor. Compare details and the audit timeline. | [Draft PR #100](https://github.com/JarnoGerrets/assessor-assignment-poc/pull/100), `a2c259f`. Automated test with simulated source data. Joint browser run open under [#35](https://github.com/JarnoGerrets/assessor-assignment-poc/issues/35). |
| D04 | Live HTTP, [partial processing](../http-api.md#ob-05-partial-bulk-is-the-agreed-poc-decision) | Record groups of 3 and 20 before starting. Confirm successful rows persist. Refresh, resolve the failed row and submit only that row with a new idempotency key. | Two automated cases in PR #100, `a2c259f`. Browser, API and MariaDB comparison still open. OB-05 is provisional. |
| D05 | Live HTTP, [domain and restart checks](first-run.md#negative-checks) | Switch to Business, verify that Technology data stays hidden and check the same IDs after restart. | Same historical evidence. Repeat on the current architecture. |
| D06 | Full integration, [exchange walkthrough](exchange.md) | Follow local persistence, Normal, Failure, Silent, recovery and a targeted source change. | [Two recorded runs](exchange-runs.json) at `a9a5e2f`, delivered in [PR #91](https://github.com/JarnoGerrets/assessor-assignment-poc/pull/91). [#45](https://github.com/JarnoGerrets/assessor-assignment-poc/issues/45) closed. |
| D07 | [Dashboard](dashboard.md), [assessors](assessors.md) and [presence](presence.md) | Compare all eight screens and the additional assessor page against the agreed reference. Repeat with a larger group and record the actual size. | Supporting walkthroughs available at `4874b55`. The combined comparison and independent repeat are open under [#46](https://github.com/JarnoGerrets/assessor-assignment-poc/issues/46). |

The first-run rows split the steps of one shared walkthrough for navigation. [Issue #28](https://github.com/JarnoGerrets/assessor-assignment-poc/issues/28) and [the approved review of PR #63](https://github.com/JarnoGerrets/assessor-assignment-poc/pull/63#pullrequestreview-6467601665) report D01, D02 and D05 together. On 22 December 2026 the reviewer tested `e9ff9a3` with SQLite, the emulator, 1,000 source messages and 158 passing automated tests. The reviewer confirmed both assignments, the rejection with unchanged table counts, domain scope and persistence after restart. Keep that evidence separate from the [original identifiers](first-run.md) and current MariaDB checks.

For targeted external changes use [source mutations](mutations.md) with the isolated broker. For UI-only exploration use [example mode](../../README.md#mode-1--example-mode). A preview session cannot establish database persistence or message delivery.

## Acceptance coverage

Use the [contract traceability table](../http-api.md) for the detailed requirements. The table below describes where to look for evidence. It does not sign off the functional design.

| Criterion | Check | Routes |
|---|---|---|
| FO-AC01 | Participation identity, eligibility and one active assignment | D01, D02 |
| FO-AC02 | Session, participant and assessor information | D01, D03, D07 |
| FO-AC03 | Replacement, termination and separate attempts | D03, D06 |
| FO-AC04 | Per-row bulk processing and recovery | D04 |
| FO-AC05 | Local registration, transfer and feedback | D06 |
| FO-AC06 | Revalidation, revision conflicts and retry safety | D02, D03, D04, D06 |
| FO-AC07 | Domain isolation | D05 |
| FO-AC08 | Ended relationships and audit trail | D03, D06 |
| FO-AC09 | Navigation, confirmation, errors and feedback | D01–D07 |
| FO-AC10 | Counts, selection and larger groups | D04, D07 |

FO-AC11 is outside this PoC. Under OB-04 completed sessions block new relationships by default. Under OB-05 each row commits independently. Both remain design decisions to validate.

For each remaining run record the commit, date, mode, synthetic IDs, starting counts, expected and actual results, evidence, differences and independent reviewer. For #35 record the comparison after refresh in `docs/demo/management.md`. For #46 use `docs/demo/checklist.md`. These files are planned deliverables.
