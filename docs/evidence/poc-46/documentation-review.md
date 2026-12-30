# Documentation and acceptance source review

The review used the integrated POC-45 documentation on
`231f335532f1f545491a184148c7510ec023275d`. The top-level README, setup and
container instructions cover the example adapter, Live HTTP and Full
integration. The source ownership shown in the architecture diagrams agrees
with the real HTTP lifecycle and the absence of local source tables in its
MariaDB snapshot. The application migrations and rehearsal snapshot agree
with the data model's relationships, revision history, outbox and feedback
tables. The documented assignment and domain rules were cross-checked against
the lifecycle and contract regressions. The emulator configuration separates
the four topics and their expected subscriptions, consistent with the
messaging contract and broker probe.

The static pass scanned 45 Markdown files (README and `docs/**/*.md`), excluding
fenced code and external URLs. It matched 594 inline relative file paths and
heading anchors and reported zero unmatched references. It covered the
relative screenshot assets, evidence documents and reproduction links. Eight
Mermaid blocks in the current architecture and data model were checked as
source for component and persistence references. Those eight blocks and four
archived blocks also parsed and rendered valid SVG in Mermaid 11.17.2 and
Chromium 145.0.7632.6. The browser check called `mermaid.parse` and
`mermaid.render` for each fenced block and checked the SVG document root.
It exited 0 in 3.66 s at 02:37:16 CET. Historical screenshots remain
associated with the original evidence date and application revision.

## Functional acceptance and human review

| Record | Evidence and scope | Open work |
| --- | --- | --- |
| Issue #35 and PR #100 | PR #100 records three management API tests for D03/D04 using MariaDB and simulated source facts, reviewed on `4a7a79e83f50a8dcaea011a05df2f609856b819c`. Issue #35 is closed and its joint acceptance checklist was unchecked. | Joint comparison of the S05/S06/S07 and bulk browser flow with API and MariaDB after refresh. [Issue #35](https://github.com/JarnoGerrets/assessor-assignment-poc/issues/35), [PR #100](https://github.com/JarnoGerrets/assessor-assignment-poc/pull/100) |
| Issue #35, PRs #67 and #68 | Historical CI ran the batch rules on `3f21a17` and the S06 history API on `5b39bbe`. Both PRs directed integrated browser verification to issue #35. | Keep these implementation checks linked to their original revisions. [PR #67](https://github.com/JarnoGerrets/assessor-assignment-poc/pull/67), [PR #68](https://github.com/JarnoGerrets/assessor-assignment-poc/pull/68) |
| Issue #46, PRs #101 and #103 | Issue #46 is open and its joint review checklist was unchecked. PR #101 records the technical guide and tests on `4874b55`. PR #103 integrated the navigation change that places `Toewijzingen` within `Toetsmomenten`. Its implementation review approved `8f0cc8f`. | Bas and Jarno compare D01–D07 and all eight screens with the approved reference, including keyboard, history, feedback and larger cohorts. One reviewer repeats the routes independently. [Issue #46](https://github.com/JarnoGerrets/assessor-assignment-poc/issues/46), [PR #101](https://github.com/JarnoGerrets/assessor-assignment-poc/pull/101), [PR #103](https://github.com/JarnoGerrets/assessor-assignment-poc/pull/103) |
| Historical independent review, PR #63 | A reviewer reports running 158 tests and the local full chain with SQLite and the emulator on `e9ff9a3` on 22 December 2026. | Treat it as corroboration on the earlier storage architecture. [PR #63 review](https://github.com/JarnoGerrets/assessor-assignment-poc/pull/63#pullrequestreview-6467601665) |
| Historical D06, PR #91 | Two emulator walkthroughs on `a9a5e2f` are linked from the current D06 guide. | Use the current report's new messaging record for the integrated baseline. [PR #91](https://github.com/JarnoGerrets/assessor-assignment-poc/pull/91) |

Human completion checklist

- Repeat from the starting state in the [demonstration guide](../../demo/README.md)
  and record the full revision, environment, starting data, observed outcome
  and the reviewer.
- Compare the live browser, HTTP and database for D03 and D04. Review OB-04
  for completed-session eligibility and obtain a decision on provisional
  partial bulk processing (OB-05).
- Compare S01–S08 and `Beoordelaars` to the agreed screen design. Record
  deviations and an independent route replay for issue #46.
- Record sign-off through the project's human review process. Keep stakeholder
  feedback and participant information in the team's private record.
