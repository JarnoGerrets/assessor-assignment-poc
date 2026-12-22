using AssessorAssignment.Domain.Models;
using AssessorAssignment.Infrastructure.Persistence.Entities;

namespace AssessorAssignment.Infrastructure.Queries.Models;

public sealed record AssignmentHistory
{
    public Guid ParticipationId { get; init; }
    public Student? Student { get; init; }

    public long Revision { get; init; }

    public required IReadOnlyList<(Assignment Assignment, Assessor? Assessor)> Assignments { get; init; }
    public required IReadOnlyList<AssignmentAuditLog> Audit { get; init; }
}