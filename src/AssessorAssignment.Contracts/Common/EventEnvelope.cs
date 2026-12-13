
namespace AssessorAssignment.Contracts.Common;

public sealed record EventEnvelope<T>(
    Guid EventId,
    string EventType,
    int SchemaVersion,
    DateTimeOffset OccurredAt,
    string Source,
    T Data
);
