using System.Net;
using System.Net.Http.Json;
using AssessorAssignment.Api.Access;
using AssessorAssignment.Api.Responses;
using AssessorAssignment.Contracts.Common;
using AssessorAssignment.Contracts.Outgoing;
using AssessorAssignment.Domain.Enums;
using AssessorAssignment.Tests.Sources;
using Microsoft.EntityFrameworkCore;
using SimulationData;

namespace AssessorAssignment.Tests.Api;

public sealed class FirstAssignmentTests(SourceHosts hosts) : IClassFixture<SourceHosts>
{
    // Same resit and demo users as docs/demo/first-run.md.
    private static readonly Guid SessionId = Guid.Parse("a84bdec6-4d71-0327-872f-1dfbfdd0fe4e");
    private static readonly string Participants = $"/api/sessions/{SessionId}/participations";

    private sealed class MarchClock : TimeProvider
    {
        public override DateTimeOffset GetUtcNow() => new(2027, 3, 1, 12, 0, 0, TimeSpan.Zero);
    }

    [Fact]
    public async Task Demo_calendar_is_repeatable_with_standard_sources_and_preserves_sessions_and_history()
    {
        await using var api = new TestApi(hosts) { Clock = new MarchClock() };
        async Task<HttpClient> Start(string? date)
        {
            api.DemoReferenceDate = date;
            var client = await api.RestartAsync();
            SetUser(client, "Technology");
            return client;
        }
        static (int?, int?, int?, int?) Totals(DashboardResponse dashboard) =>
            (dashboard.SessionCount, dashboard.ActiveAssignmentCount, dashboard.MissingAssignmentCount, dashboard.AttentionSessionCount);

        using var live = await Start(null);
        var original = await GetAsync<DashboardResponse>(live, "/api/dashboard");
        Assert.Equal(api.Clock.GetUtcNow(), original.AsOf);
        Assert.Null(original.DemoReferenceDate);
        Assert.DoesNotContain("demoReferenceDate", await live.GetStringAsync("/api/dashboard"));
        Assert.Empty(original.UpcomingSessions);
        Assert.Equal((6, 0, 85, 5), Totals(original));
        var baseline = await GetAsync<SessionsResponse>(live, "/api/sessions");
        var baselineRosters = new Dictionary<Guid, ParticipationsResponse>();
        foreach (var session in baseline.Items)
            baselineRosters.Add(session.SessionId, await GetAsync<ParticipationsResponse>(live,
                $"/api/sessions/{session.SessionId}/participations"));

        using var demo = await Start("2026-12-14");
        var dashboard = await GetAsync<DashboardResponse>(demo, "/api/dashboard");
        Assert.Equal(new DateOnly(2026, 12, 14), dashboard.DemoReferenceDate);
        Assert.Equal(original.AsOf, dashboard.AsOf);
        Assert.Equal(Totals(original), Totals(dashboard));
        Assert.Equal(["Database Design", "Software Architecture", "Java Programming"],
            dashboard.UpcomingSessions.Select(s => s.Assessment.Name));
        Assert.Equal(DateTimeOffset.Parse("2026-12-15T09:00:00Z"), dashboard.UpcomingSessions[0].StartsAt);
        Assert.Equal("submission", dashboard.UpcomingSessions[1].Type);
        Assert.Equal(DateTimeOffset.Parse("2026-12-16T09:00:00Z"), dashboard.UpcomingSessions[1].Deadline);
        Assert.Equal(DateTimeOffset.Parse("2027-01-04T09:00:00Z"), dashboard.UpcomingSessions[2].StartsAt);
        var overview = await GetAsync<SessionsResponse>(demo, "/api/sessions");
        Assert.Equal(dashboard.DemoReferenceDate, overview.DemoReferenceDate);
        Assert.Equal(baseline.Items, overview.Items);
        foreach (var session in dashboard.UpcomingSessions)
        {
            Assert.Contains(session, overview.Items);
            var roster = await GetAsync<ParticipationsResponse>(demo, $"/api/sessions/{session.SessionId}/participations");
            Assert.Equal(dashboard.DemoReferenceDate, roster.DemoReferenceDate);
            Assert.Equal(session, roster.Session);
            Assert.Equal(baselineRosters[session.SessionId].Items.Select(p => (p.ParticipationId, p.IsResit, string.Join(",", p.AvailableActions))),
                roster.Items.Select(p => (p.ParticipationId, p.IsResit, string.Join(",", p.AvailableActions))));
            Assert.Equal(session.SessionId == SessionId ? 3 : 0, roster.Items.Count(p => p.IsResit));
        }

        using var repeated = await Start("2026-12-14");
        Assert.Equal(dashboard.UpcomingSessions, (await GetAsync<DashboardResponse>(repeated, "/api/dashboard")).UpcomingSessions);
        var assigned = Find(baselineRosters[SessionId], "STU-0002");
        await AssignAsync(repeated, assigned, "EMP-0001");
        var historyPath = $"/api/participations/{assigned.ParticipationId}/history";
        var history = await repeated.GetStringAsync(historyPath);
        var rosterAfterAssignment = await GetAsync<ParticipationsResponse>(repeated, Participants);

        using var other = await Start("2027-01-11");
        var shifted = await GetAsync<DashboardResponse>(other, "/api/dashboard");
        Assert.Equal(["Database Design", "Software Architecture"], shifted.UpcomingSessions.Select(s => s.Assessment.Name));
        Assert.Equal((6, 1, 84, 5), Totals(shifted));
        Assert.Equal(history, await other.GetStringAsync(historyPath));
        Assert.Equal(rosterAfterAssignment.Session, (await GetAsync<ParticipationsResponse>(other, Participants)).Session);

        using var reset = await Start(null);
        var restored = await GetAsync<DashboardResponse>(reset, "/api/dashboard");
        Assert.Null(restored.DemoReferenceDate);
        Assert.Equal(original.AsOf, restored.AsOf);
        Assert.Empty(restored.UpcomingSessions);
        Assert.Equal(Totals(shifted), Totals(restored));
        Assert.Null((await GetAsync<SessionsResponse>(reset, "/api/sessions")).DemoReferenceDate);
        Assert.Null((await GetAsync<ParticipationsResponse>(reset, Participants)).DemoReferenceDate);
        Assert.Equal(history, await reset.GetStringAsync(historyPath));
    }

    [Fact]
    public async Task FirstAssignment_WithoutImport_PersistsTwoAssignments()
    {
        await using var api = new TestApi(hosts);
        using var client = await api.StartAsync();

        SetUser(client, "Technology");
        var sessions = await GetAsync<SessionsResponse>(client, "/api/sessions");
        var session = Assert.Single(sessions.Items, s => s.SessionId == SessionId);
        Assert.Equal("ASM-001", session.Assessment.Code);
        Assert.Equal("Technology", session.Domain.Name);
        Assert.Equal("scheduled", session.Status);
        Assert.Equal(9, session.EnrolledParticipantCount);
        Assert.Equal(0, session.ValidAssignmentCount);

        var list = await GetAsync<ParticipationsResponse>(client, Participants);
        var first = Find(list, "STU-0002");
        var second = Find(list, "STU-0003");
        var third = Find(list, "STU-0004");

        var firstId = await AssignAsync(client, first, "EMP-0001");
        var secondId = await AssignAsync(client, second, "EMP-0002");
        Assert.NotEqual(firstId, secondId);

        var wrongAssessor = AssessorData.All.Single(a => a.EmployeeNumber == "EMP-0003");
        var rejected = await PostAsync(client, third, wrongAssessor.AssessorId);
        Assert.Equal("failed", rejected.Status);
        Assert.Equal("assessorNotQualified", rejected.ErrorCode);
        Assert.Equal(0L, rejected.CurrentRevision);
        Assert.Null(rejected.AssignmentId);

        SetUser(client, "Business");
        var business = await GetAsync<SessionsResponse>(client, "/api/sessions");
        Assert.NotEmpty(business.Items);
        Assert.DoesNotContain(business.Items, s => s.SessionId == SessionId);
        using var foreign = await client.GetAsync(Participants);
        Assert.Equal(HttpStatusCode.NotFound, foreign.StatusCode);

        // A valid candidate must also be refused outside the participation's domain.
        var hidden = await PostAsync(client, third, firstId);
        Assert.Equal("failed", hidden.Status);
        Assert.Equal("resourceNotFound", hidden.ErrorCode);
        Assert.Null(hidden.Student);
        Assert.Null(hidden.CurrentRevision);
        Assert.Null(hidden.AssignmentId);
        Assert.Null(hidden.Transfer);

        client.DefaultRequestHeaders.Remove("X-Demo-User-Id");
        using var anonymous = await client.GetAsync(Participants);
        Assert.Equal(HttpStatusCode.BadRequest, anonymous.StatusCode);

        using var restarted = await api.RestartAsync();
        SetUser(restarted, "Technology");
        var current = await GetAsync<ParticipationsResponse>(restarted, Participants);
        Assert.Equal("partiallyAssigned", current.Session.Readiness);
        Assert.Equal(2, current.Session.ValidAssignmentCount);
        Assert.Equal(7, current.Session.MissingAssignmentCount);
        Assert.Null(Find(current, "STU-0004").ActiveAssignment);
        Assert.Equal(0L, Find(current, "STU-0004").Revision);

        await using var db = api.CreateContext();
        Assert.Equal(2, await db.Assignments.CountAsync());
        Assert.Equal(2, await db.AssignmentAuditLogs.CountAsync());
        Assert.Equal(2, await db.AssignmentRevisions.CountAsync());
        Assert.Equal(2, await db.OutboxMessages.CountAsync());

        foreach (var (original, assessorId) in new[] { (first, firstId), (second, secondId) })
        {
            var id = original.ParticipationId;
            var row = Assert.Single(current.Items, p => p.ParticipationId == id);
            Assert.Equal(1L, row.Revision);
            Assert.Equal("valid", row.AssignmentValidity);
            Assert.Equal(assessorId, row.ActiveAssignment?.Assessor.AssessorId);
            Assert.Equal("pendingPublication", row.Transfer.Status);

            var assignment = await db.Assignments.SingleAsync(a => a.ParticipationId == id);
            Assert.Equal(row.ActiveAssignment?.AssignmentId, assignment.Id);
            Assert.Null(assignment.EndedAt);
            Assert.Equal(assessorId, assignment.AssessorId);
            var audit = await db.AssignmentAuditLogs.SingleAsync(a => a.AssignmentId == assignment.Id);
            Assert.Equal(AssignmentAction.Created, audit.Action);
            var revision = await db.AssignmentRevisions.SingleAsync(r => r.ParticipationId == id);
            Assert.Equal(1L, revision.Revision);
            var message = await db.OutboxMessages.SingleAsync(m => m.ParticipationId == id);
            Assert.Equal(row.Transfer.EventId, message.EventId);
            Assert.Equal(revision.Revision, message.Revision);
            Assert.Null(message.PublishedAt);
            var envelope = EventJson.Deserialize<AssignmentStateChanged>(message.Payload);
            Assert.Equal(message.EventId, envelope.EventId);
            Assert.Equal(assignment.Id, envelope.Data.ActiveAssignmentId);
            Assert.Equal(assessorId, envelope.Data.AssessorId);
        }
    }

    private static ParticipationResponse Find(ParticipationsResponse list, string number) =>
        Assert.Single(list.Items, p => p.Student?.StudentNumber == number);

    private static void SetUser(HttpClient client, string domain)
    {
        var user = DemoUserDirectory.GetAll().Single(u => u.Domain.Name == domain);
        client.DefaultRequestHeaders.Remove("X-Demo-User-Id");
        client.DefaultRequestHeaders.Add("X-Demo-User-Id", user.UserId.ToString());
    }

    private static async Task<T> GetAsync<T>(HttpClient client, string path) where T : class =>
        Assert.IsType<T>(await client.GetFromJsonAsync<T>(path));

    private static async Task<Guid> AssignAsync(HttpClient client, ParticipationResponse row, string employeeNumber)
    {
        Assert.True(row.IsResit);
        Assert.Null(row.ActiveAssignment);
        var options = await GetAsync<CandidatesResponse>(client, $"/api/participations/{row.ParticipationId}/candidates");
        var candidate = Assert.Single(options.Items, a => a.EmployeeNumber == employeeNumber);
        Assert.NotNull(candidate.AssessorId);
        var id = candidate.AssessorId.Value;
        var result = await PostAsync(client, row, id);
        Assert.Equal("processed", result.Status);
        Assert.Null(result.ErrorCode);
        Assert.Equal(1L, result.CurrentRevision);
        Assert.Equal("pendingPublication", result.Transfer?.Status);
        return id;
    }

    private static async Task<RowResult> PostAsync(HttpClient client, ParticipationResponse row, Guid assessorId)
    {
        using var request = new HttpRequestMessage(HttpMethod.Post, "/api/assignments");
        var key = Guid.NewGuid();
        request.Headers.Add("Idempotency-Key", key.ToString());
        request.Content = JsonContent.Create(new
        {
            items = new[] { new { participationId = row.ParticipationId, assessorId, expectedRevision = row.Revision } }
        });

        using var response = await client.SendAsync(request);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var result = Assert.IsType<CommandResult>(await response.Content.ReadFromJsonAsync<CommandResult>());
        Assert.Equal(key, result.RequestId);
        var outcome = Assert.Single(result.Results);
        Assert.Equal(row.ParticipationId, outcome.ParticipationId);
        return outcome;
    }
}
