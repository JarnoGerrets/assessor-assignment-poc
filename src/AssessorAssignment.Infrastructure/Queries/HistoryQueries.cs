using AssessorAssignment.Contracts.Sources;
using AssessorAssignment.Infrastructure.Persistence;
using AssessorAssignment.Infrastructure.Queries.Models;
using AssessorAssignment.Infrastructure.Sources;
using Microsoft.EntityFrameworkCore;

namespace AssessorAssignment.Infrastructure.Queries;

public sealed class HistoryQueries(AssignmentDbContext context, IStudentSource students, IAssessorSource assessors)
{
    public async Task<AssignmentHistory> GetHistoryAsync(Guid domainId, Guid participationId, CancellationToken token)
    {
        var participation = await students.GetParticipationAsync(domainId, participationId, token);

        var assignments = context.Assignments.AsNoTracking()
            .Where(x => x.ParticipationId == participationId);

        await using var snapshot = await context.Database.BeginTransactionAsync(token);

        var revision = await context.AssignmentRevisions
            .Where(x => x.ParticipationId == participationId)
            .Select(x => x.Revision)
            .SingleOrDefaultAsync(token);

        var history = await assignments
            .OrderBy(x => x.StartedAt)
            .ThenBy(x => x.Id)
            .ToListAsync(token);

        var audit = await context.AssignmentAuditLogs.AsNoTracking()
            .Where(x => assignments.Any(a => a.Id == x.AssignmentId))
            .OrderBy(x => x.PerformedAt)
            .ThenBy(x => x.Id)
            .ToListAsync(token);

        await snapshot.CommitAsync(token);

        var ids = history.Select(x => x.AssessorId).Distinct().ToArray();
        var profiles = await GetProfilesAsync(domainId, ids, token);

        return new AssignmentHistory
        {
            Participation = participation,
            Revision = revision,
            Assignments = history.Select(x => (x, profiles.GetValueOrDefault(x.AssessorId))).ToList(),
            Audit = audit
        };
    }

    private async Task<Dictionary<Guid, AssessorFacts>> GetProfilesAsync(Guid domainId, Guid[] ids, CancellationToken token)
    {
        if (ids.Length == 0)
            return [];

        var reply = await assessors.LookupAssessorsAsync(domainId, ids, token);
        return reply.Items.ToDictionary(x => x.AssessorId);
    }
}
