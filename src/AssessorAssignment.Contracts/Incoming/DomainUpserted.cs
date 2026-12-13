namespace AssessorAssignment.Contracts.Incoming;

public sealed record DomainUpserted(
    Guid DomainId,
    string Name
);
