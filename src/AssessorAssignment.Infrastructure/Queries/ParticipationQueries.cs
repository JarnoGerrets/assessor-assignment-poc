using AssessorAssignment.Contracts.Sources;
using AssessorAssignment.Infrastructure.Persistence;
using AssessorAssignment.Infrastructure.Persistence.Entities;
using AssessorAssignment.Infrastructure.Queries.Models;
using AssessorAssignment.Infrastructure.Sources;
using Microsoft.EntityFrameworkCore;

namespace AssessorAssignment.Infrastructure.Queries;

public sealed record SessionRoster(SessionOverview Session, List<ParticipationOverview> Items, List<OutboxMessage> Transfers);

public sealed class ParticipationQueries(AssignmentDbContext context, IStudentSource students, IAssessorSource assessors)
{
    internal static void EnsureConsistentSession(ParticipationFacts[] rows, Guid assessmentId, SessionState status)
    {
        if (rows.Any(row => row.AssessmentId != assessmentId || row.SessionStatus != status))
            throw new SourceException(SourceFailure.InconsistentData);
    }

    public async Task<SessionRoster> GetRosterForParticipationAsync(Guid domainId, Guid participationId, CancellationToken token)
    {
        var participation = await students.GetParticipationAsync(domainId, participationId, token);
        return await GetParticipationsAsync(domainId, participation.SessionId, token);
    }

    public async Task<SessionRoster> GetParticipationsAsync(Guid domainId, Guid sessionId, CancellationToken token)
    {
        var session = await students.GetSessionAsync(domainId, sessionId, token);
        var rows = await students.GetParticipantsAsync(domainId, sessionId, token);
        var assessmentId = session.Assessment.AssessmentId;
        var enrolled = rows.Where(p => p.EnrollmentStatus == EnrollmentState.Enrolled).Select(p => p.ParticipationId);
        if (!session.EnrolledParticipationIds.ToHashSet().SetEquals(enrolled))
            throw new SourceException(SourceFailure.InconsistentData);
        EnsureConsistentSession(rows, assessmentId, session.Status);

        CandidateFacts[] candidates = rows.Length == 0 ? [] :
            await assessors.GetCandidatesAsync(domainId, assessmentId, token);
        var profiles = candidates.ToDictionary(c => c.Assessor.AssessorId);
        var qualified = candidates.Where(CandidateQueries.IsEligible).Select(c => c.Assessor.AssessorId).ToHashSet();

        var ids = rows.Select(p => p.ParticipationId).ToArray();
        await using var snapshot = await context.Database.BeginTransactionAsync(token);
        var active = await context.Assignments.AsNoTracking()
            .Where(a => a.EndedAt == null && ids.Contains(a.ParticipationId))
            .ToDictionaryAsync(a => a.ParticipationId, token);
        var revisions = await context.AssignmentRevisions.AsNoTracking()
            .Where(r => ids.Contains(r.ParticipationId))
            .ToDictionaryAsync(r => r.ParticipationId, r => r.Revision, token);
        var transfers = await GetTransfersAsync(ids, token);
        await snapshot.CommitAsync(token);

        var items = new List<ParticipationOverview>(rows.Length);
        foreach (var row in rows.OrderBy(p => p.Student?.StudentNumber, StringComparer.Ordinal).ThenBy(p => p.ParticipationId))
        {
            var assignment = active.GetValueOrDefault(row.ParticipationId);
            var candidate = assignment is null ? null : profiles.GetValueOrDefault(assignment.AssessorId);
            var incumbentEligible = assignment is not null && qualified.Contains(assignment.AssessorId);

            items.Add(new ParticipationOverview
            {
                ParticipationId = row.ParticipationId,
                SessionId = sessionId,
                StudentId = row.StudentId,
                StudentNumber = row.Student?.StudentNumber,
                StudentFirstName = row.Student?.FirstName,
                StudentLastName = row.Student?.LastName,
                EnrollmentStatus = row.EnrollmentStatus,
                IsResit = row.IsResit,
                AssignmentId = assignment?.Id,
                AssessorId = assignment?.AssessorId,
                EmployeeNumber = candidate?.Assessor.EmployeeNumber,
                AssessorFirstName = candidate?.Assessor.FirstName,
                AssessorLastName = candidate?.Assessor.LastName,
                IsCertified = candidate?.Assessor.IsCertified,
                IsQualified = candidate?.IsQualified,
                StartedAt = assignment?.StartedAt,
                AssignedBy = assignment?.AssignedBy,
                Revision = revisions.GetValueOrDefault(row.ParticipationId),
                HasEligibleCandidate = qualified.Count > (incumbentEligible ? 1 : 0)
            });
        }

        var qualifications = candidates.Select(c => new QualificationFacts(domainId,
            new QualificationKey(c.Assessor.AssessorId, assessmentId), c.Assessor.IsCertified, c.IsQualified));
        var summary = SessionQueries.Summarize(session,
            active.ToDictionary(a => a.Key, a => a.Value.AssessorId), qualifications.ToDictionary(q => q.Key));
        return new SessionRoster(summary, items, transfers);
    }

    private Task<List<OutboxMessage>> GetTransfersAsync(Guid[] ids, CancellationToken token) =>
        (from message in context.OutboxMessages
         join revision in context.AssignmentRevisions
             on message.ParticipationId equals revision.ParticipationId
         where ids.Contains(message.ParticipationId) && message.Revision == revision.Revision
         select message).AsNoTracking().ToListAsync(token);
}
