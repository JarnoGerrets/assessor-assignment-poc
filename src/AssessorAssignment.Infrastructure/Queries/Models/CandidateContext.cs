using AssessorAssignment.Contracts.Enums;

namespace AssessorAssignment.Infrastructure.Queries.Models;

public sealed record CandidateContext
{
    public Guid ParticipationId { get; init; }
    public Guid StudentId { get; init; }
    public Guid SessionId { get; init; }
    public Guid AssessmentId { get; init; }

    public EnrollmentStatus EnrollmentStatus { get; init; }
    public AssessmentSessionStatus SessionStatus { get; init; }

    public bool StudentExists { get; init; }

    public Guid? ActiveAssignmentId { get; init; }
    public Guid? CurrentAssessorId { get; init; }

    public long Revision { get; init; }
}