using AssessorAssignment.Contracts.Incoming;
using AssessorAssignment.Contracts.Sources;
using SimulationData;
using SourceHosting;

namespace AssessorPublisher;

public sealed class AssessorApi
{
    public static WebApplication Build(string[] args) => new AssessorApi().Create(args);

    private readonly SourceRows<AssessorUpserted> staff = new(AssessorData.All);
    private readonly SourceRows<AssessorQualificationUpserted> relations = new(QualificationData.All);

    private WebApplication Create(string[] args) => SourceApi.Build(args, 5182, "assessor-events", (app, group) =>
    {
        app.MapPost("/simulation/assessors/{id:guid}/name", (Guid id, NameChange change, HttpContext context) =>
            string.IsNullOrWhiteSpace(change.FirstName) ? Task.FromResult(Results.BadRequest()) :
                staff.ChangeAsync(context, "assessor-events", "AssessorPublisher", a => a.AssessorId == id,
                    a => a with { FirstName = change.FirstName.Trim() }));

        app.MapPost("/simulation/assessors/{id:guid}/certification", (Guid id, Change change, HttpContext context) =>
            staff.ChangeAsync(context, "assessor-events", "AssessorPublisher", a => a.AssessorId == id,
                a => a with { IsCertified = change.Enabled }));
        app.MapPost("/simulation/assessors/{id:guid}/qualifications/{assessment:guid}",
            (Guid id, Guid assessment, Change change, HttpContext context) =>
                relations.ChangeAsync(context, "assessor-events", "AssessorPublisher",
                    q => q.AssessorId == id && q.AssessmentId == assessment,
                    q => q with { IsQualified = change.Enabled }));

        group.MapGet("/assessors", (Guid domainId) => new Scope(this, domainId).Assessors.Values.ToArray());
        group.MapGet("/assessors/{assessorId}", (Guid domainId, Guid assessorId) =>
            SourceApi.One(new Scope(this, domainId).Assessors.GetValueOrDefault(assessorId))).Produces<AssessorFacts>();
        group.MapPost("/assessors/lookup", (Guid domainId, LookupRequest<Guid> request) =>
            SourceApi.Lookup(request, keys => new Scope(this, domainId).Assessors.Values
                .Where(a => keys.Contains(a.AssessorId)), a => a.AssessorId))
            .Produces<LookupResponse<Guid, AssessorFacts>>();

        group.MapGet("/assessments/{assessmentId}/candidates", (Guid domainId, Guid assessmentId) =>
        {
            var scope = new Scope(this, domainId);
            if (!scope.Assessments.Contains(assessmentId))
                return Results.NotFound();

            // Return source facts. The central application decides eligibility and excludes the incumbent.
            return Results.Ok(scope.Assessors.Values.Select(a => new CandidateFacts(a, assessmentId,
                scope.Qualified(new QualificationKey(a.AssessorId, assessmentId)))).ToArray());
        }).Produces<CandidateFacts[]>();

        group.MapPost("/assessment-links/lookup", (Guid domainId, LookupRequest<Guid> request) =>
            SourceApi.Lookup(request, keys => new Scope(this, domainId).Links(domainId, keys), a => a.AssessorId))
            .Produces<LookupResponse<Guid, AssessmentLinks>>();

        group.MapPost("/qualifications/lookup", (Guid domainId, LookupRequest<QualificationKey> request) =>
            SourceApi.Lookup(request, keys => new Scope(this, domainId).Qualifications(keys), q => q.Key))
            .Produces<LookupResponse<QualificationKey, QualificationFacts>>();
    });

    // A relationship on any assessment in this domain establishes visibility, even when false.
    private sealed class Scope
    {
        private readonly Dictionary<QualificationKey, bool> _relations;
        public HashSet<Guid> Assessments { get; }
        public Dictionary<Guid, AssessorFacts> Assessors { get; }

        public Scope(AssessorApi api, Guid domainId)
        {
            Assessments = AssessmentData.All.Where(a => a.DomainId == domainId)
                .Select(a => a.AssessmentId).ToHashSet();
            _relations = api.relations.All.Where(q => Assessments.Contains(q.AssessmentId))
                .ToDictionary(q => new QualificationKey(q.AssessorId, q.AssessmentId), q => q.IsQualified);
            var visible = _relations.Keys.Select(k => k.AssessorId).ToHashSet();
            Assessors = api.staff.All.Where(a => visible.Contains(a.AssessorId))
                .ToDictionary(a => a.AssessorId, a => new AssessorFacts(domainId, a.AssessorId,
                    a.EmployeeNumber, a.FirstName, a.LastName, a.IsCertified));
            if (Assessors.Count != visible.Count)
                throw new InvalidDataException();
        }

        public IEnumerable<AssessmentLinks> Links(Guid domainId, HashSet<Guid> keys) =>
            _relations.Where(pair => pair.Value && keys.Contains(pair.Key.AssessorId))
                .GroupBy(pair => pair.Key.AssessorId, pair => pair.Key.AssessmentId)
                .Select(group => new AssessmentLinks(domainId, group.Key, group.ToArray()));

        public bool? Qualified(QualificationKey key) => _relations.TryGetValue(key, out var value) ? value : null;

        public IEnumerable<QualificationFacts> Qualifications(HashSet<QualificationKey> keys)
        {
            foreach (var key in keys)
                if (Assessments.Contains(key.AssessmentId) && Assessors.TryGetValue(key.AssessorId, out var assessor))
                    yield return new QualificationFacts(assessor.DomainId, key, assessor.IsCertified, Qualified(key));
        }
    }
}
