using AssessorAssignment.Infrastructure.Persistence.Entities;

namespace AssessorAssignment.Infrastructure.Assignments.Models;

public sealed record AssignmentWriteResult
{
    public required Guid ParticipationId { get; init; }
    public Guid? AssignmentId { get; init; }
    public long? Revision { get; init; }

    public required string Status { get; init; }
    public string? ErrorCode { get; init; }

    public OutboxMessage? Transfer { get; init; }
}