namespace AssessorAssignment.Api.Responses;

public sealed record ActorResponse(string Type, Guid? UserId, string DisplayName);