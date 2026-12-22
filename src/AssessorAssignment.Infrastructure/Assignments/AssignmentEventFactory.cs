using AssessorAssignment.Contracts.Common;
using AssessorAssignment.Contracts.Outgoing;
using AssessorAssignment.Domain.Models;
using AssessorAssignment.Infrastructure.Persistence.Entities;
using AssessorAssignment.Infrastructure.Queries.Models;

namespace AssessorAssignment.Infrastructure.Assignments;

public static class AssignmentEventFactory
{
    public static OutboxMessage Create(CandidateContext participation, Assignment? activeAssignment, long revision, DateTimeOffset occurredAt)
    {
        var data = new AssignmentStateChanged(participation.ParticipationId, participation.StudentId, participation.SessionId, activeAssignment?.Id, activeAssignment?.AssessorId, activeAssignment is not null, revision);

        var envelope = new EventEnvelope<AssignmentStateChanged>(Guid.NewGuid(), nameof(AssignmentStateChanged), 1, occurredAt, "assignment-service", data);

        return new OutboxMessage
        {
            EventId = envelope.EventId,
            ParticipationId = participation.ParticipationId,
            Revision = revision,
            EventType = envelope.EventType,
            Payload = EventJson.Serialize(envelope),
            CreatedAt = occurredAt
        };
    }
}