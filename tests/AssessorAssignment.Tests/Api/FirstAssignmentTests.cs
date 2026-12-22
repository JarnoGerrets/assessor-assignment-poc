using System.Net;
using System.Net.Http.Json;
using AssessorAssignment.Api.Access;
using AssessorAssignment.Api.Responses;
using AssessorAssignment.Contracts.Common;
using AssessorAssignment.Contracts.Enums;
using AssessorAssignment.Contracts.Outgoing;
using AssessorAssignment.Domain.Enums;
using AssessorAssignment.Infrastructure.Messaging;
using AssessorAssignment.Tests.Import;
using AssessorAssignment.Tests.Sources;
using Microsoft.EntityFrameworkCore;
using SimulationData;

namespace AssessorAssignment.Tests.Api;

public sealed class FirstAssignmentTests(SourceHosts hosts) : IClassFixture<SourceHosts>
{
    // Same resit and demo users as docs/demo/first-run.md.
    private static readonly Guid SessionId = Guid.Parse("a84bdec6-4d71-0327-872f-1dfbfdd0fe4e");
    private static readonly string Participants = $"/api/sessions/{SessionId}/participations";

    [Fact]
    public async Task FirstAssignment_ImportsSources_IgnoresStaleProjectionsAndPersistsTwoAssignments()
    {
        await using var api = new TestApi(hosts);
        using var client = await api.StartAsync();
        await ImportSourcesAsync(api);
        await MakeProjectionsStaleAsync(api);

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
        Assert.DoesNotContain("Stale", first.Student!.DisplayName);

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
        Assert.Equal(AssessmentSessionStatus.Cancelled, (await db.AssessmentSessions.SingleAsync(s => s.SessionId == SessionId)).Status);
        Assert.False(await db.Assessors.AnyAsync(a => a.IsCertified));
        Assert.False(await db.AssessorQualifications.AnyAsync(q => q.IsQualified));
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

    private static async Task MakeProjectionsStaleAsync(TestApi api)
    {
        // Contradict all seven imported tables. The live publisher hosts still serve the original facts.
        await using var db = api.CreateContext();
        await db.EducationalDomains.ExecuteUpdateAsync(b => b.SetProperty(x => x.Name, "Stale"));
        await db.Assessments.ExecuteUpdateAsync(b => b.SetProperty(x => x.Code, "Stale"));
        await db.AssessmentSessions.ExecuteUpdateAsync(b => b.SetProperty(x => x.Status, AssessmentSessionStatus.Cancelled));
        await db.Students.ExecuteUpdateAsync(b => b.SetProperty(x => x.FirstName, "Stale"));
        await db.Participations.ExecuteUpdateAsync(b => b.SetProperty(x => x.Status, EnrollmentStatus.Withdrawn));
        await db.Assessors.ExecuteUpdateAsync(b => b.SetProperty(x => x.IsCertified, false));
        await db.AssessorQualifications.ExecuteUpdateAsync(b => b.SetProperty(x => x.IsQualified, false));
    }

    private static async Task ImportSourcesAsync(TestApi api)
    {
        // Use the publisher payloads and real handlers without starting a local broker.
        using var gate = new SourceEventProcessingGate();
        static string Student<T>(T row) => EventJson.Serialize(StudentFixtureEvents.Create(row));
        static string Assessor<T>(T row) => EventJson.Serialize(AssessorFixtureEvents.Create(row));

        var students = DomainData.All.Select(Student)
            .Concat(StudentData.All.Select(Student))
            .Concat(AssessmentData.All.Select(Student))
            .Concat(AssessmentSessionData.All.Select(Student))
            .Concat(ParticipationData.All.Select(Student));
        var assessors = AssessorData.All.Select(Assessor).Concat(QualificationData.All.Select(Assessor));

        foreach (var payload in students)
            await DeliverAsync(payload, true);
        foreach (var payload in assessors)
            await DeliverAsync(payload, false);

        await using var db = api.CreateContext();
        Assert.Equal(1000, await db.SourceEvents.CountAsync(e => e.Outcome == "Applied"));
        Assert.Equal(600, await db.Participations.CountAsync());

        async Task DeliverAsync(string payload, bool student)
        {
            await using var context = api.CreateContext();
            var processor = SourceMessageTestHelper.Processor(context, gate);
            SourceMessageHandler handler = student ? new StudentMessageHandler(processor) : new AssessorMessageHandler(processor);
            var completed = false;
            await handler.HandleAsync(payload, _ => { completed = true; return Task.CompletedTask; },
                (reason, _) => throw new InvalidOperationException(reason), CancellationToken.None);
            Assert.True(completed);
        }
    }
}
