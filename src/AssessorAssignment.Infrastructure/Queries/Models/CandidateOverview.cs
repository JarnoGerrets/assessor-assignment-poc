namespace AssessorAssignment.Infrastructure.Queries.Models;

public sealed record CandidateOverview
{
    public Guid AssessorId { get; init; }
    public required string EmployeeNumber { get; init; }
    public required string DisplayName { get; init; }
}