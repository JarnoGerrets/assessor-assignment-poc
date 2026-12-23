using AssessorAssignment.Contracts.Sources;

namespace AssessorAssignment.Infrastructure.Sources;

public sealed class AssessorSourceClient(HttpClient http) : SourceHttpClient(http), IAssessorSource
{
    public Task<LookupResponse<Guid, AssessmentLinks>> LookupAssessmentLinksAsync(
        Guid domainId, Guid[] keys, CancellationToken cancellationToken) =>
        LookupAsync<Guid, AssessmentLinks>(domainId, "assessment-links", keys,
            x => x.AssessorId, x => Require(x.DomainId == domainId && x.AssessmentIds.Length > 0 &&
                !x.AssessmentIds.Contains(Guid.Empty) && x.AssessmentIds.Distinct().Count() == x.AssessmentIds.Length),
            cancellationToken);

    public Task<AssessorFacts[]> GetAssessorsAsync(Guid domainId, CancellationToken cancellationToken) =>
        GetAsync<AssessorFacts[]>(domainId, "/assessors",
            items => ValidateList(items, a => a.AssessorId, a => ValidateAssessor(a, domainId)), cancellationToken);

    public Task<AssessorFacts> GetAssessorAsync(Guid domainId, Guid assessorId, CancellationToken cancellationToken) =>
        GetAsync<AssessorFacts>(domainId, $"/assessors/{assessorId:D}", assessor =>
        {
            ValidateAssessor(assessor, domainId);
            Require(assessor.AssessorId == assessorId);
        }, cancellationToken);

    public Task<CandidateFacts[]> GetCandidatesAsync(Guid domainId, Guid assessmentId, CancellationToken cancellationToken) =>
        GetAsync<CandidateFacts[]>(domainId, $"/assessments/{assessmentId:D}/candidates",
            items => ValidateList(items, c => c.Assessor.AssessorId, c =>
            {
                ValidateAssessor(c.Assessor, domainId);
                Require(c.AssessmentId == assessmentId);
            }), cancellationToken);

    public Task<LookupResponse<Guid, AssessorFacts>> LookupAssessorsAsync(
        Guid domainId, Guid[] assessorIds, CancellationToken cancellationToken) =>
        LookupAsync<Guid, AssessorFacts>(domainId, "assessors", assessorIds,
            a => a.AssessorId, a => ValidateAssessor(a, domainId), cancellationToken);

    public Task<LookupResponse<QualificationKey, QualificationFacts>> LookupQualificationsAsync(
        Guid domainId, QualificationKey[] keys, CancellationToken cancellationToken) =>
        LookupAsync<QualificationKey, QualificationFacts>(domainId, "qualifications", keys, q => q.Key,
            q => Require(q.DomainId == domainId && q.Key.AssessmentId != Guid.Empty && q.Key.AssessorId != Guid.Empty),
            cancellationToken);

    private static void ValidateAssessor(AssessorFacts assessor, Guid domainId) =>
        Require(assessor.DomainId == domainId && assessor.AssessorId != Guid.Empty &&
            !string.IsNullOrWhiteSpace(assessor.EmployeeNumber));
}
