using AssessorAssignment.Contracts.Sources;
using SimulationData;
using SourceHosting;

namespace AssessorPublisher;

public static class AssessorApi
{
    public static WebApplication Build(string[] args) => SourceApi.Build(args, 5182, group =>
    {
        group.MapGet("/assessors", (Guid domainId) => new Scope(domainId).Assessors.Values.ToArray());
        group.MapGet("/assessors/{assessorId}", (Guid domainId, Guid assessorId) =>
            SourceApi.One(new Scope(domainId).Assessors.GetValueOrDefault(assessorId))).Produces<AssessorFacts>();
        group.MapPost("/assessors/lookup", (Guid domainId, LookupRequest<Guid> request) =>
            SourceApi.Lookup(request, keys => new Scope(domainId).Assessors.Values
                .Where(a => keys.Contains(a.AssessorId)), a => a.AssessorId))
            .Produces<LookupResponse<Guid, AssessorFacts>>();

        group.MapGet("/assessments/{assessmentId}/candidates", (Guid domainId, Guid assessmentId) =>
        {
            var scope = new Scope(domainId);
            if (!scope.Assessments.Contains(assessmentId))
                return Results.NotFound();

            // Return source facts. The central application decides eligibility and excludes the incumbent.
            return Results.Ok(scope.Assessors.Values.Select(a => new CandidateFacts(a, assessmentId,
                scope.Qualified(new QualificationKey(a.AssessorId, assessmentId)))).ToArray());
        }).Produces<CandidateFacts[]>();

        group.MapPost("/qualifications/lookup", (Guid domainId, LookupRequest<QualificationKey> request) =>
            SourceApi.Lookup(request, keys => new Scope(domainId).Qualifications(keys), q => q.Key))
            .Produces<LookupResponse<QualificationKey, QualificationFacts>>();
    });

    // A relationship on any assessment in this domain establishes visibility, even when false.
    private sealed class Scope
    {
        private readonly Dictionary<QualificationKey, bool> _relations;
        public HashSet<Guid> Assessments { get; }
        public Dictionary<Guid, AssessorFacts> Assessors { get; }

        public Scope(Guid domainId)
        {
            Assessments = AssessmentData.All.Where(a => a.DomainId == domainId)
                .Select(a => a.AssessmentId).ToHashSet();
            _relations = QualificationData.All.Where(q => Assessments.Contains(q.AssessmentId))
                .ToDictionary(q => new QualificationKey(q.AssessorId, q.AssessmentId), q => q.IsQualified);
            var visible = _relations.Keys.Select(k => k.AssessorId).ToHashSet();
            Assessors = AssessorData.All.Where(a => visible.Contains(a.AssessorId))
                .ToDictionary(a => a.AssessorId, a => new AssessorFacts(domainId, a.AssessorId,
                    a.EmployeeNumber, a.FirstName, a.LastName, a.IsCertified));
            if (Assessors.Count != visible.Count)
                throw new InvalidDataException();
        }

        public bool? Qualified(QualificationKey key) => _relations.TryGetValue(key, out var value) ? value : null;

        public IEnumerable<QualificationFacts> Qualifications(HashSet<QualificationKey> keys)
        {
            foreach (var key in keys)
                if (Assessments.Contains(key.AssessmentId) && Assessors.TryGetValue(key.AssessorId, out var assessor))
                    yield return new QualificationFacts(assessor.DomainId, key, assessor.IsCertified, Qualified(key));
        }
    }
}
