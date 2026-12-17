namespace AssessorAssignment.Infrastructure.Persistence.Entities
{
    public sealed class Assessment
    {
        public Guid AssessmentId { get; set; }
        public Guid DomainId { get; set; }
        public required string Code { get; set; }
        public required string Name { get; set; }
    }
}
