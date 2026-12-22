namespace AssessorAssignment.Api.Responses;

public sealed record RowResult
{
    public int RowIndex { get; init; }
    public Guid ParticipationId { get; init; }

    public StudentRef? Student { get; init; }

    public required string Status { get; init; }
    public string? ErrorCode { get; init; }
    public required string Message { get; init; }

    public Guid? AssignmentId { get; init; }
    public long? CurrentRevision { get; init; }

    public TransferResponse? Transfer { get; init; }
}