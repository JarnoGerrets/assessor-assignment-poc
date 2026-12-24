using AssessorAssignment.Contracts.Sources;

namespace AssessorAssignment.Infrastructure.Queries.Models;

public sealed record SessionOverview
{
    public Guid SessionId { get; init; }

    public Guid AssessmentId { get; init; }
    public required string AssessmentCode { get; init; }
    public required string AssessmentName { get; init; }

    public Guid DomainId { get; init; }
    public required string DomainName { get; init; }

    public SessionType Type { get; init; }
    public SessionState Status { get; init; }

    public DateTimeOffset? StartsAt { get; init; }
    public DateTimeOffset? Deadline { get; init; }

    public int EnrolledParticipantCount { get; init; }
    public int ValidAssignmentCount { get; init; }
    public int ActiveAssignmentCount { get; init; }
    public bool HasInvalidAssignment { get; init; }
    public bool HasFailedTransfer { get; init; }
    public bool HasUnconfirmedTransfer { get; init; }
    public bool HasIncompleteAssignments { get; init; }
}
