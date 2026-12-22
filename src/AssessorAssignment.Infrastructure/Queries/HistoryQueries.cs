using AssessorAssignment.Domain.Models;
using AssessorAssignment.Infrastructure.Persistence;
using AssessorAssignment.Infrastructure.Persistence.Entities;
using AssessorAssignment.Infrastructure.Queries.Models;
using Microsoft.EntityFrameworkCore;

namespace AssessorAssignment.Infrastructure.Queries;

public sealed class HistoryQueries(AssignmentDbContext context)
{
    public async Task<AssignmentHistory?> GetHistoryAsync(Guid domainId, Guid participationId, CancellationToken cancellationToken)
    {
        var query =
            from participation in DomainScope.Participations(context, domainId)
            where participation.ParticipationId == participationId

            join student in context.Students
                on participation.StudentId equals student.StudentId
                into students
            from student in students.DefaultIfEmpty()

            join revision in context.AssignmentRevisions
                on participation.ParticipationId equals revision.ParticipationId
                into revisions
            from revision in revisions.DefaultIfEmpty()

            select new
            {
                participation.ParticipationId,
                Student = student,
                Revision = revision == null ? 0L : revision.Revision
            };

        var participationContext = await query
            .AsNoTracking()
            .SingleOrDefaultAsync(cancellationToken);

        if (participationContext is null)
            return null;

        var assignments = await GetAssignmentsAsync(participationId, cancellationToken);
        var audit = await GetAuditAsync(participationId, cancellationToken);

        return new AssignmentHistory
        {
            ParticipationId = participationContext.ParticipationId,
            Student = participationContext.Student,
            Revision = participationContext.Revision,
            Assignments = assignments,
            Audit = audit
        };
    }

    private async Task<IReadOnlyList<(Assignment Assignment, Assessor? Assessor)>> GetAssignmentsAsync(Guid participationId, CancellationToken cancellationToken)
    {
        var query =
            from assignment in context.Assignments
            where assignment.ParticipationId == participationId

            join assessor in context.Assessors
                on assignment.AssessorId equals assessor.AssessorId
                into assessors
            from assessor in assessors.DefaultIfEmpty()

            select new
            {
                Assignment = assignment,
                Assessor = assessor
            };

        var assignments = await query
            .AsNoTracking()
            .ToListAsync(cancellationToken);

        return assignments
            .OrderBy(x => x.Assignment.StartedAt)
            .ThenBy(x => x.Assignment.Id)
            .Select(x => (x.Assignment, (Assessor?)x.Assessor))
            .ToList();
    }

    private async Task<IReadOnlyList<AssignmentAuditLog>> GetAuditAsync(Guid participationId, CancellationToken cancellationToken)
    {
        var query =
            from audit in context.AssignmentAuditLogs

            join assignment in context.Assignments
                on audit.AssignmentId equals assignment.Id

            where assignment.ParticipationId == participationId

            select audit;

        var auditLogs = await query
            .AsNoTracking()
            .ToListAsync(cancellationToken);

        return auditLogs
            .OrderBy(x => x.PerformedAt)
            .ThenBy(x => x.Id)
            .ToList();
    }
}