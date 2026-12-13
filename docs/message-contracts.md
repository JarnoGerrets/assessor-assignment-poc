# Shared Message Contracts

## Purpose

The AssessorAssignment.Contracts library defines shared
message structures for communication between the central
application and simulated external systems.

The library is independent of messaging infrastructure
and database technologies.

## Event Envelope

All events use a common generic envelope containing:

- EventId: unique event identifier.
- EventType: identifies the payload type.
- SchemaVersion: message schema version.
- OccurredAt: event timestamp.
- Source: publishing application.
- Data: event-specific payload.

## Incoming Events

| Event | Purpose |
|---|---|
| DomainUpserted | Educational domain information |
| StudentUpserted | Student reference data |
| AssessmentUpserted | Assessment definitions |
| AssessmentSessionUpserted | Assessment sessions |
| ParticipationUpserted | Enrolments and withdrawals |
| AssessorUpserted | Assessor reference data |
| AssessorQualificationUpserted | Assessment-specific qualifications |

## Outgoing Events

| Event | Purpose |
|---|---|
| AssignmentStateChanged | Current individual assignment state |

Assignment state changes support creation, replacement
and termination. Revisions identify successive states
of an individual participation.

## Feedback Events

| Event | Purpose |
|---|---|
| AssignmentProcessingResult | External processing confirmation or failure |

Processing feedback references the original event identifier
and assignment revision.

## Serialisation

- JSON message format.
- CamelCase property names.
- String-based enumerations.
- GUID-based identifiers.
- DateTimeOffset timestamps.
- Shared serialisation configuration.

## Testing

Automated unit tests validate serialisation, deserialisation,
nullable assignment values, event metadata and malformed JSON
handling.

## Limitations

These contracts are provisional and intended for the proof
of concept. They are not verified production OOAPI schemas.

Business rule validation, source record versioning,
duplicate detection and message processing are handled
separately during application development.
