namespace AssessorAssignment.Api.Responses;

public sealed record TransferResponse
{
    public Guid ParticipationId { get; init; }
    public long Revision { get; init; }
    public Guid? EventId { get; init; }

    public required string Status { get; init; }

    public DateTimeOffset? LastUpdatedAt { get; init; }
    public DateTimeOffset? FeedbackReceivedAt { get; init; }

    public string? ErrorCode { get; init; }
    public string? ErrorMessage { get; init; }

    public bool RetryAllowed { get; init; }
}