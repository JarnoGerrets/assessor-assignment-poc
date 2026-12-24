namespace AssessorAssignment.Api.Responses;

public sealed record AssessorOverviewResponse
{
    public Guid AssessorId { get; init; }

    public required string EmployeeNumber { get; init; }

    public required string DisplayName { get; init; }

    public bool IsCertified { get; init; }

    public required IReadOnlyList<AssessmentRef> QualifiedAssessments { get; init; }

    public int ActiveAssignmentCount { get; init; }
}