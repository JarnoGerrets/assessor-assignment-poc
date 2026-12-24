using AssessorAssignment.Contracts.Sources;

namespace AssessorAssignment.Infrastructure.Sources;

public sealed class StudentSourceClient(HttpClient http) : SourceHttpClient(http), IStudentSource
{
    public Task<LookupResponse<SessionLinkKey, SessionLinks>> LookupSessionLinksAsync(
        Guid domainId, SessionLinkKey[] keys, CancellationToken cancellationToken) =>
        LookupAsync<SessionLinkKey, SessionLinks>(domainId, "session-links", keys,
            x => x.Key, x =>
            {
                Require(x.DomainId == domainId && x.Sessions.Length > 0);
                ValidateList(x.Sessions, s => s.SessionId, s =>
                    Require(s.SessionId != Guid.Empty && Enum.IsDefined(s.Status) &&
                        (x.Key.Kind != SessionLinkKind.Session || x.Key.Id == s.SessionId)));
            }, cancellationToken);

    public Task<DomainFacts> GetDomainAsync(Guid domainId, CancellationToken cancellationToken) =>
        GetAsync<DomainFacts>(domainId, "", domain => ValidateDomain(domain, domainId), cancellationToken);

    public Task<AssessmentFacts[]> GetAssessmentsAsync(Guid domainId, CancellationToken cancellationToken) =>
    GetAsync<AssessmentFacts[]>(domainId, "/assessments",
        assessments => ValidateList(assessments, a => a.AssessmentId, ValidateAssessment), cancellationToken);

    public Task<SessionFacts[]> GetSessionsAsync(Guid domainId, CancellationToken cancellationToken) =>
        GetAsync<SessionFacts[]>(domainId, "/sessions",
            sessions => ValidateList(sessions, s => s.SessionId, s => ValidateSession(s, domainId)), cancellationToken);

    public Task<SessionFacts> GetSessionAsync(Guid domainId, Guid sessionId, CancellationToken cancellationToken) =>
        GetAsync<SessionFacts>(domainId, $"/sessions/{sessionId:D}", session =>
        {
            ValidateSession(session, domainId);
            Require(session.SessionId == sessionId);
        }, cancellationToken);

    public Task<ParticipationFacts[]> GetParticipantsAsync(Guid domainId, Guid sessionId, CancellationToken cancellationToken) =>
        GetAsync<ParticipationFacts[]>(domainId, $"/sessions/{sessionId:D}/participations",
            items => ValidateList(items, p => p.ParticipationId, p =>
            {
                ValidateParticipation(p, domainId);
                Require(p.SessionId == sessionId);
            }), cancellationToken);

    public Task<ParticipationFacts> GetParticipationAsync(Guid domainId, Guid participationId, CancellationToken cancellationToken) =>
        GetAsync<ParticipationFacts>(domainId, $"/participations/{participationId:D}", p =>
        {
            ValidateParticipation(p, domainId);
            Require(p.ParticipationId == participationId);
        }, cancellationToken);

    public Task<LookupResponse<Guid, ParticipationFacts>> LookupParticipationsAsync(
        Guid domainId, Guid[] participationIds, CancellationToken cancellationToken) =>
        LookupAsync<Guid, ParticipationFacts>(domainId, "participations", participationIds,
            p => p.ParticipationId, p => ValidateParticipation(p, domainId), cancellationToken);

    public Task<LookupResponse<Guid, EnrollmentFacts>> LookupEnrollmentsAsync(
        Guid domainId, Guid[] participationIds, CancellationToken cancellationToken) =>
        LookupAsync<Guid, EnrollmentFacts>(domainId, "enrollments", participationIds,
            e => e.ParticipationId, e => Require(e.DomainId == domainId && e.ParticipationId != Guid.Empty), cancellationToken);

    private static void ValidateDomain(DomainFacts domain, Guid domainId) =>
        Require(domain.DomainId == domainId && domainId != Guid.Empty && !string.IsNullOrWhiteSpace(domain.Name));

    private static void ValidateSession(SessionFacts session, Guid domainId)
    {
        ValidateDomain(session.Domain, domainId);
        ValidateAssessment(session.Assessment);

        Require(session.SessionId != Guid.Empty &&
            !session.EnrolledParticipationIds.Contains(Guid.Empty) &&
            session.EnrolledParticipationIds.Distinct().Count() == session.EnrolledParticipationIds.Length);
    }

    private static void ValidateParticipation(ParticipationFacts participation, Guid domainId)
    {
        Require(participation.DomainId == domainId && participation.ParticipationId != Guid.Empty &&
            participation.AssessmentId != Guid.Empty && participation.SessionId != Guid.Empty &&
            participation.StudentId != Guid.Empty);
        // Keep a missing student explicit so a single incomplete row need not invalidate a whole roster.
        if (participation.Student is { } student)
            Require(!string.IsNullOrWhiteSpace(student.StudentNumber));
    }

    private static void ValidateAssessment(AssessmentFacts assessment) =>
    Require(assessment.AssessmentId != Guid.Empty &&
        !string.IsNullOrWhiteSpace(assessment.Code) &&
        !string.IsNullOrWhiteSpace(assessment.Name));
}
