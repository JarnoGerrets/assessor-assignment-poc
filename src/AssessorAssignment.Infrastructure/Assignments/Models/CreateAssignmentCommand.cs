namespace AssessorAssignment.Infrastructure.Assignments.Models;

public sealed record CreateAssignmentCommand : AssignmentCommand
{
    public required Guid AssessorId { get; init; }
}