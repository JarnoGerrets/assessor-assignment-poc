using AssessorAssignment.Contracts.Enums;

namespace AssessorAssignment.Infrastructure.Persistence.Entities
{
    public sealed class AssessmentSession
    {
        public Guid SessionId { get; set; }
        public Guid AssessmentId { get; set; }
        public AssessmentType Type { get; set; }
        public AssessmentSessionStatus Status { get; set; }
        public DateTimeOffset? StartsAt { get; set; }
        public DateTimeOffset? Deadline { get; set; }
    }
}
