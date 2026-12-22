namespace AssessorAssignment.Infrastructure.Assignments.Models;

public sealed record TerminateAssignmentCommand : AssignmentCommand
{
    public required Guid ExpectedActiveAssignmentId { get; init; }

    public required string Reason { get; init; }
}