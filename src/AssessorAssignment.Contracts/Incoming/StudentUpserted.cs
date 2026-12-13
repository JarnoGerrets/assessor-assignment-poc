namespace AssessorAssignment.Contracts.Incoming;

public sealed record StudentUpserted(
    Guid StudentId,
    string StudentNumber,
    string FirstName,
    string LastName,
    Guid DomainId
);
