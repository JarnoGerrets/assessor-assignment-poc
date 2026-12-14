# Shared Message Contracts

## Purpose

The AssessorAssignment.Contracts library defines provisional PoC messages shared by the central application and simulated external systems. It is independent of messaging infrastructure and database technologies.

## Event envelope

All messages use EventId, EventType, SchemaVersion, OccurredAt, Source and an event-specific Data payload. JSON uses camelCase names and string enumerations. Identifiers are GUIDs; timestamps use DateTimeOffset.

## Incoming events

| Event | Purpose |
|---|---|
| DomainUpserted | Educational domain reference data |
| StudentUpserted | Student identity; no exclusive domain |
| AssessmentUpserted | Assessment definition and its domain |
| AssessmentSessionUpserted | Session, scheduled time or deadline, type and status |
| ParticipationUpserted | Student/session relationship, enrolment status and individual resit indicator |
| AssessorUpserted | Assessor identity and externally supplied certification flag |
| AssessorQualificationUpserted | Assessor/assessment pair and externally supplied qualification flag |

A student can participate across domains. Domain scope is derived from the assessment. Sessions may contain regular attempts and resits together. Session status is Scheduled, Completed or Cancelled; participation status is Enrolled or Withdrawn.

Certification and assessment-specific qualification are separate externally supplied facts. The source must communicate changes, including expiration or revocation; the PoC does not manage qualification administration or require validity dates.

## Outgoing and feedback events

AssignmentStateChanged publishes the current individual assignment state and its revision. AssignmentRequirementMet remains a boolean, not an assessment-release decision. AssignmentProcessingResult reports processing success or failure and references the original event and revision. Missing confirmation is not proof of failure.

## Limitations

These are synthetic contracts, not verified production OOAPI schemas. Source record versioning, full schema validation, business rules and integration processing remain outstanding. The incoming schema was revised before central implementation; do not mix messages published before and after the revision. Reset the local emulator and republish the dataset. SchemaVersion 1 is the new development baseline, not a backward-compatible production contract.

The resit indicator describes an individual attempt, not the intended purpose of an empty session. The minimum assessor count per session remains a deferred design decision.
