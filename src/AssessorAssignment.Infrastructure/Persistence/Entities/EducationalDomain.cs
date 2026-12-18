namespace AssessorAssignment.Infrastructure.Persistence.Entities
{
    public sealed class EducationalDomain
    {
        public Guid DomainId { get; set; }
        public required string Name { get; set; }
    }
}
