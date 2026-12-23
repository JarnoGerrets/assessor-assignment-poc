using AssessorAssignment.Contracts.Sources;
using AssessorAssignment.Domain.Models;
using AssessorAssignment.Infrastructure.Persistence.Entities;

namespace AssessorAssignment.Infrastructure.Queries.Models;

public sealed record AssignmentHistory
{
    public required ParticipationFacts Participation { get; init; }

    public long Revision { get; init; }

    public required IReadOnlyList<(Assignment Assignment, AssessorFacts? Assessor)> Assignments { get; init; }
    public required IReadOnlyList<AssignmentAuditLog> Audit { get; init; }
}