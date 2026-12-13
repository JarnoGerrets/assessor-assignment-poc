namespace AssessorAssignment.Contracts.Incoming;

public sealed record AssessorQualificationUpserted(
    Guid QualificationId,
    Guid AssessorId,
    Guid AssessmentId,
    DateTimeOffset ValidFrom,
    DateTimeOffset? ValidUntil,
    bool IsActive
);
