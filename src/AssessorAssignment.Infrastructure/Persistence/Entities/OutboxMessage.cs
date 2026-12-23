namespace AssessorAssignment.Infrastructure.Persistence.Entities
{
    public sealed class OutboxMessage
    {
        public Guid EventId { get; set; }
        public Guid ParticipationId { get; set; }
        public long Revision { get; set; }

        public required string EventType { get; set; }
        public required string Payload { get; set; }

        public DateTimeOffset CreatedAt { get; set; }
        public DateTimeOffset? PublishedAt { get; set; }
        public DateTimeOffset? NextAttemptAt { get; set; }
        public DateTimeOffset? PublicationFailedAt { get; set; }
        public DateTimeOffset? RetriedAt { get; set; }
        public DateTimeOffset? FeedbackReceivedAt { get; set; }
        public string? FeedbackError { get; set; }

        public int RetryCount { get; set; }
        public string? LastError { get; set; }
    }
}
