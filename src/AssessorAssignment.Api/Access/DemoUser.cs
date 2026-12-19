namespace AssessorAssignment.Api.Access;

public sealed record DemoUser(Guid UserId, string DisplayName, DomainRef Domain);

public sealed record DomainRef(Guid DomainId, string Name);