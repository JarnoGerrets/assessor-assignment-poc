namespace AssessorAssignment.Api.Responses;

public sealed record AssessorRef(Guid? AssessorId, string? EmployeeNumber, string DisplayName);
