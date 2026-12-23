namespace AssessorAssignment.Infrastructure.Assignments;

public sealed class MultipleSessionsException : Exception
{
    public MultipleSessionsException() : base("All participants must belong to the same assessment session.") { }
}