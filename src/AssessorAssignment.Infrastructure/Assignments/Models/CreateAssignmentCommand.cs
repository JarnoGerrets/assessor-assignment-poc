namespace AssessorAssignment.Infrastructure.Assignments.Models;

public sealed record CreateAssignmentCommand
{
    public required Guid ParticipationId { get; init; }
    public required Guid AssessorId { get; init; }
    public required long ExpectedRevision { get; init; }

    public required Guid DomainId { get; init; }
    public required Guid UserId { get; init; }
}