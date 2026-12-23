# Synthetic Demonstration Dataset

## Purpose

SimulationData provides deterministic synthetic source data for mock applications and automated tests. The central application must receive source data through the service bus rather than reference this library.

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

Identifiers are deterministic using SHA-256-based hashing. Qualification relationships use the assessor/assessment pair as their key. The fixture uses fixed dates and synthetic groupings for generation only; these are not student ownership rules or validated production volumes.

The external source supplies certification and current qualification flags. Expiration dates are not simulated separately. [Targeted source mutations](demo/mutations.md) change only a running source. The central demo directory supplies simulated users. Cancellation has no automatic termination policy.

Automated tests validate fixture quantities, identifiers, relationships, mixed sessions, cross-domain participation and qualification scenarios. They do not validate the central application's business logic.
