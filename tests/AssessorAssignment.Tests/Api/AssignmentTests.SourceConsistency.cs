using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using System.Text.Json.Nodes;
using AssessorAssignment.Contracts.Sources;
using AssessorAssignment.Domain.Models;
using AssessorAssignment.Infrastructure.Persistence.Entities;
using AssessorAssignment.Infrastructure.Sources;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace AssessorAssignment.Tests.Api;

public sealed partial class AssignmentTests
{
    public static IEnumerable<object[]> SessionConflicts =>
        from action in new[] { "create", "replace", "terminate" }
        from conflict in new[] { "assessment", "status" }
        from reverse in new[] { false, true }
        select new object[] { action, conflict, reverse };

    [Theory]
    [MemberData(nameof(SessionConflicts))]
    public async Task Batch_ContradictorySessionFacts_RejectsBeforeFirstWrite(
        string action, string conflict, bool reverse)
    {
        Seed();
        SeedReplacementAssessor();
        var secondId = AddParticipant(2);
        object[] items = [CreateBatchItem(_participationId), CreateBatchItem(secondId)];
        var endpoint = "/api/assignments";
        if (action != "create")
        {
            var created = await ExecuteBatchAsync(endpoint, items);
            Assert.Equal(2, created.Summary.ProcessedCount);
            endpoint += "/" + action;
            items = created.Results.Select(row => action == "replace"
                ? ReplaceBatchItem(row.ParticipationId, row.AssignmentId!.Value)
                : TerminateBatchItem(row.ParticipationId, row.AssignmentId!.Value)).ToArray();
        }

        if (reverse) Array.Reverse(items);
        await ReturnConflictingLookupAsync(secondId, conflict, reverse);
        var before = await ReadAssignmentStateAsync();
        var attempts = _api.Counter.Attempts;
        SetIdempotencyKey();
        using var response = await _client.PostAsJsonAsync(endpoint, new { items });
        var after = await ReadAssignmentStateAsync();

        Assert.Multiple(
            () => Assert.Equal(HttpStatusCode.BadGateway, response.StatusCode),
            () => Assert.Equal(attempts, _api.Counter.Attempts),
            () => Assert.Equivalent(before.Assignments, after.Assignments, strict: true),
            () => Assert.Equivalent(before.Revisions, after.Revisions, strict: true),
            () => Assert.Equivalent(before.Audit, after.Audit, strict: true),
            () => Assert.Equivalent(before.Outbox, after.Outbox, strict: true));
        var body = await response.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("inconsistentSourceData", body.GetProperty("error").GetProperty("code").GetString());
        Assert.EndsWith("/participations/lookup", Assert.Single(_api.Sources.Paths));
    }

    private async Task ReturnConflictingLookupAsync(Guid secondId, string conflict, bool reverse)
    {
        await using var scope = _api.Scope();
        var students = scope.ServiceProvider.GetRequiredService<IStudentSource>();
        var rows = await students.GetParticipantsAsync(_technology.Domain.DomainId, _sessionId, default);
        var first = rows.Single(row => row.ParticipationId == _participationId);
        var second = rows.Single(row => row.ParticipationId == secondId);
        second = conflict == "assessment"
            ? second with { AssessmentId = Guid.NewGuid() }
            : second with { SessionStatus = SessionState.Cancelled };

        var json = new JsonSerializerOptions();
        SourceHttp.Configure(json);
        var reply = new LookupResponse<Guid, ParticipationFacts>(reverse ? [second, first] : [first, second], []);
        _api.Sources.Paths.Clear();
        _api.Sources.Intercept = (request, _) => Task.FromResult<HttpResponseMessage?>(
            request.RequestUri!.AbsolutePath.EndsWith("/participations/lookup")
                ? new HttpResponseMessage(HttpStatusCode.OK) { Content = JsonContent.Create(reply, options: json) }
                : null);
    }

    [Theory]
    [InlineData("enrollmentStatus", "\"pending\"")]
    [InlineData("sessionStatus", "99")]
    public async Task Unknown_source_state_rejects_the_whole_lookup_before_writing(string field, string value)
    {
        Seed();
        var secondId = AddParticipant(2);
        await using var scope = _api.Scope();
        var students = scope.ServiceProvider.GetRequiredService<IStudentSource>();
        var rows = await students.GetParticipantsAsync(_technology.Domain.DomainId, _sessionId, default);
        var options = new JsonSerializerOptions();
        SourceHttp.Configure(options);
        var reply = JsonSerializer.SerializeToNode(new LookupResponse<Guid, ParticipationFacts>(rows, []), options)!;
        reply["items"]![1]![field] = JsonNode.Parse(value);
        _api.Sources.Intercept = (request, _) => Task.FromResult<HttpResponseMessage?>(
            request.RequestUri!.AbsolutePath.EndsWith("/participations/lookup")
                ? new HttpResponseMessage(HttpStatusCode.OK) { Content = JsonContent.Create(reply) }
                : null);

        SetIdempotencyKey();
        var attempts = _api.Counter.Attempts;
        using var response = await _client.PostAsJsonAsync("/api/assignments", Batch([_participationId, secondId]));
        Assert.Equal(HttpStatusCode.BadGateway, response.StatusCode);
        var error = (await response.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("error");
        Assert.Equal("invalidSourceResponse", error.GetProperty("code").GetString());
        Assert.Equal(attempts, _api.Counter.Attempts);
        await AssertNoAssignmentChangesAsync();
    }

    private async Task<(Assignment[] Assignments, AssignmentRevision[] Revisions,
        AssignmentAuditLog[] Audit, OutboxMessage[] Outbox)> ReadAssignmentStateAsync()
    {
        await using var db = _api.CreateContext();
        return (await db.Assignments.ToArrayAsync(), await db.AssignmentRevisions.ToArrayAsync(),
            await db.AssignmentAuditLogs.ToArrayAsync(), await db.OutboxMessages.ToArrayAsync());
    }
}
