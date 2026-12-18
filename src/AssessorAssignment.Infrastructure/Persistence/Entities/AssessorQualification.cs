namespace AssessorAssignment.Infrastructure.Persistence.Entities
{
    public sealed class AssessorQualification
    {
        public Guid AssessorId { get; set; }
        public Guid AssessmentId { get; set; }
        public bool IsQualified { get; set; }
    }
}
