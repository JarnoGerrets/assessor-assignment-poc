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
                    keys.Add(new(SessionLinkKind.Assessment, q.AssessmentId));
                    break;
            }
        }

        if (staff.Count > 0)
        {
            var links = await assessors.LookupAssessmentLinksAsync(domain, staff.ToArray(), ct);
            foreach (var id in links.Items.SelectMany(link => link.AssessmentIds))
                keys.Add(new(SessionLinkKind.Assessment, id));
        }

        if (keys.Count > 0)
        {
            var links = await students.LookupSessionLinksAsync(domain, keys.ToArray(), ct);
            foreach (var item in links.Items)
            {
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

        if (sessions.Count == 0) return null;
        return new(!overview ? "roster" : local ? "assignment" : "source", sessions.ToArray());
    }
}
