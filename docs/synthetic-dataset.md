# Synthetic Demonstration Dataset

## Purpose

`SimulationData` provides reproducible fictional source records for the two
source applications and automated tests. The central API reads current data
over HTTP. In full integration mode, source events prompt affected assignments
to be checked again against those HTTP sources. See the [source contracts](contracts/source-apis.md).

| Entity | Quantity |
|---|---:|
| Domains | 5 |
| Students | 250 |
| Assessors | 25 |
| Assessments | 15 |
| Assessment sessions | 30 |
| Assessment participations | 600 |
| Assessor qualifications | 75 |
| Total source events | 1,000 |

## Scenarios

- Scheduled and submission-based assessments, including one completed session.
- Students participating across educational domains.
- Regular attempts and resits within the same session (45 enrolled resit participations).
- 570 enrolled and 30 withdrawn participations.
- Qualified and unqualified assessor/assessment pairs, independently of certification.
- 40 eligible and 35 ineligible assessor/assessment combinations under the simulated flags.

Identifiers are deterministic. Qualification relationships use the assessor
and assessment pair as their key. The generator's fixed dates and groupings
support repeatable demonstrations. See [local setup](setup.md) for the reference
date used by the dashboard and assessment session filters.

The assessor source supplies certification and qualification flags. The
simulation represents their current validity through those flags. A
[targeted source mutation](demo/README.md) changes the running source's
in-memory data. The central demo directory supplies the fictional identities.
See the [business rules](business-rules.md) for the effects of domain scope,
source changes and session status on assignments.

Dataset tests check counts, identifiers, relationships, mixed sessions,
cross-domain participations and qualifications. The [testing guide](testing.md)
describes the separate assignment and integration suites.
