using AssessorAssignment.Contracts.Enums;
using AssessorAssignment.Contracts.Incoming;
using AssessorAssignment.Contracts.Sources;
using SimulationData;
using SourceHosting;

namespace StudentPublisher;

public sealed class StudentApi
{
    public static WebApplication Build(string[] args) => new StudentApi().Create(args);

    private readonly SourceRows<StudentUpserted> profiles = new(StudentData.All);
    private readonly SourceRows<ParticipationUpserted> rows = new(ParticipationData.All);

    private WebApplication Create(string[] args) => SourceApi.Build(args, 5181, "student-events", (app, group) =>
    {
        app.MapPost("/simulation/students/{id:guid}/name", (Guid id, NameChange change, HttpContext context) =>
            string.IsNullOrWhiteSpace(change.FirstName) ? Task.FromResult(Results.BadRequest()) :
                profiles.ChangeAsync(context, "student-events", "StudentPublisher", s => s.StudentId == id,
                    s => s with { FirstName = change.FirstName.Trim() }));

        app.MapPost("/simulation/participations/{id:guid}/enrollment", (Guid id, Change change, HttpContext context) =>
            rows.ChangeAsync(context, "student-events", "StudentPublisher", p => p.ParticipationId == id,
                p => p with { Status = change.Enabled ? EnrollmentStatus.Enrolled : EnrollmentStatus.Withdrawn }));

        group.MapGet("", (Guid domainId) => Domain(domainId));
        group.MapGet("/assessments", (Guid domainId) =>
            AssessmentData.All
        .Where(a => a.DomainId == domainId)
        .Select(a => new AssessmentFacts(a.AssessmentId, a.Code, a.Name))
        .OrderBy(a => a.Code)
        .ToArray());
        group.MapGet("/sessions", (Guid domainId) => Sessions(domainId).ToArray());
        group.MapGet("/sessions/{sessionId}", (Guid domainId, Guid sessionId) =>
            SourceApi.One(Sessions(domainId, sessionId).SingleOrDefault())).Produces<SessionFacts>();

        group.MapGet("/sessions/{sessionId}/participations", (Guid domainId, Guid sessionId) =>
            !ScopedSessions(domainId).Any(row => row.Session.SessionId == sessionId)
                ? Results.NotFound()
                : Results.Ok(Participations(domainId, sessionId).OrderBy(p => p.Student?.StudentNumber)
                    .ThenBy(p => p.ParticipationId).ToArray())).Produces<ParticipationFacts[]>();

        group.MapGet("/participations/{participationId}", (Guid domainId, Guid participationId) =>
            SourceApi.One(Participations(domainId, keys: [participationId]).SingleOrDefault()))
            .Produces<ParticipationFacts>();
        group.MapPost("/participations/lookup", (Guid domainId, LookupRequest<Guid> request) =>
            SourceApi.Lookup(request, keys => Participations(domainId, keys: keys), p => p.ParticipationId))
            .Produces<LookupResponse<Guid, ParticipationFacts>>();
        group.MapPost("/session-links/lookup", (Guid domainId, LookupRequest<SessionLinkKey> request) =>
            SourceApi.Lookup(request, keys => Links(domainId, keys), item => item.Key))
            .Produces<LookupResponse<SessionLinkKey, SessionLinks>>();
        group.MapPost("/enrollments/lookup", (Guid domainId, LookupRequest<Guid> request) =>
            SourceApi.Lookup(request, keys => Enrollments(domainId, keys), p => p.ParticipationId))
            .Produces<LookupResponse<Guid, EnrollmentFacts>>();
    });

    private IEnumerable<SessionLinks> Links(Guid domainId, HashSet<SessionLinkKey> keys)
    {
        var matches = new Dictionary<SessionLinkKey, HashSet<SessionLink>>();
        void Add(SessionLinkKind kind, Guid id, SessionLink session)
        {
            var key = new SessionLinkKey(kind, id);
            if (!keys.Contains(key)) return;
            if (!matches.TryGetValue(key, out var set)) matches[key] = set = [];
            set.Add(session);
        }

        var roster = rows.All.ToLookup(p => p.SessionId);
        foreach (var (_, session) in ScopedSessions(domainId))
        {
            var participants = roster[session.SessionId];
            var link = new SessionLink(session.SessionId, State(session.Status),
                participants.Any(p => p.Status == EnrollmentStatus.Enrolled));
            Add(SessionLinkKind.Session, session.SessionId, link);
            Add(SessionLinkKind.Assessment, session.AssessmentId, link);
            // S03 also shows withdrawn participants and separate attempts.
            foreach (var row in participants)
            {
                Add(SessionLinkKind.Student, row.StudentId, link);
                Add(SessionLinkKind.Participation, row.ParticipationId, link);
            }
        }
        return matches.Select(entry => new SessionLinks(domainId, entry.Key, entry.Value.ToArray()));
    }

    private static DomainFacts Domain(Guid domainId) =>
        new(domainId, DomainData.All.Single(d => d.DomainId == domainId).Name);

    private IEnumerable<SessionFacts> Sessions(Guid domainId, Guid? sessionId = null)
    {
        var domain = Domain(domainId);
        return from row in ScopedSessions(domainId)
               let session = row.Session
               let assessment = row.Assessment
               where sessionId == null || session.SessionId == sessionId
               join enrolled in rows.All.Where(p => p.Status == EnrollmentStatus.Enrolled)
                   on session.SessionId equals enrolled.SessionId into enrollments
               select new SessionFacts(session.SessionId, domain,
                   new AssessmentFacts(assessment.AssessmentId, assessment.Code, assessment.Name),
                   session.Type switch
                   {
                       AssessmentType.Scheduled => SessionType.Scheduled,
                       AssessmentType.Submission => SessionType.Submission,
                       _ => throw new InvalidDataException()
                   },
                   State(session.Status), session.StartsAt, session.Deadline,
                   enrollments.Select(p => p.ParticipationId).ToArray());
    }

    private IEnumerable<ParticipationFacts> Participations(Guid domainId, Guid? sessionId = null,
        HashSet<Guid>? keys = null) =>
        from row in ScopedParticipations(domainId)
        where (sessionId == null || row.Session.SessionId == sessionId)
            && (keys == null || keys.Contains(row.Participation.ParticipationId))
        join student in profiles.All on row.Participation.StudentId equals student.StudentId into students
        from student in students.DefaultIfEmpty()
        select new ParticipationFacts(domainId, row.Participation.ParticipationId, row.Participation.StudentId,
            student is null ? null : new StudentProfile(student.StudentNumber, student.FirstName, student.LastName),
            row.Session.SessionId, row.Session.AssessmentId, State(row.Session.Status),
            Enrollment(row.Participation.Status), row.Participation.IsResit);

    private IEnumerable<EnrollmentFacts> Enrollments(Guid domainId, HashSet<Guid> keys) =>
        from row in ScopedParticipations(domainId)
        where keys.Contains(row.Participation.ParticipationId)
        select new EnrollmentFacts(domainId, row.Participation.ParticipationId, Enrollment(row.Participation.Status));

    private IEnumerable<(AssessmentUpserted Assessment, AssessmentSessionUpserted Session)> ScopedSessions(Guid domainId) =>
        from assessment in AssessmentData.All
        where assessment.DomainId == domainId
        join session in AssessmentSessionData.All on assessment.AssessmentId equals session.AssessmentId
        select (assessment, session);

    private IEnumerable<(AssessmentSessionUpserted Session, ParticipationUpserted Participation)> ScopedParticipations(Guid domainId) =>
        from row in ScopedSessions(domainId)
        join participation in rows.All on row.Session.SessionId equals participation.SessionId
        select (row.Session, participation);

    private static SessionState State(AssessmentSessionStatus status) => status switch
    {
        AssessmentSessionStatus.Scheduled => SessionState.Scheduled,
        AssessmentSessionStatus.Completed => SessionState.Completed,
        AssessmentSessionStatus.Cancelled => SessionState.Cancelled,
        _ => throw new InvalidDataException()
    };

    private static EnrollmentState Enrollment(EnrollmentStatus status) => status switch
    {
        EnrollmentStatus.Enrolled => EnrollmentState.Enrolled,
        EnrollmentStatus.Withdrawn => EnrollmentState.Withdrawn,
        _ => throw new InvalidDataException()
    };
}
