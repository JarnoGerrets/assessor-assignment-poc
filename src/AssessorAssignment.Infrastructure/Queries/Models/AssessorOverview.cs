using AssessorAssignment.Contracts.Sources;

namespace AssessorAssignment.Infrastructure.Queries.Models;

public sealed record AssessorOverview
{
    public Guid AssessorId { get; init; }

    public required string EmployeeNumber { get; init; }

    public required string DisplayName { get; init; }

    public bool IsCertified { get; init; }

    public required IReadOnlyList<AssessmentFacts> QualifiedAssessments { get; init; }

    public int ActiveAssignmentCount { get; init; }
}