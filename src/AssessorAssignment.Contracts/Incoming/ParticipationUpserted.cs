using AssessorAssignment.Contracts.Enums;

namespace AssessorAssignment.Contracts.Incoming;

public sealed record ParticipationUpserted(
    Guid ParticipationId,
    Guid StudentId,
    Guid SessionId,
    EnrollmentStatus Status,
    bool IsResit
);
