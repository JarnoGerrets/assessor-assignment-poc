namespace AssessorAssignment.Api.Responses;

public sealed record AuditEntryResponse
{
    public Guid AuditId { get; init; }
    public Guid AssignmentId { get; init; }

    public required string Action { get; init; }
    public required ActorResponse Actor { get; init; }

    public DateTimeOffset OccurredAt { get; init; }

    public string? Reason { get; init; }
    public Guid? SourceEventId { get; init; }
}