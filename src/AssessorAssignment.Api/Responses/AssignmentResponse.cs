namespace AssessorAssignment.Api.Responses;

public sealed record AssignmentResponse
{
    public Guid AssignmentId { get; init; }
    public Guid ParticipationId { get; init; }

    public required AssessorRef Assessor { get; init; }

    public DateTimeOffset StartedAt { get; init; }
    public required ActorResponse AssignedBy { get; init; }

    public DateTimeOffset? EndedAt { get; init; }
    public ActorResponse? EndedBy { get; init; }
    public string? EndReason { get; init; }
}