using AssessorAssignment.Domain.Enums;

namespace AssessorAssignment.Infrastructure.Persistence.Entities
{
    public sealed class AssignmentAuditLog
    {
        public Guid Id { get; set; } = Guid.NewGuid();
        public Guid AssignmentId { get; set; }
        public AssignmentAction Action { get; set; }
        public required string PerformedBy { get; set; }
        public DateTimeOffset PerformedAt { get; set; }
        public string? Reason { get; set; }
        public Guid? SourceEventId { get; set; }
    }
}
