# Synthetic Demonstration Dataset

## Purpose

The SimulationData project provides a consistent,
deterministic dataset for simulated external applications.

All data is synthetic and independent of any actual
educational institution or production environment.

## Dataset Overview

| Entity | Quantity |
|---|---:|
| Domains | 5 |
| Students | 250 |
| Assessors | 25 |
| Assessments | 15 |
| Assessment sessions | 30 |
| Assessment participations | 600 |
| Assessor qualifications | 75 |

## Demonstration Scenarios

- Regular assessment sessions and resits.
- Scheduled and submission-based assessments.
- Enrolled and withdrawn students.
- Assessment-specific assessor qualifications.
- Expired and inactive qualifications.
- Assessors without valid certification.
- Multiple educational domains.

## Deterministic Identifiers

Entity identifiers are generated deterministically using
SHA-256-based hashing.

This ensures consistent identifiers across application
executions and simulated source systems.

## Architectural Boundaries

The SimulationData project is intended exclusively for
mock applications and automated tests.

The central application must not reference this project.
External source data must be received through the
service bus.

## Automated Validation

Thirteen automated dataset integrity tests verify:

- Expected entity quantities.
- Deterministic and unique identifiers.
- Referential integrity.
- Absence of duplicate enrolments.
- Consistent domain relationships.
- Representative qualification scenarios.

## Limitations

Dataset quantities and structures are synthetic design
choices rather than validated production volumes.

The dataset uses fixed assessment dates and qualification
validity periods.

Runtime source mutations, cancelled sessions and simulated
application users will be introduced separately.

These tests do not validate the business logic of the
central assessor assignment application.
