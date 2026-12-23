using AssessorAssignment.Contracts.Sources;

namespace AssessorAssignment.Infrastructure.Sources;

public interface IAssessorSource
{
    Task<LookupResponse<Guid, AssessmentLinks>> LookupAssessmentLinksAsync(
        Guid domainId, Guid[] keys, CancellationToken cancellationToken);
    Task<AssessorFacts[]> GetAssessorsAsync(Guid domainId, CancellationToken cancellationToken);
    Task<AssessorFacts> GetAssessorAsync(Guid domainId, Guid assessorId, CancellationToken cancellationToken);
    Task<CandidateFacts[]> GetCandidatesAsync(Guid domainId, Guid assessmentId, CancellationToken cancellationToken);
    Task<LookupResponse<Guid, AssessorFacts>> LookupAssessorsAsync(
        Guid domainId, Guid[] assessorIds, CancellationToken cancellationToken);
    Task<LookupResponse<QualificationKey, QualificationFacts>> LookupQualificationsAsync(
        Guid domainId, QualificationKey[] keys, CancellationToken cancellationToken);
}
