namespace AssessorAssignment.Api.Responses;

public sealed record ParticipationsResponse(SessionResponse Session, IReadOnlyList<ParticipationResponse> Items, int TotalCount, DateTimeOffset AsOf);