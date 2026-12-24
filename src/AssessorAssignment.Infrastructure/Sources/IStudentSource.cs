using AssessorAssignment.Contracts.Sources;

namespace AssessorAssignment.Infrastructure.Sources;

public interface IStudentSource
{
    Task<LookupResponse<SessionLinkKey, SessionLinks>> LookupSessionLinksAsync(
        Guid domainId, SessionLinkKey[] keys, CancellationToken cancellationToken);
    Task<DomainFacts> GetDomainAsync(Guid domainId, CancellationToken cancellationToken);

    Task<AssessmentFacts[]> GetAssessmentsAsync(Guid domainId, CancellationToken cancellationToken);

    Task<SessionFacts[]> GetSessionsAsync(Guid domainId, CancellationToken cancellationToken);
    Task<SessionFacts> GetSessionAsync(Guid domainId, Guid sessionId, CancellationToken cancellationToken);
    Task<ParticipationFacts[]> GetParticipantsAsync(Guid domainId, Guid sessionId, CancellationToken cancellationToken);
    Task<ParticipationFacts> GetParticipationAsync(Guid domainId, Guid participationId, CancellationToken cancellationToken);
    Task<LookupResponse<Guid, ParticipationFacts>> LookupParticipationsAsync(
        Guid domainId, Guid[] participationIds, CancellationToken cancellationToken);
    Task<LookupResponse<Guid, EnrollmentFacts>> LookupEnrollmentsAsync(
        Guid domainId, Guid[] participationIds, CancellationToken cancellationToken);
}
