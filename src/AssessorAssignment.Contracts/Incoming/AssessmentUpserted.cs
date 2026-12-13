namespace AssessorAssignment.Contracts.Incoming;

public sealed record AssessmentUpserted(
    Guid AssessmentId,
    Guid DomainId,
    string Code,
    string Name
);
