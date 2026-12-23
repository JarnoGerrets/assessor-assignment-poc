namespace AssessorAssignment.Api.Responses;

public sealed record DetailsResponse(SessionResponse Session, ParticipationResponse Participation, DateTimeOffset AsOf);
