namespace AssessorAssignment.Contracts.Incoming;

public sealed record AssessorUpserted(
    Guid AssessorId,
    string EmployeeNumber,
    string FirstName,
    string LastName,
    bool IsCertified
);
