using AssessorAssignment.Api.Access;
using AssessorAssignment.Contracts.Enums;
using AssessorAssignment.Infrastructure.Persistence.Entities;
using System.Net;
using System.Text.Json;

namespace AssessorAssignment.Tests.Api;

public sealed class EndpointTests : IAsyncLifetime
{
    private readonly TestApi _api = new();

    private HttpClient _client = null!;

    private readonly DemoUser _technology = DemoUserDirectory.GetAll()
        .Single(x => x.Domain.Name == "Technology");

    private readonly DemoUser _business = DemoUserDirectory.GetAll()
        .Single(x => x.Domain.Name == "Business");

    private readonly Guid _sessionId = Guid.NewGuid();

    public async Task InitializeAsync()
    {
        _client = await _api.StartAsync();

        await using var context = _api.CreateContext();

        var assessmentId = Guid.NewGuid();

        context.EducationalDomains.Add(new EducationalDomain
        {
            DomainId = _technology.Domain.DomainId,
            Name = _technology.Domain.Name
        });

        context.Assessments.Add(new Assessment
        {
            AssessmentId = assessmentId,
            DomainId = _technology.Domain.DomainId,
            Code = "ICT-001",
            Name = "Software Engineering"
        });

        context.AssessmentSessions.Add(new AssessmentSession
        {
            SessionId = _sessionId,
            AssessmentId = assessmentId,
            Type = AssessmentType.Scheduled,
            Status = AssessmentSessionStatus.Scheduled,
            StartsAt = DateTimeOffset.UtcNow.AddDays(1)
        });

        await context.SaveChangesAsync();
    }

    public async Task DisposeAsync()
    {
        _client.Dispose();

        await _api.DisposeAsync();
    }

    [Fact]
    public async Task GetUsers_WithoutHeader_ReturnsFiveUsers()
    {
        var response = await _client.GetAsync("/api/users");

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);

        using var json = JsonDocument.Parse(await response.Content.ReadAsStringAsync());

        Assert.Equal(5, json.RootElement.GetProperty("totalCount").GetInt32());
    }

    [Fact]
    public async Task GetSessions_ValidUser_ReturnsOwnSession()
    {
        SetUser(_technology);

        var response = await _client.GetAsync("/api/sessions");

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);

        using var json = JsonDocument.Parse(await response.Content.ReadAsStringAsync());

        Assert.Equal(1, json.RootElement.GetProperty("totalCount").GetInt32());

        var session = json.RootElement.GetProperty("items")[0];

        Assert.Equal(_sessionId, session.GetProperty("sessionId").GetGuid());
        Assert.Equal("noParticipants", session.GetProperty("readiness").GetString());
    }

    [Fact]
    public async Task GetSessions_MissingUser_ReturnsBadRequest()
    {
        var response = await _client.GetAsync("/api/sessions");

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);

        await AssertErrorCodeAsync(response, "missingUserContext");
    }

    [Fact]
    public async Task GetSessions_InvalidFilter_ReturnsBadRequest()
    {
        SetUser(_technology);

        var response = await _client.GetAsync("/api/sessions?status=invalid");

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);

        await AssertErrorCodeAsync(response, "invalidRequest");
    }

    [Fact]
    public async Task GetParticipations_OwnDomain_ReturnsOk()
    {
        SetUser(_technology);

        var response = await _client.GetAsync($"/api/sessions/{_sessionId}/participations");

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
    }

    [Fact]
    public async Task GetParticipations_OtherDomain_ReturnsNotFound()
    {
        SetUser(_business);

        var response = await _client.GetAsync($"/api/sessions/{_sessionId}/participations");

        Assert.Equal(HttpStatusCode.NotFound, response.StatusCode);

        await AssertErrorCodeAsync(response, "resourceNotFound");
    }

    [Fact]
    public async Task GetCandidates_UnknownParticipation_ReturnsNotFound()
    {
        SetUser(_technology);

        var response = await _client.GetAsync($"/api/participations/{Guid.NewGuid()}/candidates");

        Assert.Equal(HttpStatusCode.NotFound, response.StatusCode);

        await AssertErrorCodeAsync(response, "resourceNotFound");
    }

    private void SetUser(DemoUser user)
    {
        _client.DefaultRequestHeaders.Add("X-Demo-User-Id", user.UserId.ToString());
    }

    private static async Task AssertErrorCodeAsync(HttpResponseMessage response, string expectedCode)
    {
        using var json = JsonDocument.Parse(await response.Content.ReadAsStringAsync());

        var error = json.RootElement.GetProperty("error");

        Assert.Equal(expectedCode, error.GetProperty("code").GetString());
    }
}