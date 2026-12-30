using AssessorAssignment.Contracts.Sources;
using AssessorAssignment.Domain.Enums;
using AssessorAssignment.Domain.Services;
using AssessorAssignment.Infrastructure.Persistence;
using AssessorAssignment.Infrastructure.Queries.Models;
using AssessorAssignment.Infrastructure.Sources;
using Microsoft.EntityFrameworkCore;

namespace AssessorAssignment.Infrastructure.Queries;

public sealed class SessionQueries(AssignmentDbContext context, IStudentSource students, CandidateQueries candidates)
{
    public async Task<List<SessionOverview>> GetSessionsAsync(Guid domainId, CancellationToken token,
        DateTimeOffset? dashboardAsOf = null, TimeSpan feedbackTimeout = default)
    {
        var sessions = await students.GetSessionsAsync(domainId, token);
        var enrolled = sessions.SelectMany(s => s.EnrolledParticipationIds).ToArray();
        if (enrolled.Distinct().Count() != enrolled.Length)
            throw new SourceException(SourceFailure.InconsistentData);

        if (sessions.Length == 0) return [];

        var query = context.Assignments.Where(a => a.EndedAt == null);
        if (dashboardAsOf is null)
            query = query.Where(a => enrolled.Contains(a.ParticipationId));
        Dictionary<Guid, Guid> active;
        var problems = new Dictionary<Guid, string>();
        await using (var snapshot = await context.Database.BeginTransactionAsync(token))
        {
            active = await query.TagWith("Session overview: active")
                .Select(a => new { a.ParticipationId, a.AssessorId })
                .ToDictionaryAsync(a => a.ParticipationId, a => a.AssessorId, token);
            if (dashboardAsOf is { } now)
            {
                var latest = await (from m in context.OutboxMessages
                    join r in context.AssignmentRevisions on m.ParticipationId equals r.ParticipationId
                    where m.Revision == r.Revision && (m.FeedbackReceivedAt == null || m.FeedbackError != null)
                    select new { m.ParticipationId, Observation = new TransferObservation(m.PublishedAt,
                        m.FeedbackReceivedAt != null, m.FeedbackError != null, m.LastError != null) })
                    .TagWith("Session overview: current transfers").ToListAsync(token);
                foreach (var row in latest)
                {
                    var status = row.Observation.Status(now, feedbackTimeout);
                    if (status is "failed" or "unconfirmed") problems.Add(row.ParticipationId, status);
                }
            }
            await snapshot.CommitAsync(token);
        }

        // A withdrawal can leave a live assignment or a failed termination. Resolve only
        // outstanding keys outside the enrolled lists, without requesting student profiles.
        var withdrawn = new Dictionary<Guid, List<Guid>>();
        if (dashboardAsOf.HasValue)
        {
            var keys = active.Keys.Union(problems.Keys).Except(enrolled)
                .Select(id => new SessionLinkKey(SessionLinkKind.Participation, id)).ToArray();
            if (keys.Length > 0)
            {
                var links = await students.LookupSessionLinksAsync(domainId, keys, token);
                var known = sessions.Select(s => s.SessionId).ToHashSet();
                foreach (var link in links.Items)
                {
                    if (link.Sessions.Length != 1 || !known.Contains(link.Sessions[0].SessionId))
                        throw new SourceException(SourceFailure.InconsistentData);
                    var sid = link.Sessions[0].SessionId;
                    if (!withdrawn.TryGetValue(sid, out var ids)) withdrawn[sid] = ids = [];
                    ids.Add(link.Key.Id);
                }
            }
        }

        var pairs = from session in sessions
                    from id in session.EnrolledParticipationIds
                    where active.ContainsKey(id)
                    select new QualificationKey(active[id], session.Assessment.AssessmentId);
        var qualifications = await candidates.GetEligibilityAsync(domainId, pairs, token);
        return sessions.Select(s =>
        {
            var summary = Summarize(s, active, qualifications);
            var others = withdrawn.GetValueOrDefault(s.SessionId) ?? [];
            var extra = others.Count(active.ContainsKey);
            var transfers = s.EnrolledParticipationIds.Concat(others).Select(id => problems.GetValueOrDefault(id));
            return summary with
            {
                ActiveAssignmentCount = summary.ActiveAssignmentCount + extra,
                HasInvalidAssignment = summary.HasInvalidAssignment || extra > 0,
                HasFailedTransfer = transfers.Contains("failed"),
                HasUnconfirmedTransfer = transfers.Contains("unconfirmed")
            };
        }).ToList();
    }

    internal static SessionOverview Summarize(SessionFacts session,
        IReadOnlyDictionary<Guid, Guid> active, IReadOnlyDictionary<QualificationKey, QualificationFacts> qualifications)
    {
        var valid = 0;
        var assigned = 0;
        var invalid = false;
        var incomplete = false;
        foreach (var id in session.EnrolledParticipationIds)
        {
            if (!active.TryGetValue(id, out var assessorId))
                continue;

            assigned++;
            var key = new QualificationKey(assessorId, session.Assessment.AssessmentId);
            var facts = qualifications.GetValueOrDefault(key);
            var result = AssignmentEligibilityService.ValidateIncumbent(facts?.IsCertified, facts?.IsQualified);
            if (result == AssignmentEligibilityResult.MissingData)
                incomplete = true;
            else if (result == AssignmentEligibilityResult.Eligible)
                valid++;
            else invalid = true;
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
            ActiveAssignmentCount = assigned,
            HasInvalidAssignment = invalid,
            HasIncompleteAssignments = incomplete
        };
    }
}
