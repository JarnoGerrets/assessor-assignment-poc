using AssessorAssignment.Api.Access;
using AssessorAssignment.Api.Responses;
using AssessorAssignment.Contracts.Enums;
using AssessorAssignment.Infrastructure.Persistence.Entities;
using System.Net;
using System.Net.Http.Json;

namespace AssessorAssignment.Tests.Api;

public sealed class ScopeTests : IAsyncLifetime
{
    private readonly TestApi _api = new();
    private HttpClient _client = null!;

    private readonly DemoUser _technology = DemoUserDirectory.GetAll()
        .Single(user => user.Domain.Name == "Technology");

    private readonly DemoUser _business = DemoUserDirectory.GetAll()
        .Single(user => user.Domain.Name == "Business");

    private readonly Guid _technologySessionId = Guid.NewGuid();
    private readonly Guid _businessSessionId = Guid.NewGuid();
    private readonly Guid _studentId = Guid.NewGuid();

    public async Task InitializeAsync()
    {
        _client = await _api.StartAsync();

        _api.Sources.Students.Add(new Student
        {
            StudentId = _studentId,
            StudentNumber = "S100001",
            FirstName = "Test",
            LastName = "Student"
        });

        AddDomainData(_technology, _technologySessionId);
        AddDomainData(_business, _businessSessionId);
        SetUser(_technology);
    }

    private void SetUser(DemoUser user)
    {
        _client.DefaultRequestHeaders.Remove("X-Demo-User-Id");
        _client.DefaultRequestHeaders.Add("X-Demo-User-Id", user.UserId.ToString());
    }

    public async Task DisposeAsync()
    {
        _client.Dispose();
        await _api.DisposeAsync();
    }

    [Fact]
    public async Task Sessions_ValidDomain_ReturnsOnlyOwnSessions()
    {
        var sessions = await _client.GetFromJsonAsync<SessionsResponse>("/api/sessions");
        var session = Assert.Single(sessions!.Items);
        Assert.Equal(_technologySessionId, session.SessionId);
        Assert.Equal($"/api/domains/{_technology.Domain.DomainId}/sessions", Assert.Single(_api.Sources.Paths));
    }

    [Fact]
    public async Task Sessions_OtherDomainSession_ReturnsNotFound()
    {
        using var response = await _client.GetAsync($"/api/sessions/{_businessSessionId}/participations");
        Assert.Equal(HttpStatusCode.NotFound, response.StatusCode);
        Assert.Equal($"/api/domains/{_technology.Domain.DomainId}/sessions/{_businessSessionId}", Assert.Single(_api.Sources.Paths));
    }

    [Fact]
    public async Task Participations_SameStudentInMultipleDomains_ReturnsOnlyOwnParticipations()
    {
        var technology = await _client.GetFromJsonAsync<ParticipationsResponse>($"/api/sessions/{_technologySessionId}/participations");
        var technologyParticipation = Assert.Single(technology!.Items);

        SetUser(_business);
        var business = await _client.GetFromJsonAsync<ParticipationsResponse>($"/api/sessions/{_businessSessionId}/participations");
        var businessParticipation = Assert.Single(business!.Items);

        Assert.Equal(_studentId, technologyParticipation.StudentId);
        Assert.Equal(_studentId, businessParticipation.StudentId);
        Assert.Equal(_technologySessionId, technologyParticipation.SessionId);
        Assert.Equal(_businessSessionId, businessParticipation.SessionId);
        Assert.NotEqual(technologyParticipation.ParticipationId, businessParticipation.ParticipationId);

        using var foreign = await _client.GetAsync($"/api/participations/{technologyParticipation.ParticipationId}/candidates");
        Assert.Equal(HttpStatusCode.NotFound, foreign.StatusCode);
        using var forged = await _client.GetAsync($"/api/sessions?domainId={_technology.Domain.DomainId}");
        Assert.Equal(HttpStatusCode.BadRequest, forged.StatusCode);
    }

    private void AddDomainData(DemoUser user, Guid sessionId)
    {
        var assessmentId = Guid.NewGuid();

        _api.Sources.EducationalDomains.Add(new EducationalDomain
        {
            DomainId = user.Domain.DomainId,
            Name = user.Domain.Name
        });

        _api.Sources.Assessments.Add(new Assessment
        {
            AssessmentId = assessmentId,
            DomainId = user.Domain.DomainId,
            Code = user.Domain.Name,
            Name = $"Test {user.Domain.Name}"
        });

        _api.Sources.AssessmentSessions.Add(new AssessmentSession
        {
            SessionId = sessionId,
            AssessmentId = assessmentId,
            Type = AssessmentType.Scheduled,
            Status = AssessmentSessionStatus.Scheduled,
            StartsAt = DateTimeOffset.UtcNow.AddDays(1)
        });

        _api.Sources.Participations.Add(new Participation
        {
            ParticipationId = Guid.NewGuid(),
            StudentId = _studentId,
            SessionId = sessionId,
            Status = EnrollmentStatus.Enrolled,
            IsResit = false
        });
    }
}