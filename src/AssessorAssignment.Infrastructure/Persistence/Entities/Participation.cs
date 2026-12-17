using AssessorAssignment.Contracts.Enums;

namespace AssessorAssignment.Infrastructure.Persistence.Entities
{

    public sealed class Participation
    {
        public Guid ParticipationId { get; set; }
        public Guid StudentId { get; set; }
        public Guid SessionId { get; set; }
        public EnrollmentStatus Status { get; set; }
        public bool IsResit { get; set; }
    }
}
