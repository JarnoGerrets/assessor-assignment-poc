using AssessorAssignment.Contracts.Sources;
using AssessorAssignment.Infrastructure.Assignments;
using AssessorAssignment.Infrastructure.Sources;

namespace AssessorAssignment.Api.Live;

public sealed class LiveImpact(IStudentSource students, IAssessorSource assessors)
{
    public static ScreenUpdate Fallback(Guid domain, IReadOnlySet<ScreenChange> changes)
    {
        var overview = changes.Any(change => change switch
        {
            ScreenChange.Overflow or ScreenChange.Session or ScreenChange.Participation => true,
            ScreenChange.Domain d => d.DomainId == domain,
            ScreenChange.Assessment a => a.DomainId == domain,
            ScreenChange.Assignment a => a.DomainId == domain,
            ScreenChange.Incumbent i => i.DomainId == domain && i.Enrolled,
            _ => false
        });
        return new(overview ? "source" : "roster", []);
    }

    public async Task<ScreenUpdate?> ResolveAsync(Guid domain, IReadOnlySet<ScreenChange> changes, CancellationToken ct)
    {
        if (changes.Contains(new ScreenChange.Overflow()) || changes.Contains(new ScreenChange.Domain(domain)))
            return new("source", []);

        var sessions = new HashSet<Guid>();
        var keys = new HashSet<SessionLinkKey>();
        var staff = new HashSet<Guid>();
        var qualifications = new HashSet<Guid>();
        var affectsAssessors = false;
        var overview = false;
        var local = false;
        foreach (var change in changes)
        {
            switch (change)
            {
                case ScreenChange.Assignment a when a.DomainId == domain:
                    sessions.Add(a.SessionId);
                    local = overview = true;
                    break;
                case ScreenChange.Incumbent i when i.DomainId == domain:
                    sessions.Add(i.SessionId);
                    overview |= i.Enrolled;
                    break;
                case ScreenChange.Assessment a when a.DomainId == domain:
                    affectsAssessors = true;
                    keys.Add(new(SessionLinkKind.Assessment, a.AssessmentId));
                    break;
                case ScreenChange.Session s:
                    keys.Add(new(SessionLinkKind.Session, s.SessionId));
                    break;
                case ScreenChange.Participation p:
                    keys.Add(new(SessionLinkKind.Participation, p.ParticipationId));
                    break;
                case ScreenChange.Student s:
                    keys.Add(new(SessionLinkKind.Student, s.StudentId));
                    break;
                case ScreenChange.Assessor a:
                    staff.Add(a.AssessorId);
                    break;
                case ScreenChange.Qualification q:
                    // The event pair survives revocation, even if the candidate is now absent.
                    qualifications.Add(q.AssessmentId);
                    keys.Add(new(SessionLinkKind.Assessment, q.AssessmentId));
                    break;
            }
        }

        Guid[] unlinkedStaff = [];
        if (staff.Count > 0)
        {
            var links = await assessors.LookupAssessmentLinksAsync(domain, staff.ToArray(), ct);
            unlinkedStaff = links.NotFound;
            affectsAssessors |= links.Items.Any();
            foreach (var id in links.Items.SelectMany(link => link.AssessmentIds))
                keys.Add(new(SessionLinkKind.Assessment, id));
        }

        if (keys.Count > 0)
        {
            var links = await students.LookupSessionLinksAsync(domain, keys.ToArray(), ct);
            foreach (var item in links.Items)
            {
                if (item.Key.Kind == SessionLinkKind.Assessment) affectsAssessors = true;
                var candidatesOnly = item.Key.Kind == SessionLinkKind.Assessment &&
                    !changes.Contains(new ScreenChange.Assessment(domain, item.Key.Id));
                foreach (var session in item.Sessions)
                {
                    if (candidatesOnly && (session.Status != SessionState.Scheduled || !session.HasEnrollments))
                        continue;
                    sessions.Add(session.SessionId);
                    overview |= !candidatesOnly && item.Key.Kind != SessionLinkKind.Student;
                }
            }
        }

        // Session links cannot distinguish an assessment without sessions from a foreign one.
        // Check the scoped catalogue once for the whole batch, even after the last revocation.
        if (!local && !affectsAssessors && qualifications.Count > 0)
            affectsAssessors = (await students.GetAssessmentsAsync(domain, ct))
                .Any(a => qualifications.Contains(a.AssessmentId));

        // A negative qualification still makes the profile visible in history.
        // Check the whole batch only if no other change already refreshes assessor names.
        if (!affectsAssessors && unlinkedStaff.Length > 0)
            affectsAssessors = (await assessors.LookupAssessorsAsync(domain, unlinkedStaff, ct)).Items.Any();

        if (sessions.Count == 0) return affectsAssessors ? new("assessors", []) : null;
        return new(!overview ? "roster" : local ? "assignment" : "source", sessions.ToArray(),
            affectsAssessors);
    }
}
