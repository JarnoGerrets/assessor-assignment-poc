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

These synthetic contracts use version 1 as the development baseline. Production OOAPI compatibility and source versioning remain open. The [listeners](phase-3.md) validate known events and consult current source facts. The central writer enqueues AssignmentStateChanged. The [publisher](assignment-publisher.md) sends the stored JSON to assignment-events with EventId as MessageId. The consumer sends assignment-feedback. The [central feedback listener](assignment-feedback.md) accepts version 1 from AssessmentConsumer. Each reply has its own EventId. Reusing the outgoing EventId on retry leaves individual attempts indistinguishable in version 1.

The resit indicator describes an individual attempt, not the intended purpose of an empty session. The minimum assessor count per session remains a deferred design decision.
