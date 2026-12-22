namespace AssessorAssignment.Infrastructure.Assignments.Models;

public sealed record ReplaceAssignmentCommand : AssignmentCommand
{
    public required Guid ReplacementAssessorId { get; init; }
    public required Guid ExpectedActiveAssignmentId { get; init; }

    public required bool IsCorrection { get; init; }
    public required string Reason { get; init; }
}