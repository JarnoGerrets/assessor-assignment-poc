using AssessorAssignment.Contracts.Enums;

namespace AssessorAssignment.Contracts.Feedback;

public sealed record AssignmentProcessingResult(
    Guid OriginalEventId,
    Guid ParticipationId,
    long Revision,
    string Consumer,
    ProcessingStatus Status,
    DateTimeOffset ProcessedAt,
    string? ErrorCode,
    string? ErrorMessage
);
