using AssessorAssignment.Contracts.Enums;

namespace AssessorAssignment.Infrastructure.Queries.Models;

public sealed record SessionOverview
{
    public Guid SessionId { get; init; }

    public Guid AssessmentId { get; init; }
    public required string AssessmentCode { get; init; }
    public required string AssessmentName { get; init; }

    public Guid DomainId { get; init; }
    public required string DomainName { get; init; }

    public AssessmentType Type { get; init; }
    public AssessmentSessionStatus Status { get; init; }

    public DateTimeOffset? StartsAt { get; init; }
    public DateTimeOffset? Deadline { get; init; }

    public int EnrolledParticipantCount { get; init; }
    public int ValidAssignmentCount { get; init; }
    public bool HasIncompleteAssignments { get; init; }
}