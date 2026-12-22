using AssessorAssignment.Api.Access;
using AssessorAssignment.Api.Responses;
using System.Net;
using System.Net.Http.Json;
using System.Text.Json;

namespace AssessorAssignment.Tests.Api;

public sealed partial class AssignmentTests
{
    [Fact]
    public async Task Details_ActiveAssignment_MatchesHistory()
    {
        var assignmentId = await CreateActiveAssignmentAsync();
        var details = await _client.GetFromJsonAsync<DetailsResponse>($"/api/participations/{_participationId}");
        var history = await GetHistoryAsync(_participationId);

        Assert.NotNull(details);
        Assert.NotEqual(default, details.AsOf);
        Assert.Equal(_sessionId, details.Session.SessionId);
        Assert.Equal(_sessionId, details.Participation.SessionId);
        Assert.Equal(_studentId, details.Participation.StudentId);
        Assert.Equal(_participationId, details.Participation.ParticipationId);
        Assert.Equal(assignmentId, details.Participation.ActiveAssignment?.AssignmentId);
        Assert.Equal(history.Revision, details.Participation.Revision);
        Assert.Equal(history.Revision, details.Participation.Transfer.Revision);
        Assert.Equal("pendingPublication", details.Participation.Transfer.Status);
    }

    [Fact]
    public async Task Details_WithoutAssignment_ReturnsParticipation()
    {
        await SeedAsync();
        var details = await _client.GetFromJsonAsync<DetailsResponse>($"/api/participations/{_participationId}");

        Assert.NotNull(details);
        Assert.Null(details.Participation.ActiveAssignment);
        Assert.Equal(0L, details.Participation.Revision);
        Assert.Contains("assign", details.Participation.AvailableActions);
    }

    [Fact]
    public async Task Details_OutsideDomain_ReturnsSameErrorAsUnknownId()
    {
        await SeedAsync();
        var business = DemoUserDirectory.GetAll().Single(x => x.Domain.Name == "Business");
        _client.DefaultRequestHeaders.Remove("X-Demo-User-Id");
        _client.DefaultRequestHeaders.Add("X-Demo-User-Id", business.UserId.ToString());

        using var foreign = await _client.GetAsync($"/api/participations/{_participationId}");
        using var unknown = await _client.GetAsync($"/api/participations/{Guid.NewGuid()}");

        Assert.Equal(HttpStatusCode.NotFound, foreign.StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, unknown.StatusCode);
        foreach (var response in new[] { foreign, unknown })
        {
            using var json = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
            var error = json.RootElement.GetProperty("error");
            Assert.Equal("resourceNotFound", error.GetProperty("code").GetString());
            Assert.Equal("Resource not found.", error.GetProperty("message").GetString());
            Assert.Empty(error.GetProperty("details").EnumerateArray());
        }
    }

    [Theory]
    [InlineData("invalid")]
    [InlineData("00000000-0000-0000-0000-000000000000")]
    [InlineData("1a7c216b-8d28-5b34-9839-4e4760ab7e73?q=test")]
    public async Task Details_InvalidRequest_ReturnsBadRequest(string path)
    {
        using var response = await _client.GetAsync($"/api/participations/{path}");
        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
    }
}
