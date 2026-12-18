namespace AssessorAssignment.Infrastructure.Persistence.Entities
{
    public sealed class Student
    {
        public Guid StudentId { get; set; }
        public required string StudentNumber { get; set; }
        public required string FirstName { get; set; }
        public required string LastName { get; set; }
    }
}
