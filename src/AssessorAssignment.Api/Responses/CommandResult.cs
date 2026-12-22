namespace AssessorAssignment.Api.Responses;

public sealed record CommandResult
{
    public Guid RequestId { get; init; }

    public required ResultSummary Summary { get; init; }
    public required IReadOnlyList<RowResult> Results { get; init; }
}