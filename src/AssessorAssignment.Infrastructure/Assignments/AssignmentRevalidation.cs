using AssessorAssignment.Contracts.Incoming;
using AssessorAssignment.Contracts.Sources;
using AssessorAssignment.Infrastructure.Persistence;
using AssessorAssignment.Infrastructure.Sources;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;

namespace AssessorAssignment.Infrastructure.Assignments;

public sealed record RevalidationDomains(Guid[] Ids);

public sealed class AssignmentRevalidation(AssignmentDbContext db, AssignmentWriter writer,
    AssignmentWriteGate gate, IStudentSource students, IAssessorSource assessors,
    RevalidationDomains domains, ILogger<AssignmentRevalidation> logger, ScreenChanges? changes = null)
{
    public async Task CheckAsync(Guid eventId, object change, CancellationToken ct)
    {
        if (change is DomainUpserted or StudentUpserted or AssessmentUpserted)
            return;

        using var lease = await gate.EnterAsync(ct);
        var active = db.Assignments.AsNoTracking().Where(a => a.EndedAt == null);
        switch (change)
        {
            case ParticipationUpserted p:
                active = active.Where(a => a.ParticipationId == p.ParticipationId);
                break;
            case AssessorUpserted a:
                active = active.Where(row => row.AssessorId == a.AssessorId);
                break;
            case AssessorQualificationUpserted q:
                active = active.Where(row => row.AssessorId == q.AssessorId);
                break;
            case AssessmentSessionUpserted session:
                if (await active.AnyAsync(ct))
                    await CheckSessionAsync(session.SessionId, eventId, ct);
                return;
            default:
                throw new ArgumentException("Unexpected source change.", nameof(change));
        }

        var targets = await active.Select(a => new
        {
            a.Id, a.ParticipationId, a.AssessorId,
            Revision = db.AssignmentRevisions.Where(r => r.ParticipationId == a.ParticipationId)
                .Select(r => r.Revision).FirstOrDefault()
        }).ToDictionaryAsync(a => a.ParticipationId, ct);

        var incumbents = new HashSet<ScreenChange.Incumbent>();
        // Older assignments have no local domain. Only ask for the remaining IDs, in bulk.
        var unresolved = targets.Keys.ToHashSet();
        foreach (var domain in domains.Ids)
        {
            if (unresolved.Count == 0) break;
            var reply = await students.LookupParticipationsAsync(domain, unresolved.ToArray(), ct);
            var rows = reply.Items.Where(p => p.Student is not null).ToArray();
            if (change is AssessorQualificationUpserted pair)
            {
                foreach (var other in rows.Where(p => p.AssessmentId != pair.AssessmentId))
                    unresolved.Remove(other.ParticipationId);
                rows = rows.Where(p => p.AssessmentId == pair.AssessmentId).ToArray();
            }

            QualificationKey Key(ParticipationFacts p) => new(targets[p.ParticipationId].AssessorId, p.AssessmentId);
            var flags = new Dictionary<QualificationKey, QualificationFacts>();
            if (change is not ParticipationUpserted && rows.Length > 0)
            {
                var keys = rows.Select(Key).Distinct().ToArray();
                var result = await assessors.LookupQualificationsAsync(domain, keys, ct);
                flags = result.Items.ToDictionary(q => q.Key);
            }

            foreach (var row in rows)
            {
                string? reason = null;
                if (change is ParticipationUpserted)
                {
                    if (row.EnrollmentStatus == EnrollmentState.Withdrawn)
                        reason = "Participation withdrawn";
                }
                else
                {
                    // These rows are already scoped, including the exact assessment for a pair.
                    // Even an incumbent no longer in the candidate feed can still appear in S03.
                    var incumbent = new ScreenChange.Incumbent(row.DomainId, row.SessionId,
                        row.EnrollmentStatus == EnrollmentState.Enrolled);
                    var eligibility = flags.GetValueOrDefault(Key(row));
                    if (eligibility?.IsCertified == false) reason = "Assessor certification revoked";
                    else if (eligibility?.IsQualified == false) reason = "Assessment qualification revoked";
                    else
                    {
                        // A termination sends its own post-commit signal through the writer.
                        if (incumbents.Add(incumbent)) changes?.Publish(incumbent);
                        if (eligibility?.IsQualified is null) continue;
                    }
                }

                if (reason is not null)
                {
                    var current = targets[row.ParticipationId];
                    await writer.EndFromSourceAsync(row, current.Id, current.Revision, eventId, reason, ct);
                }
                unresolved.Remove(row.ParticipationId);
            }
        }

        if (unresolved.Count > 0)
        {
            logger.LogWarning("Unresolved references for event {EventId}, participation {ParticipationId}, count {Count}",
                eventId, unresolved.First(), unresolved.Count);
            throw new SourceException(SourceFailure.InconsistentData);
        }
    }

    private async Task CheckSessionAsync(Guid sessionId, Guid eventId, CancellationToken ct)
    {
        foreach (var domain in domains.Ids)
        {
            SessionFacts session;
            try { session = await students.GetSessionAsync(domain, sessionId, ct); }
            catch (SourceException ex) when (ex.Failure == SourceFailure.NotFound) { continue; }

            // Cancellation alone is not a withdrawal. Surface the impact without changing assignments.
            var enrolled = session.EnrolledParticipationIds;
            var count = await db.Assignments.CountAsync(a => a.EndedAt == null && enrolled.Contains(a.ParticipationId), ct);
            logger.LogInformation("Session event {EventId}, current state {State}, active enrolled assignments {Count}",
                eventId, session.Status, count);
            return;
        }
        throw new SourceException(SourceFailure.NotFound);
    }
}
