namespace AssessorAssignment.Api.Responses;

public sealed record CandidatesResponse
{
    public Guid ParticipationId { get; init; }
    public required string Purpose { get; init; }

    public long CurrentRevision { get; init; }
    public Guid? ActiveAssignmentId { get; init; }

    public required IReadOnlyList<AssessorRef> Items { get; init; }

    public int TotalCount => Items.Count;

    public string? UnavailableReason { get; init; }
}