namespace AssessorAssignment.Api.Responses;

public sealed record HistoryResponse
{
    public Guid ParticipationId { get; init; }
    public StudentRef? Student { get; init; }

    public long Revision { get; init; }

    public required IReadOnlyList<AssignmentResponse> Assignments { get; init; }
    public required IReadOnlyList<AuditEntryResponse> Audit { get; init; }
}