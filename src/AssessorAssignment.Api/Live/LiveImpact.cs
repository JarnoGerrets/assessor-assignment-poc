using AssessorAssignment.Contracts.Sources;
using AssessorAssignment.Infrastructure.Assignments;
using AssessorAssignment.Infrastructure.Sources;

namespace AssessorAssignment.Api.Live;

public sealed class LiveImpact(IStudentSource students, IAssessorSource assessors)
{
    public async Task<ScreenUpdate?> ResolveAsync(Guid domain, IReadOnlySet<ScreenChange> changes, CancellationToken ct)
    {
        // Student profiles can span domains. There is no reverse student lookup in v1.
        if (changes.Any(x => x is ScreenChange.Student) || changes.Contains(new ScreenChange.Domain(domain)))
            return new("source", []);

        var staff = changes.OfType<ScreenChange.Assessor>().Select(x => x.AssessorId).ToArray();
        if (staff.Length > 0 && (await assessors.LookupAssessorsAsync(domain, staff, ct)).Items.Length > 0)
            return new("source", []);

        var keys = changes.OfType<ScreenChange.Qualification>()
            .Select(q => new QualificationKey(q.AssessorId, q.AssessmentId)).ToArray();
        if (keys.Length > 0 && (await assessors.LookupQualificationsAsync(domain, keys, ct)).Items.Length > 0)
            return new("source", []);

        var sessions = new HashSet<Guid>();
        var ids = changes.OfType<ScreenChange.Participation>().Select(x => x.ParticipationId).ToArray();
        if (ids.Length > 0)
        {
            var rows = await students.LookupParticipationsAsync(domain, ids, ct);
            foreach (var row in rows.Items) sessions.Add(row.SessionId);
        }

        foreach (var change in changes.OfType<ScreenChange.Session>())
        {
            try { sessions.Add((await students.GetSessionAsync(domain, change.SessionId, ct)).SessionId); }
            catch (SourceException ex) when (ex.Failure == SourceFailure.NotFound) { }
        }

        var kind = sessions.Count > 0 ? "source" : "assignment";
        foreach (var change in changes.OfType<ScreenChange.Assignment>().Where(x => x.DomainId == domain))
            sessions.Add(change.SessionId);
        return sessions.Count == 0 ? null : new(kind, sessions.ToArray());
    }
}
