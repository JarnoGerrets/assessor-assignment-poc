using AssessorAssignment.Contracts.Sources;
using AssessorAssignment.Infrastructure.Persistence;
using AssessorAssignment.Infrastructure.Queries.Models;
using AssessorAssignment.Infrastructure.Sources;
using Microsoft.EntityFrameworkCore;

namespace AssessorAssignment.Infrastructure.Queries;

public sealed class SessionQueries(AssignmentDbContext context, IStudentSource students, CandidateQueries candidates)
{
    public async Task<List<SessionOverview>> GetSessionsAsync(Guid domainId, CancellationToken token)
    {
        var sessions = await students.GetSessionsAsync(domainId, token);
        var enrolled = sessions.SelectMany(s => s.EnrolledParticipationIds).ToArray();
        if (enrolled.Distinct().Count() != enrolled.Length)
            throw new SourceException(SourceFailure.InconsistentData);

        var active = await context.Assignments
            .Where(a => a.EndedAt == null && enrolled.Contains(a.ParticipationId))
            .Select(a => new { a.ParticipationId, a.AssessorId })
            .ToDictionaryAsync(a => a.ParticipationId, a => a.AssessorId, token);

        var pairs = from session in sessions
                    from id in session.EnrolledParticipationIds
                    where active.ContainsKey(id)
                    select new QualificationKey(active[id], session.Assessment.AssessmentId);
        var qualifications = await candidates.GetEligibilityAsync(domainId, pairs, token);
        return sessions.Select(s => Summarize(s, active, qualifications)).ToList();
    }

    internal static SessionOverview Summarize(SessionFacts session,
        IReadOnlyDictionary<Guid, Guid> active, IReadOnlyDictionary<QualificationKey, QualificationFacts> qualifications)
    {
        var valid = 0;
        var incomplete = false;
        foreach (var id in session.EnrolledParticipationIds)
        {
            if (!active.TryGetValue(id, out var assessorId))
                continue;

            var key = new QualificationKey(assessorId, session.Assessment.AssessmentId);
            if (!qualifications.TryGetValue(key, out var facts) || facts.IsQualified is null)
                incomplete = true;
            else if (facts.IsCertified && facts.IsQualified == true)
                valid++;
        }

        return new SessionOverview
        {
            SessionId = session.SessionId,
            AssessmentId = session.Assessment.AssessmentId,
            AssessmentCode = session.Assessment.Code,
            AssessmentName = session.Assessment.Name,
            DomainId = session.Domain.DomainId,
            DomainName = session.Domain.Name,
            Type = session.Type,
            Status = session.Status,
            StartsAt = session.StartsAt,
            Deadline = session.Deadline,
            EnrolledParticipantCount = session.EnrolledParticipationIds.Length,
            ValidAssignmentCount = valid,
            HasIncompleteAssignments = incomplete
        };
    }
}
