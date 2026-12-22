namespace AssessorAssignment.Api.Responses;

public sealed record ResultSummary
{
    public int TotalSubmitted { get; init; }
    public int ProcessedCount { get; init; }
    public int UnchangedCount { get; init; }
    public int SkippedCount { get; init; }
    public int FailedCount { get; init; }
}