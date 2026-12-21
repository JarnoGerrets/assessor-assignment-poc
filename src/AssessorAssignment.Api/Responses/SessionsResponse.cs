namespace AssessorAssignment.Api.Responses;

public sealed record SessionsResponse(IReadOnlyList<SessionResponse> Items, int TotalCount, DateTimeOffset AsOf);