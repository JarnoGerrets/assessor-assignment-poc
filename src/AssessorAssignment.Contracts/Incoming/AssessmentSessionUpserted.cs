using AssessorAssignment.Contracts.Enums;

namespace AssessorAssignment.Contracts.Incoming;

public sealed record AssessmentSessionUpserted(
    Guid SessionId,
    Guid AssessmentId,
    AssessmentType Type,
    AssessmentSessionStatus Status,
    DateTimeOffset? StartsAt,
    DateTimeOffset? Deadline,
    bool IsResit
);
