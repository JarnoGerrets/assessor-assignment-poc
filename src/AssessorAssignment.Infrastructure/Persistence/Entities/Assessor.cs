namespace AssessorAssignment.Infrastructure.Persistence.Entities
{
    public sealed class Assessor
    {
        public Guid AssessorId { get; set; }
        public required string EmployeeNumber { get; set; }
        public required string FirstName { get; set; }
        public required string LastName { get; set; }
        public bool IsCertified { get; set; }
    }
}
