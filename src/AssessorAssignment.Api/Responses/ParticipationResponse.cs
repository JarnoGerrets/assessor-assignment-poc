namespace AssessorAssignment.Api.Responses;

public sealed record ParticipationResponse
{
    public Guid ParticipationId { get; init; }
    public Guid StudentId { get; init; }
    public Guid SessionId { get; init; }

    public StudentRef? Student { get; init; }

    public required string EnrollmentStatus { get; init; }
    public bool IsResit { get; init; }

    public AssignmentResponse? ActiveAssignment { get; init; }

    public long Revision { get; init; }

    public required string AssignmentValidity { get; init; }
    public required IReadOnlyList<string> AvailableActions { get; init; }
    public required TransferResponse Transfer { get; init; }
}