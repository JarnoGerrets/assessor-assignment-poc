using AssessorAssignment.Api.Access;
using AssessorAssignment.Contracts.Enums;
using AssessorAssignment.Domain.Models;
using AssessorAssignment.Infrastructure.Persistence.Entities;
using System.Net;
using System.Text.Json;

namespace AssessorAssignment.Tests.Api;

public sealed class EndpointTests : IAsyncLifetime
{
    private readonly TestApi _api = new();

    private HttpClient _client = null!;
    private readonly Guid _assessmentId = Guid.NewGuid();
    private readonly Guid _assessorId = Guid.NewGuid();

    private readonly DemoUser _technology = DemoUserDirectory.GetAll()
        .Single(x => x.Domain.Name == "Technology");

    private readonly DemoUser _business = DemoUserDirectory.GetAll()
        .Single(x => x.Domain.Name == "Business");

    private readonly Guid _sessionId = Guid.NewGuid();

    public async Task InitializeAsync()
    {

        _client = await _api.StartAsync();

        await using var context = _api.CreateContext();

        context.EducationalDomains.Add(new EducationalDomain
        {
            DomainId = _technology.Domain.DomainId,
            Name = _technology.Domain.Name
        });

        context.Assessments.Add(new Assessment
        {
            AssessmentId = _assessmentId,
            DomainId = _technology.Domain.DomainId,
            Code = "ICT-001",
            Name = "Software Engineering"
        });

        context.AssessmentSessions.Add(new AssessmentSession
        {
            SessionId = _sessionId,
            AssessmentId = _assessmentId,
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
    public async Task GetParticipations_OwnDomain_ReturnsExpectedParticipation()
    {
        SetUser(_technology);

        await SeedAssessorAsync();

        var participationId = await AddParticipationAsync("S001", EnrollmentStatus.Enrolled);

        using var response = await _client.GetAsync($"/api/sessions/{_sessionId}/participations");

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);

        using var json = JsonDocument.Parse(await response.Content.ReadAsStringAsync());

        var root = json.RootElement;
        var participation = Assert.Single(root.GetProperty("items").EnumerateArray());
        var student = participation.GetProperty("student");
        var transfer = participation.GetProperty("transfer");

        Assert.Equal(1, root.GetProperty("totalCount").GetInt32());
        Assert.Equal(participationId, participation.GetProperty("participationId").GetGuid());
        Assert.Equal(_sessionId, participation.GetProperty("sessionId").GetGuid());
        Assert.Equal("enrolled", participation.GetProperty("enrollmentStatus").GetString());
        Assert.Equal("S001", student.GetProperty("studentNumber").GetString());
        Assert.Equal("Test Student", student.GetProperty("displayName").GetString());
        Assert.Equal(0L, participation.GetProperty("revision").GetInt64());
        Assert.Equal("notAssigned", participation.GetProperty("assignmentValidity").GetString());
        Assert.Equal(JsonValueKind.Null, participation.GetProperty("activeAssignment").ValueKind);
        Assert.Equal("notApplicable", transfer.GetProperty("status").GetString());

        var action = Assert.Single(participation.GetProperty("availableActions").EnumerateArray());

        Assert.Equal("assign", action.GetString());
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

    [Theory]
    [InlineData("/api/sessions/invalid/participations")]
    [InlineData("/api/sessions/00000000-0000-0000-0000-000000000000/participations")]
    [InlineData("/api/participations/invalid/candidates")]
    [InlineData("/api/participations/00000000-0000-0000-0000-000000000000/candidates")]
    [InlineData("/api/participations/invalid/history")]
    [InlineData("/api/participations/00000000-0000-0000-0000-000000000000/history")]
    public async Task Get_InvalidRouteId_ReturnsInvalidRequest(string route)
    {
        SetUser(_technology);

        var response = await _client.GetAsync(route);

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);

        await AssertErrorCodeAsync(response, "invalidRequest");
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

    private async Task SeedAssessorAsync()
    {
        await using var context = _api.CreateContext();

        context.Assessors.Add(new Assessor
        {
            AssessorId = _assessorId,
            EmployeeNumber = "E001",
            FirstName = "Test",
            LastName = "Assessor",
            IsCertified = true
        });

        context.AssessorQualifications.Add(new AssessorQualification
        {
            AssessorId = _assessorId,
            AssessmentId = _assessmentId,
            IsQualified = true
        });

        await context.SaveChangesAsync();
    }

    private async Task<Guid> AddParticipationAsync(string studentNumber, EnrollmentStatus status, bool assigned = false)
    {
        await using var context = _api.CreateContext();

        var studentId = Guid.NewGuid();
        var participationId = Guid.NewGuid();

        context.Students.Add(new Student
        {
            StudentId = studentId,
            StudentNumber = studentNumber,
            FirstName = "Test",
            LastName = "Student"
        });

        context.Participations.Add(new Participation
        {
            ParticipationId = participationId,
            StudentId = studentId,
            SessionId = _sessionId,
            Status = status
        });

        if (assigned)
        {
            var assignment = new Assignment(participationId, _assessorId, _technology.UserId.ToString(), DateTimeOffset.UtcNow);

            context.Assignments.Add(assignment);
        }

        await context.SaveChangesAsync();

        return participationId;
    }


    [Theory]
    [InlineData(false, false, 0, 2, "notAssigned")]
    [InlineData(true, false, 1, 1, "partiallyAssigned")]
    [InlineData(true, true, 2, 0, "fullyAssigned")]
    public async Task GetSessions_Assignments_ReturnsCorrectReadiness(bool firstAssigned, bool secondAssigned, int expectedValid, int expectedMissing, string expectedReadiness)
    {
        SetUser(_technology);

        await SeedAssessorAsync();

        await AddParticipationAsync("S001", EnrollmentStatus.Enrolled, firstAssigned);
        await AddParticipationAsync("S002", EnrollmentStatus.Enrolled, secondAssigned);

        using var response = await _client.GetAsync("/api/sessions");

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);

        using var json = JsonDocument.Parse(await response.Content.ReadAsStringAsync());

        var session = Assert.Single(json.RootElement.GetProperty("items").EnumerateArray());

        Assert.Equal(_sessionId, session.GetProperty("sessionId").GetGuid());
        Assert.Equal(2, session.GetProperty("enrolledParticipantCount").GetInt32());
        Assert.Equal(expectedValid, session.GetProperty("validAssignmentCount").GetInt32());
        Assert.Equal(expectedMissing, session.GetProperty("missingAssignmentCount").GetInt32());
        Assert.Equal(expectedReadiness, session.GetProperty("readiness").GetString());
    }

    [Fact]
    public async Task GetCandidates_EligibleAssessor_ReturnsExpectedCandidate()
    {
        SetUser(_technology);

        await SeedAssessorAsync();

        var participationId = await AddParticipationAsync("S001", EnrollmentStatus.Enrolled);

        using var response = await _client.GetAsync($"/api/participations/{participationId}/candidates");

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);

        using var json = JsonDocument.Parse(await response.Content.ReadAsStringAsync());

        var root = json.RootElement;
        var candidate = Assert.Single(root.GetProperty("items").EnumerateArray());

        Assert.Equal(participationId, root.GetProperty("participationId").GetGuid());
        Assert.Equal("assign", root.GetProperty("purpose").GetString());
        Assert.Equal(0L, root.GetProperty("currentRevision").GetInt64());
        Assert.Equal(1, root.GetProperty("totalCount").GetInt32());

        Assert.Equal(JsonValueKind.Null, root.GetProperty("activeAssignmentId").ValueKind);
        Assert.Equal(JsonValueKind.Null, root.GetProperty("unavailableReason").ValueKind);

        Assert.Equal(_assessorId, candidate.GetProperty("assessorId").GetGuid());
        Assert.Equal("E001", candidate.GetProperty("employeeNumber").GetString());
        Assert.Equal("Test Assessor", candidate.GetProperty("displayName").GetString());
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task GetSessions_WithdrawnParticipation_ExcludesStudentFromReadiness(bool withdrawnAssigned)
    {
        SetUser(_technology);

        await SeedAssessorAsync();

        await AddParticipationAsync("S001", EnrollmentStatus.Enrolled, true);
        await AddParticipationAsync("S002", EnrollmentStatus.Withdrawn, withdrawnAssigned);

        using var response = await _client.GetAsync("/api/sessions");

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);

        using var json = JsonDocument.Parse(await response.Content.ReadAsStringAsync());

        var session = Assert.Single(json.RootElement.GetProperty("items").EnumerateArray());

        Assert.Equal(1, session.GetProperty("enrolledParticipantCount").GetInt32());
        Assert.Equal(1, session.GetProperty("validAssignmentCount").GetInt32());
        Assert.Equal(0, session.GetProperty("missingAssignmentCount").GetInt32());
        Assert.Equal("fullyAssigned", session.GetProperty("readiness").GetString());
    }
}