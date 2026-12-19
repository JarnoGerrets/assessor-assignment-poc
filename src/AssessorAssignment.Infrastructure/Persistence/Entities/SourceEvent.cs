namespace AssessorAssignment.Infrastructure.Persistence.Entities;

// Inbox and persistent pending queue. Terminal outcomes retain identity for redelivery.
public sealed class SourceEvent
{
    public Guid EventId { get; set; }
    public required string EventType { get; set; }
    public Guid EntityId { get; set; }
    public long OccurredAtTicks { get; set; }
    public required string Payload { get; set; }
    public required string Outcome { get; set; }
    public string? Reason { get; set; }
}

public sealed class SourceEventPosition
{
    public required string EventType { get; set; }
    public Guid EntityId { get; set; }
    public Guid EventId { get; set; }
    public long OccurredAtTicks { get; set; }
}
