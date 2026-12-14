namespace AssessorAssignment.Contracts.Incoming;

public sealed record AssessorQualificationUpserted(
    Guid AssessorId,
    Guid AssessmentId,
    bool IsQualified
);
