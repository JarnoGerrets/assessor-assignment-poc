namespace AssessmentConsumer.Models;

public sealed record ActivityEntry(
    DateTimeOffset Timestamp,
    Guid EventId,
    Guid ParticipationId,
    long Revision,
    string Status,
    string Message
);
