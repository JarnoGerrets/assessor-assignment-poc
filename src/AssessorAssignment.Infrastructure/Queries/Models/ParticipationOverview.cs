using AssessorAssignment.Contracts.Sources;

namespace AssessorAssignment.Infrastructure.Queries.Models;

public sealed record ParticipationOverview
{
    public Guid ParticipationId { get; init; }
    public Guid SessionId { get; init; }
    public Guid StudentId { get; init; }

    public string? StudentNumber { get; init; }
    public string? StudentFirstName { get; init; }
    public string? StudentLastName { get; init; }

    public EnrollmentState EnrollmentStatus { get; init; }
    public bool IsResit { get; init; }

    public Guid? AssignmentId { get; init; }
    public Guid? AssessorId { get; init; }

    public string? EmployeeNumber { get; init; }
    public string? AssessorFirstName { get; init; }
    public string? AssessorLastName { get; init; }

    public bool? IsCertified { get; init; }
    public bool? IsQualified { get; init; }

    public DateTimeOffset? StartedAt { get; init; }
    public string? AssignedBy { get; init; }

    public long Revision { get; init; }
    public bool HasEligibleCandidate { get; init; }
}
