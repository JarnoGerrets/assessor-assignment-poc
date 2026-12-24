namespace AssessorAssignment.Api.Responses;

public sealed record AssessorsResponse(IReadOnlyList<AssessorOverviewResponse> Items, int TotalCount, DateTimeOffset AsOf);