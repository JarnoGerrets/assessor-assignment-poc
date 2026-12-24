using AssessorAssignment.Contracts.Enums;
using AssessorAssignment.Contracts.Sources;
using AssessorAssignment.Infrastructure.Persistence;
using System.Collections.Concurrent;
using System.Net;
using System.Net.Http.Json;
using System.Text.Json;

namespace AssessorAssignment.Tests.Api;

// Mutable facts behind the real source clients. No EF queries or tracking.
internal sealed class TestSources
{
    public List<EducationalDomain> EducationalDomains { get; } = [];
    public List<Assessment> Assessments { get; } = [];
    public List<AssessmentSession> AssessmentSessions { get; } = [];
    public List<Participation> Participations { get; } = [];
    public List<Student> Students { get; } = [];
    public List<Assessor> Assessors { get; } = [];
    public List<AssessorQualification> AssessorQualifications { get; } = [];
    public ConcurrentQueue<string> Paths { get; } = new();
    public Func<HttpRequestMessage, CancellationToken, Task<HttpResponseMessage?>>? Intercept { get; set; }

    public HttpClient CreateClient(AssignmentDbContext db) =>
        new(new Handler(this, db)) { BaseAddress = new Uri("http://sources.test/") };

    private sealed class Handler(TestSources sources, AssignmentDbContext db) : HttpMessageHandler
    {
        internal static readonly JsonSerializerOptions Json = new();

        static Handler() => SourceHttp.Configure(Json);

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken token)
        {
            Assert.Null(db.Database.CurrentTransaction);
            var path = request.RequestUri!.AbsolutePath;
            sources.Paths.Enqueue(path);
            if (sources.Intercept is { } intercept && await intercept(request, token) is { } response)
                return response;

            var segments = path.TrimStart('/').Split('/');
            Assert.Equal(["api", "domains"], segments[..2]);
            var domain = Guid.Parse(segments[2]);
            var route = segments[3..];
            var facts = await sources.ResolveAsync(domain, route, request, token);
            if (facts is null)
                return new HttpResponseMessage(HttpStatusCode.NotFound);

            return new HttpResponseMessage(HttpStatusCode.OK) { Content = JsonContent.Create(facts, options: Json) };
        }
    }

    private async Task<object?> ResolveAsync(Guid domainId, string[] route, HttpRequestMessage request, CancellationToken token)
    {
        var domain = EducationalDomains.SingleOrDefault(d => d.DomainId == domainId);
        if (domain is null)
            return null;

        var assessments = Assessments.Where(a => a.DomainId == domainId).ToDictionary(a => a.AssessmentId);
        var sessions = AssessmentSessions.Where(s => assessments.ContainsKey(s.AssessmentId)).ToDictionary(s => s.SessionId);
        var rows = Participations.Where(p => sessions.ContainsKey(p.SessionId)).ToDictionary(p => p.ParticipationId);
        var qualifications = AssessorQualifications.Where(q => assessments.ContainsKey(q.AssessmentId))
            .ToDictionary(q => new QualificationKey(q.AssessorId, q.AssessmentId), q => (bool?)q.IsQualified);
        var visible = qualifications.Keys.Select(k => k.AssessorId).ToHashSet();
        var staff = Assessors.Where(a => visible.Contains(a.AssessorId)).ToDictionary(a => a.AssessorId);

        SessionFacts Session(AssessmentSession session)
        {
            var a = assessments[session.AssessmentId];
            return new SessionFacts(session.SessionId, new DomainFacts(domainId, domain.Name),
                new AssessmentFacts(a.AssessmentId, a.Code, a.Name), Enum.Parse<SessionType>(session.Type.ToString()),
                Enum.Parse<SessionState>(session.Status.ToString()), session.StartsAt, session.Deadline,
                rows.Values.Where(p => p.SessionId == session.SessionId && p.Status == EnrollmentStatus.Enrolled)
                    .Select(p => p.ParticipationId).ToArray());
        }

        ParticipationFacts Participant(Participation p)
        {
            var s = sessions[p.SessionId];
            var student = Students.SingleOrDefault(x => x.StudentId == p.StudentId);
            return new ParticipationFacts(domainId, p.ParticipationId, p.StudentId,
                student is null ? null : new StudentProfile(student.StudentNumber, student.FirstName, student.LastName),
                p.SessionId, s.AssessmentId, Enum.Parse<SessionState>(s.Status.ToString()),
                Enum.Parse<EnrollmentState>(p.Status.ToString()), p.IsResit);
        }

        CandidateFacts Candidate(Assessor a, Guid assessmentId) => new(
            new AssessorFacts(domainId, a.AssessorId, a.EmployeeNumber, a.FirstName, a.LastName, a.IsCertified),
            assessmentId, qualifications.GetValueOrDefault(new QualificationKey(a.AssessorId, assessmentId)));

        async Task<TKey[]> Keys<TKey>()
        {
            Assert.Equal(HttpMethod.Post, request.Method);
            var lookup = await request.Content!.ReadFromJsonAsync<LookupRequest<TKey>>(Handler.Json, token);
            Assert.NotNull(lookup);
            Assert.NotEmpty(lookup.Keys);
            Assert.Distinct(lookup.Keys);
            return lookup.Keys;
        }

        switch (route)
        {
            case ["assessments"]:
                return assessments.Values
                    .Select(a => new AssessmentFacts(a.AssessmentId, a.Code, a.Name))
                    .OrderBy(a => a.Code)
                    .ToArray();

            case ["assessors"]:
                return staff.Values
                    .Select(a => new AssessorFacts(domainId, a.AssessorId, a.EmployeeNumber, a.FirstName, a.LastName, a.IsCertified))
                    .ToArray();

            case ["enrollments", "lookup"]:
                var enrollmentIds = await Keys<Guid>();

                var enrollments = enrollmentIds
                    .Where(rows.ContainsKey)
                    .Select(key => rows[key])
                    .Select(p => new EnrollmentFacts(domainId, p.ParticipationId, Enum.Parse<EnrollmentState>(p.Status.ToString())))
                    .ToArray();

                return new LookupResponse<Guid, EnrollmentFacts>(
                    enrollments, enrollmentIds.Except(rows.Keys).ToArray());
            case ["sessions"]:
                return sessions.Values.Select(Session).ToArray();
            case ["sessions", var id]:
                return sessions.TryGetValue(Guid.Parse(id), out var session) ? Session(session) : null;
            case ["sessions", var id, "participations"]:
                var sessionId = Guid.Parse(id);
                return sessions.ContainsKey(sessionId)
                    ? rows.Values.Where(p => p.SessionId == sessionId).Select(Participant).ToArray()
                    : null;
            case ["participations", "lookup"]:
                var ids = await Keys<Guid>();
                return new LookupResponse<Guid, ParticipationFacts>(
                    ids.Where(rows.ContainsKey).Reverse().Select(key => Participant(rows[key])).ToArray(),
                    ids.Except(rows.Keys).ToArray());
            case ["participations", var id]:
                return rows.TryGetValue(Guid.Parse(id), out var row) ? Participant(row) : null;
            case ["assessments", var id, "candidates"]:
                var assessmentId = Guid.Parse(id);
                return assessments.ContainsKey(assessmentId)
                    ? staff.Values.Select(a => Candidate(a, assessmentId)).ToArray()
                    : null;
            case ["assessors", "lookup"]:
                var assessorIds = await Keys<Guid>();
                var profiles = assessorIds.Where(staff.ContainsKey).Reverse().Select(key => staff[key])
                    .Select(a => new AssessorFacts(domainId, a.AssessorId, a.EmployeeNumber, a.FirstName, a.LastName, a.IsCertified))
                    .ToArray();
                return new LookupResponse<Guid, AssessorFacts>(profiles, assessorIds.Except(staff.Keys).ToArray());
            case ["assessment-links", "lookup"]:
                var staffIds = await Keys<Guid>();
                var assessmentsByStaff = qualifications.Where(q => staffIds.Contains(q.Key.AssessorId) && q.Value == true)
                    .GroupBy(q => q.Key.AssessorId, q => q.Key.AssessmentId)
                    .Select(g => new AssessmentLinks(domainId, g.Key, g.ToArray())).ToArray();
                return new LookupResponse<Guid, AssessmentLinks>(assessmentsByStaff,
                    staffIds.Except(assessmentsByStaff.Select(x => x.AssessorId)).ToArray());
            case ["session-links", "lookup"]:
                var requested = await Keys<SessionLinkKey>();
                var links = new List<SessionLinks>();
                foreach (var key in requested)
                {
                    var found = sessions.Values.Where(s => key.Kind switch
                    {
                        SessionLinkKind.Session => s.SessionId == key.Id,
                        SessionLinkKind.Assessment => s.AssessmentId == key.Id,
                        SessionLinkKind.Student => rows.Values.Any(p => p.StudentId == key.Id && p.SessionId == s.SessionId),
                        _ => rows.GetValueOrDefault(key.Id)?.SessionId == s.SessionId
                    }).Select(s => new SessionLink(s.SessionId, Session(s).Status,
                        Session(s).EnrolledParticipationIds.Length > 0)).ToArray();
                    if (found.Length > 0) links.Add(new SessionLinks(domainId, key, found));
                }
                return new LookupResponse<SessionLinkKey, SessionLinks>(links.ToArray(),
                    requested.Except(links.Select(x => x.Key)).ToArray());
            case ["qualifications", "lookup"]:
                var keys = await Keys<QualificationKey>();
                var items = keys.Where(k => staff.ContainsKey(k.AssessorId) && assessments.ContainsKey(k.AssessmentId))
                    .Reverse().Select(k => new QualificationFacts(domainId, k, staff[k.AssessorId].IsCertified,
                        qualifications.GetValueOrDefault(k))).ToArray();
                return new LookupResponse<QualificationKey, QualificationFacts>(items, keys.Except(items.Select(i => i.Key)).ToArray());
            default:
                throw new Xunit.Sdk.XunitException($"Unexpected source request {request.RequestUri}");
        }
    }
}

// Mutable HTTP fixture rows only. These types never enter the application model.
internal sealed class EducationalDomain
{
    public Guid DomainId { get; set; }
    public required string Name { get; set; }
}

internal sealed class Assessment
{
    public Guid AssessmentId { get; set; }
    public Guid DomainId { get; set; }
    public required string Code { get; set; }
    public required string Name { get; set; }
}

internal sealed class AssessmentSession
{
    public Guid SessionId { get; set; }
    public Guid AssessmentId { get; set; }
    public AssessmentType Type { get; set; }
    public AssessmentSessionStatus Status { get; set; }
    public DateTimeOffset? StartsAt { get; set; }
    public DateTimeOffset? Deadline { get; set; }
}

internal sealed class Assessor
{
    public Guid AssessorId { get; set; }
    public required string EmployeeNumber { get; set; }
    public required string FirstName { get; set; }
    public required string LastName { get; set; }
    public bool IsCertified { get; set; }
}

internal sealed class AssessorQualification
{
    public Guid AssessorId { get; set; }
    public Guid AssessmentId { get; set; }
    public bool IsQualified { get; set; }
}

internal sealed class Student
{
    public Guid StudentId { get; set; }
    public required string StudentNumber { get; set; }
    public required string FirstName { get; set; }
    public required string LastName { get; set; }
}

internal sealed class Participation
{
    public Guid ParticipationId { get; set; }
    public Guid StudentId { get; set; }
    public Guid SessionId { get; set; }
    public EnrollmentStatus Status { get; set; }
    public bool IsResit { get; set; }
}
