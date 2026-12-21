namespace AssessorAssignment.Infrastructure.Queries.Models;

public sealed record CandidateEligibility
{
    public bool IsCertified { get; init; }
    public bool IsQualifiedForAssessment { get; init; }
}