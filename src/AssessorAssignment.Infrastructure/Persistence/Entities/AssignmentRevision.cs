namespace AssessorAssignment.Infrastructure.Persistence.Entities
{
    public sealed class AssignmentRevision
    {
        public Guid ParticipationId { get; set; }
        public long Revision { get; set; }
    }
}
