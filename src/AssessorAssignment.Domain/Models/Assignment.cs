namespace AssessorAssignment.Domain.Models
{
    public sealed class Assignment
    {
        public Guid Id { get; private set; }
        public Guid ParticipationId { get; private set; }
        public Guid AssessorId { get; private set; }

        public DateTimeOffset StartedAt { get; private set; }
        public DateTimeOffset? EndedAt { get; private set; }

        public string AssignedBy { get; private set; }
        public string? EndedBy { get; private set; }
        public string? EndReason { get; private set; }

        public bool IsActive => EndedAt is null;

        public Assignment(Guid participationId, Guid assessorId, string assignedBy, DateTimeOffset startedAt)
        {
            if (participationId == Guid.Empty)
                throw new ArgumentException("Participation ID is required.", nameof(participationId));

            if (assessorId == Guid.Empty)
                throw new ArgumentException("Assessor ID is required.", nameof(assessorId));

            ArgumentException.ThrowIfNullOrWhiteSpace(assignedBy);

            Id = Guid.NewGuid();
            ParticipationId = participationId;
            AssessorId = assessorId;
            AssignedBy = assignedBy;
            StartedAt = startedAt;
        }

        public void Terminate(string reason, string endedBy, DateTimeOffset endedAt)
        {
            if (!IsActive)
                throw new InvalidOperationException("Assignment has already been terminated.");

            if (endedAt < StartedAt)
                throw new ArgumentOutOfRangeException(nameof(endedAt), "End time cannot precede start time.");

            ArgumentException.ThrowIfNullOrWhiteSpace(reason);
            ArgumentException.ThrowIfNullOrWhiteSpace(endedBy);

            EndedAt = endedAt;
            EndedBy = endedBy;
            EndReason = reason;
        }
    }
}
