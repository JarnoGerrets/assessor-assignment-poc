using AssessorAssignment.Api.Sources;
using AssessorAssignment.Contracts.Sources;
using AssessorAssignment.Infrastructure.Sources;
using AssessorPublisher;
using Microsoft.AspNetCore.Builder;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using SimulationData;
using StudentPublisher;
using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;

namespace AssessorAssignment.Tests.Sources;

public sealed class SourceHosts : IAsyncLifetime
{
    private static readonly string[] Args = ["--urls", "http://127.0.0.1:0", "--Logging:LogLevel:Default", "Warning"];
    public WebApplication Student { get; } = StudentApi.Build(Args);
    public WebApplication Assessor { get; } = AssessorApi.Build(Args);
    public ServiceProvider Services { get; private set; } = null!;

    public async Task InitializeAsync()
    {
        await Student.StartAsync();
        await Assessor.StartAsync();
        var config = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["Sources:Student:BaseAddress"] = Student.Urls.Single(),
            ["Sources:Student:TimeoutSeconds"] = "5",
            ["Sources:Assessor:BaseAddress"] = Assessor.Urls.Single(),
            ["Sources:Assessor:TimeoutSeconds"] = "5"
        }).Build();

        // No Service Bus, EF or fallback services in this container.
        Services = new ServiceCollection().AddSourceClients(config).BuildServiceProvider();
    }

    public async Task DisposeAsync()
    {
        if (Services is not null)
            await Services.DisposeAsync();
        await Assessor.DisposeAsync();
        await Student.DisposeAsync();
    }
}

public sealed class SourceIntegrationTests(SourceHosts hosts) : IClassFixture<SourceHosts>
{
    private readonly IStudentSource _students = hosts.Services.GetRequiredService<IStudentSource>();
    private readonly IAssessorSource _assessors = hosts.Services.GetRequiredService<IAssessorSource>();
    private static readonly Guid Technology = DomainData.All[0].DomainId;
    private static readonly Guid Business = DomainData.All[1].DomainId;

    [Fact]
    public async Task BothHostsServeHealthAndOpenApi()
    {
        using var http = new HttpClient();
        foreach (var host in new[] { hosts.Student, hosts.Assessor })
        {
            var url = host.Urls.Single();
            Assert.Equal("Healthy", await http.GetStringAsync($"{url}/health"));
            var spec = await http.GetFromJsonAsync<JsonElement>($"{url}/openapi/v1.json");
            var paths = spec.GetProperty("paths");
            Assert.Equal(host == hosts.Student ? 9 : 6, paths.EnumerateObject().Count(p => p.Name.StartsWith("/api/domains/{domainId}")));
            Assert.Equal(host == hosts.Student ? 2 : 3, paths.EnumerateObject().Count(p => p.Name.StartsWith("/simulation/")));
        }
    }

    [Fact]
    public async Task GetAssessmentsAsync_ReturnsOnlyAssessmentsWithinDomain()
    {
        foreach (var domain in DomainData.All)
        {
            var assessments = await _students.GetAssessmentsAsync(domain.DomainId, default);

            var expected = AssessmentData.All
                .Where(a => a.DomainId == domain.DomainId)
                .Select(a => new AssessmentFacts(a.AssessmentId, a.Code, a.Name))
                .OrderBy(a => a.Code)
                .ToArray();

            Assert.Equal(expected, assessments);
        }
    }

    [Fact]
    public async Task Reverse_links_cover_multiple_domains_and_sessions_without_profiles()
    {
        var student = new SessionLinkKey(SessionLinkKind.Student, StudentData.All[52].StudentId);
        var unknown = new SessionLinkKey(SessionLinkKind.Student, Guid.NewGuid());
        var tech = await _students.LookupSessionLinksAsync(Technology, [student, unknown, student], default);
        var business = await _students.LookupSessionLinksAsync(Business, [student], default);
        Assert.Equal(unknown, Assert.Single(tech.NotFound));
        var withdrawn = Assert.Single(tech.Items);
        Assert.Equal(3, withdrawn.Sessions.Length);
        Assert.All(withdrawn.Sessions, link => Assert.Contains(ParticipationData.All,
            p => p.SessionId == link.SessionId && p.StudentId == student.Id &&
                 p.Status == AssessorAssignment.Contracts.Enums.EnrollmentStatus.Withdrawn));
        var home = Assert.Single(business.Items);
        Assert.Equal(6, home.Sessions.Length);
        Assert.Empty(home.Sessions.Intersect(withdrawn.Sessions));

        var id = AssessorData.All[0].AssessorId;
        var staff = await _assessors.LookupAssessmentLinksAsync(Technology, [id, id], default);
        Assert.Equal(3, Assert.Single(staff.Items).AssessmentIds.Length);
        Assert.Empty((await _assessors.LookupAssessmentLinksAsync(Business, [id], default)).Items);
    }

    [Fact]
    public async Task AllSessionAndRosterFactsMatchPublishedRecords()
    {
        var seen = new HashSet<Guid>();
        var profiles = StudentData.All.ToDictionary(s => s.StudentId);
        foreach (var domain in DomainData.All)
        {
            var id = domain.DomainId;
            var details = await _students.GetDomainAsync(id, default);
            Assert.Equal(new DomainFacts(id, domain.Name), details);
            var sessions = await _students.GetSessionsAsync(id, default);
            Assert.Equal(6, sessions.Length);
            foreach (var session in sessions)
            {
                var source = StudentFixtureEvents.Create(AssessmentSessionData.All.Single(s => s.SessionId == session.SessionId)).Data;
                var assessment = AssessmentData.All.Single(a => a.AssessmentId == source.AssessmentId);
                Assert.Equal(id, assessment.DomainId);
                Assert.Equal(details, session.Domain);
                Assert.Equal(new AssessmentFacts(assessment.AssessmentId, assessment.Code, assessment.Name), session.Assessment);
                Assert.Equal(source.Type.ToString(), session.Type.ToString());
                Assert.Equal(source.Status.ToString(), session.Status.ToString());
                Assert.Equal(source.StartsAt, session.StartsAt);
                Assert.Equal(source.Deadline, session.Deadline);
                var single = await _students.GetSessionAsync(id, source.SessionId, default);
                Assert.Equivalent(session, single, strict: true);
                var rows = await _students.GetParticipantsAsync(id, source.SessionId, default);
                Assert.Equal(rows.Where(p => p.EnrollmentStatus == EnrollmentState.Enrolled)
                    .Select(p => p.ParticipationId).Order(), session.EnrolledParticipationIds.Order());
                foreach (var row in rows)
                {
                    Assert.True(seen.Add(row.ParticipationId));
                    var original = StudentFixtureEvents.Create(ParticipationData.All.Single(p => p.ParticipationId == row.ParticipationId)).Data;
                    var student = profiles[original.StudentId];
                    Assert.Equal(original.StudentId, row.StudentId);
                    Assert.Equal(original.SessionId, row.SessionId);
                    Assert.Equal(source.AssessmentId, row.AssessmentId);
                    Assert.Equal(session.Status, row.SessionStatus);
                    Assert.Equal(original.Status.ToString(), row.EnrollmentStatus.ToString());
                    Assert.Equal(original.IsResit, row.IsResit);
                    Assert.Equal(new StudentProfile(student.StudentNumber, student.FirstName, student.LastName), row.Student);
                }
            }
        }
        Assert.Equal(ParticipationData.All.Count, seen.Count);
    }

    [Fact]
    public async Task AStudentInTwoDomainsDoesNotGrantAccessToTheirOtherParticipation()
    {
        var sessions = await _students.GetSessionsAsync(Technology, default);
        var business = await _students.GetSessionsAsync(Business, default);
        var shared = (from firstRow in ParticipationData.All
                      where sessions.Any(s => s.SessionId == firstRow.SessionId)
                      join secondRow in ParticipationData.All on firstRow.StudentId equals secondRow.StudentId
                      where business.Any(s => s.SessionId == secondRow.SessionId)
                      select (firstRow, secondRow)).First();
        var id = shared.firstRow.StudentId;
        var first = shared.firstRow.ParticipationId;
        var other = shared.secondRow.ParticipationId;
        var p = await _students.GetParticipationAsync(Technology, first, default);
        Assert.Equal(id, (await _students.GetParticipationAsync(Business, other, default)).StudentId);
        var unknown = Guid.NewGuid();
        var result = await _students.LookupParticipationsAsync(Technology, [first, other, first, unknown], default);
        Assert.Equal(p, Assert.Single(result.Items));
        Assert.Equal([other, unknown], result.NotFound);
        var statuses = await _students.LookupEnrollmentsAsync(Technology, [other, unknown], default);
        Assert.Empty(statuses.Items);
        Assert.Equal([other, unknown], statuses.NotFound);
        await Missing(() => _students.GetParticipationAsync(Technology, other, default));
        await Missing(() => _students.GetParticipationAsync(Technology, unknown, default));
        await Missing(() => _students.GetParticipantsAsync(Business, p.SessionId, default));
        await Missing(() => _students.GetSessionAsync(Business, p.SessionId, default));
        await Missing(() => _students.GetSessionsAsync(unknown, default));
    }

    [Fact]
    public async Task BulkRosterAndMinimalStatusLookupIncludeWithdrawalsAndResits()
    {
        var ids = ParticipationData.All.Take(120).Select(p => p.ParticipationId).ToArray();
        var roster = await _students.LookupParticipationsAsync(Technology, ids, default);
        var statuses = await _students.LookupEnrollmentsAsync(Technology, ids, default);
        Assert.Empty(roster.NotFound);
        Assert.Empty(statuses.NotFound);
        Assert.Contains(roster.Items, p => p.IsResit);
        Assert.Contains(statuses.Items, p => p.EnrollmentStatus == EnrollmentState.Withdrawn);
        Assert.Equal(roster.Items.Select(p => new EnrollmentFacts(Technology, p.ParticipationId, p.EnrollmentStatus)), statuses.Items);
    }

    [Fact]
    public async Task AllQualificationsMatchEventsAndPreserveIndependentFlags()
    {
        var valid = 0;
        foreach (var domain in DomainData.All)
        {
            var id = domain.DomainId;
            var profiles = await _assessors.GetAssessorsAsync(id, default);
            Assert.Equal(5, profiles.Length);
            var assessments = AssessmentData.All.Where(a => a.DomainId == id).ToArray();
            var keys = (from a in profiles from t in assessments select new QualificationKey(a.AssessorId, t.AssessmentId)).ToArray();
            var result = await _assessors.LookupQualificationsAsync(id, keys, default);
            Assert.Empty(result.NotFound);
            Assert.Equal(keys.Length, result.Items.Length);
            foreach (var assessment in assessments)
            {
                var candidates = await _assessors.GetCandidatesAsync(id, assessment.AssessmentId, default);
                Assert.Equal(profiles.Length, candidates.Length);
                foreach (var c in candidates)
                {
                    var original = AssessorData.All.Single(a => a.AssessorId == c.Assessor.AssessorId);
                    var relation = AssessorFixtureEvents.Create(QualificationData.All.Single(q =>
                        q.AssessorId == original.AssessorId && q.AssessmentId == assessment.AssessmentId)).Data;
                    Assert.Equal(new AssessorFacts(id, original.AssessorId, original.EmployeeNumber,
                        original.FirstName, original.LastName, original.IsCertified), c.Assessor);
                    Assert.Equal(relation.IsQualified, c.IsQualified);
                    var pair = new QualificationKey(original.AssessorId, assessment.AssessmentId);
                    Assert.Contains(new QualificationFacts(id, pair, original.IsCertified, relation.IsQualified), result.Items);
                    if (c.Assessor.IsCertified && c.IsQualified == true)
                        valid++;
                }
            }
            Assert.Contains(result.Items, q => !q.IsCertified && q.IsQualified == true);
            Assert.Contains(result.Items, q => q.IsCertified && q.IsQualified == false);
        }
        Assert.Equal(40, valid);
    }

    [Fact]
    public async Task OutOfScopeAssessorsAndAssessmentsAreIndistinguishableFromUnknownOnes()
    {
        var local = AssessorData.All[3].AssessorId; // Visible despite three negative qualifications.
        var foreign = AssessorData.All[5].AssessorId;
        var unknown = Guid.NewGuid();
        var assessment = AssessmentData.All[0].AssessmentId;
        var outside = AssessmentData.All[3].AssessmentId;
        var assessor = await _assessors.GetAssessorAsync(Technology, local, default);
        var bulk = await _assessors.LookupAssessorsAsync(Technology, [local, foreign, unknown], default);
        Assert.Equal(assessor, Assert.Single(bulk.Items));
        Assert.Equal([foreign, unknown], bulk.NotFound);
        QualificationKey[] keys = [new(foreign, assessment), new(unknown, assessment), new(local, outside)];
        var pairs = await _assessors.LookupQualificationsAsync(Technology, keys, default);
        Assert.Empty(pairs.Items);
        Assert.Equal(keys, pairs.NotFound);
        await Missing(() => _assessors.GetAssessorAsync(Technology, foreign, default));
        await Missing(() => _assessors.GetAssessorAsync(Technology, unknown, default));
        await Missing(() => _assessors.GetCandidatesAsync(Technology, outside, default));
    }

    [Fact]
    public async Task InvalidIdsAndBodiesReturnSanitizedErrors()
    {
        using var http = new HttpClient();
        foreach (var (host, resource) in new[] { (hosts.Assessor, "assessors"), (hosts.Student, "participations") })
        {
            var root = $"{host.Urls.Single()}/api/domains/{Technology}/{resource}";
            foreach (var invalid in new[] { "bad-id", Guid.Empty.ToString() })
                await Invalid(await http.GetAsync($"{root}/{invalid}"));
            foreach (var body in new[] { "{}", "null", "{", """{"keys":[]}""", """{"keys":null}""",
                """{"keys":["bad-id"]}""", """{"keys":["00000000-0000-0000-0000-000000000000"]}""" })
                await Invalid(await http.PostAsync($"{root}/lookup", new StringContent(body, Encoding.UTF8, "application/json")));
        }

        await Invalid(await http.PostAsJsonAsync($"{hosts.Assessor.Urls.Single()}/api/domains/{Technology}/qualifications/lookup",
            new { keys = new object?[] { null } }));

        static async Task Invalid(HttpResponseMessage response)
        {
            using (response)
            {
                Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
                Assert.Equal(new SourceError("invalidRequest"), await response.Content.ReadFromJsonAsync<SourceError>());
                Assert.True(response.Headers.CacheControl?.NoStore);
            }
        }
    }

    private static async Task Missing(Func<Task> request) =>
        Assert.Equal(SourceFailure.NotFound, (await Assert.ThrowsAsync<SourceException>(request)).Failure);
}
