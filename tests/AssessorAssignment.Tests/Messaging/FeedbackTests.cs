using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using AssessorAssignment.Api.Access;
using AssessorAssignment.Api.Responses;
using AssessorAssignment.Api.Live;
using AssessorAssignment.Api.Mappers;
using Microsoft.Extensions.DependencyInjection;
using AssessorAssignment.Contracts.Common;
using AssessorAssignment.Contracts.Enums;
using AssessorAssignment.Contracts.Feedback;
using AssessorAssignment.Infrastructure.Assignments;
using AssessorAssignment.Infrastructure.Messaging;
using Azure.Messaging.ServiceBus;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;

namespace AssessorAssignment.Tests.Api;

public sealed partial class AssignmentTests
{
    private string TransferPath => $"/api/participations/{_participationId}/transfer";

    private async Task<TransferResponse> TransferAsync() =>
        Assert.IsType<TransferResponse>(await _client.GetFromJsonAsync<TransferResponse>(TransferPath));

    private EventEnvelope<AssignmentProcessingResult> Reply(Guid original, bool success = true)
        => new(Guid.NewGuid(), nameof(AssignmentProcessingResult), 1, DateTimeOffset.UtcNow, "AssessmentConsumer",
            new(original, _participationId, 1, "AssessmentConsumer",
                success ? ProcessingStatus.Succeeded : ProcessingStatus.Failed,
                DateTimeOffset.UtcNow, success ? null : "SIMULATED_FAILURE", null));

    private async Task Deliver(EventEnvelope<AssignmentProcessingResult> reply, bool loseLock = false)
    {
        await using var db = _api.CreateContext();
        var changes = new ScreenChanges(_api.Notifications, NullLogger<ScreenChanges>.Instance);
        var completed = false;
        await new FeedbackHandler(db, changes).HandleAsync(EventJson.Serialize(reply), async ct =>
        {
            await using var check = _api.CreateContext();
            Assert.True(await check.FeedbackReceipts.AnyAsync(r => r.EventId == reply.EventId, ct));
            if (loseLock) throw new IOException("Lost lock after commit");
            completed = true;
        }, (_, _) => throw new InvalidOperationException(), default);
        Assert.True(completed);
    }

    private Task<HttpResponseMessage> RetryAsync(Guid eventId, long revision = 1) =>
        _client.PostAsJsonAsync(TransferPath + "/retry", new { originalEventId = eventId, expectedRevision = revision });

    private static async Task ExpectError(HttpResponseMessage response, HttpStatusCode status, string code)
    {
        Assert.Equal(status, response.StatusCode);
        var json = await response.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(code, json.GetProperty("error").GetProperty("code").GetString());
    }

    private async Task<TransferResponse> CheckTransfer(string status, bool retry, string? code = null)
    {
        var current = await TransferAsync();
        Assert.Equal(status, current.Status);
        Assert.Equal(retry, current.RetryAllowed);
        Assert.Equal(code, current.ErrorCode);
        var details = await _client.GetFromJsonAsync<DetailsResponse>($"/api/participations/{_participationId}");
        var list = await _client.GetFromJsonAsync<ParticipationsResponse>($"/api/sessions/{_sessionId}/participations");
        foreach (var row in new[] { details!.Participation, Assert.Single(list!.Items) })
        {
            Assert.Equal(current, row.Transfer);
            Assert.Equal(retry, row.AvailableActions.Contains("retryTransfer"));
        }
        var result = Assert.Single((await CreateAssignmentAsync(1)).Results);
        Assert.Equal(current.Revision == 0 ? "failed" : "unchanged", result.Status);
        Assert.Equal(current, result.Transfer);
        return current;
    }

    [Fact]
    public async Task All_endpoints_agree_on_publication_timeout_retry_rejection_and_late_success()
    {
        Seed();
        SetIdempotencyKey();
        await CheckTransfer("notApplicable", false);
        var row = Assert.Single((await CreateAssignmentAsync()).Results);
        Assert.Equal("processed", row.Status);
        var id = row.Transfer!.EventId!.Value;
        Assert.Equal(row.Transfer, await CheckTransfer("pendingPublication", false));
        await ExpectError(await RetryAsync(id), HttpStatusCode.Conflict, "transferRetryNotAllowed");
        await using var db = _api.CreateContext();
        var message = await db.OutboxMessages.SingleAsync();
        message.LastError = "internal reason";
        await db.SaveChangesAsync();
        await CheckTransfer("failed", false, "publicationFailed");
        await ExpectError(await RetryAsync(id), HttpStatusCode.Conflict, "transferRetryNotAllowed");
        message.LastError = null;
        message.PublishedAt = DateTimeOffset.UtcNow;
        await db.SaveChangesAsync();
        await CheckTransfer("awaitingFeedback", false);
        await ExpectError(await RetryAsync(id), HttpStatusCode.Conflict, "transferRetryNotAllowed");
        message.PublishedAt = DateTimeOffset.UtcNow.AddMinutes(-2);
        await db.SaveChangesAsync();
        var timeout = await CheckTransfer("unconfirmed", true, "feedbackTimeout");
        Assert.Equal(message.PublishedAt.Value.AddMinutes(1), timeout.LastUpdatedAt);
        Assert.Equal(HttpStatusCode.OK, (await RetryAsync(id)).StatusCode);
        await Deliver(Reply(id, false));
        var rejected = await CheckTransfer("failed", true, "externalProcessingFailed");
        Assert.Contains("SIMULATED_FAILURE", rejected.ErrorMessage);
        await Deliver(Reply(id));
        var confirmed = await CheckTransfer("confirmed", false);
        await Deliver(Reply(id, false));
        Assert.Equal(confirmed, await TransferAsync());
        await ExpectError(await RetryAsync(id), HttpStatusCode.Conflict, "transferRetryNotAllowed");
        Assert.Single(await db.Assignments.ToListAsync());
        Assert.Single(await db.AssignmentAuditLogs.ToListAsync());
    }

    [Fact]
    public async Task Wrong_correlations_and_old_revision_never_update_current_state()
    {
        var assignment = await CreateActiveAssignmentAsync();
        var original = await TransferAsync();
        var response = Reply(original.EventId!.Value);
        _api.Notifications.Items.Clear();
        await Deliver(Reply(Guid.NewGuid()));
        await Deliver(response with { Data = response.Data with { ParticipationId = Guid.NewGuid() } });
        await Deliver(response with { EventId = Guid.NewGuid(), Data = response.Data with { Revision = 2 } });
        Assert.Empty(_api.Notifications.Items);
        Assert.Equal(original, await TransferAsync());

        var end = TerminateAssignmentAsync(assignment);
        await Task.WhenAll(end, Deliver(Reply(original.EventId.Value)));
        var terminated = Assert.Single((await end).Results).Transfer!;
        Assert.Equal(2, terminated.Revision);
        await Deliver(Reply(original.EventId.Value, false));
        Assert.Equal(terminated, await TransferAsync());
        await ExpectError(await RetryAsync(original.EventId.Value), HttpStatusCode.Conflict, "revisionConflict");
    }

    [Fact]
    public async Task Commit_before_settlement_survives_restart_and_duplicate_after_concurrent_retry()
    {
        await CreateActiveAssignmentAsync();
        var id = (await TransferAsync()).EventId!.Value;
        var failure = Reply(id, false);
        _api.Notifications.Items.Clear();
        await Assert.ThrowsAsync<IOException>(() => Deliver(failure, loseLock: true));
        Assert.Equal(new ScreenChange.Session(_sessionId), Assert.Single(_api.Notifications.Items));
        var rejected = await TransferAsync();
        var history = await _client.GetStringAsync($"/api/participations/{_participationId}/history");
        _client.Dispose();
        _client = await _api.RestartAsync();
        _client.DefaultRequestHeaders.Add("X-Demo-User-Id", _technology.UserId.ToString());
        SetIdempotencyKey();
        await Deliver(failure);
        Assert.Equal(rejected, await TransferAsync());
        Assert.Single(_api.Notifications.Items);
        await ExpectError(await RetryAsync(Guid.NewGuid()), HttpStatusCode.Conflict, "transferRetryNotAllowed");
        var attempts = await Task.WhenAll(RetryAsync(id), RetryAsync(id));
        var accepted = Assert.Single(attempts, a => a.StatusCode == HttpStatusCode.OK);
        Assert.Equal(_client.DefaultRequestHeaders.GetValues("Idempotency-Key"), accepted.Headers.GetValues("Idempotency-Key"));
        await ExpectError(Assert.Single(attempts, a => a != accepted), HttpStatusCode.Conflict, "transferRetryNotAllowed");
        var pending = await accepted.Content.ReadFromJsonAsync<TransferResponse>();
        Assert.Equal("pendingPublication", pending!.Status);
        Assert.False(pending.RetryAllowed);
        Assert.Null(pending.FeedbackReceivedAt);
        Assert.Null(pending.ErrorMessage);
        Assert.Null(pending.ErrorCode);
        await Deliver(failure);
        Assert.Equal(pending, await TransferAsync());
        Assert.Equal(2, _api.Notifications.Items.Count);
        Assert.Equal(history, await _client.GetStringAsync($"/api/participations/{_participationId}/history"));
        await using var db = _api.CreateContext();
        Assert.Equal(id, (await db.OutboxMessages.SingleAsync()).EventId);
        Assert.Single(await db.FeedbackReceipts.ToListAsync());
        Assert.Equal(1, (await db.AssignmentRevisions.SingleAsync()).Revision);
    }

    private sealed class EarlySender(Func<Task> reply) : ServiceBusSender
    {
        public override Task SendMessageAsync(ServiceBusMessage message, CancellationToken cancellationToken = default)
            => reply();
        public override Task CloseAsync(CancellationToken cancellationToken = default) => Task.CompletedTask;
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task Publisher_finishing_after_feedback_preserves_confirmation_or_new_retry(bool success)
    {
        await CreateActiveAssignmentAsync();
        var id = (await TransferAsync()).EventId!.Value;
        _api.Notifications.Items.Clear();
        TransferResponse? observed = null;
        await using var sender = new EarlySender(async () =>
        {
            await Deliver(Reply(id, success));
            if (!success) Assert.Equal(HttpStatusCode.OK, (await RetryAsync(id)).StatusCode);
            observed = await TransferAsync();
        });
        await using var db = _api.CreateContext();
        var changes = new ScreenChanges(_api.Notifications, NullLogger<ScreenChanges>.Instance);
        await new AssignmentPublicationBatch(db, sender, changes, NullLogger<AssignmentPublicationBatch>.Instance)
            .PublishAsync(default);
        Assert.Equal(observed, await TransferAsync());
        Assert.Equal(success ? "confirmed" : "pendingPublication", observed!.Status);
        Assert.Equal(success, (await db.OutboxMessages.AsNoTracking().SingleAsync()).PublishedAt.HasValue);
        Assert.Equal(success ? 1 : 2, _api.Notifications.Items.Count);
    }

    [Fact]
    public async Task Concurrent_late_success_always_wins_over_manual_retry()
    {
        await CreateActiveAssignmentAsync();
        var id = (await TransferAsync()).EventId!.Value;
        await Deliver(Reply(id, false));
        var retry = RetryAsync(id);
        await Task.WhenAll(retry, Deliver(Reply(id)));
        Assert.Contains((await retry).StatusCode, new[] { HttpStatusCode.OK, HttpStatusCode.Conflict });
        Assert.Equal("confirmed", (await TransferAsync()).Status);
    }

    [Fact]
    public async Task Retry_validates_headers_body_and_domain_before_disclosing_state()
    {
        await CreateActiveAssignmentAsync();
        var id = (await TransferAsync()).EventId!.Value;
        await Deliver(Reply(id, false));
        _client.DefaultRequestHeaders.Remove("Idempotency-Key");
        await ExpectError(await RetryAsync(id), HttpStatusCode.BadRequest, "invalidRequest");
        SetIdempotencyKey();
        await ExpectError(await RetryAsync(id, -1), HttpStatusCode.BadRequest, "invalidRequest");
        await ExpectError(await RetryAsync(Guid.Empty), HttpStatusCode.BadRequest, "invalidRequest");
        foreach (var body in new object[] { new { originalEventId = id },
            new { originalEventId = id, expectedRevision = 1, extra = true } })
            await ExpectError(await _client.PostAsJsonAsync(TransferPath + "/retry", body), HttpStatusCode.BadRequest, "invalidRequest");
        _client.DefaultRequestHeaders.Remove("X-Demo-User-Id");
        _client.DefaultRequestHeaders.Add("X-Demo-User-Id", DemoUserDirectory.GetAll().First(x => x.Domain.Name == "Business").UserId.ToString());
        await ExpectError(await _client.GetAsync(TransferPath), HttpStatusCode.NotFound, "resourceNotFound");
        await ExpectError(await RetryAsync(id), HttpStatusCode.NotFound, "resourceNotFound");
    }

    [Fact]
    public async Task Elapsed_window_emits_one_session_hint_and_late_success_still_confirms()
    {
        await CreateActiveAssignmentAsync();
        var id = (await TransferAsync()).EventId!.Value;
        _api.Notifications.Items.Clear();
        var domains = new LiveDomains(false);
        domains.Add("observer", _technology.Domain.DomainId);
        await using var scope = _api.Scope();
        using var notifier = new FeedbackTimeoutNotifier(domains,
            scope.ServiceProvider.GetRequiredService<IServiceScopeFactory>(),
            scope.ServiceProvider.GetRequiredService<TransferMapper>(),
            scope.ServiceProvider.GetRequiredService<ScreenChanges>(),
            TimeProvider.System,
            NullLogger<FeedbackTimeoutNotifier>.Instance);
        await notifier.StartAsync(default);
        await using var db = _api.CreateContext();
        var message = await db.OutboxMessages.SingleAsync();
        message.PublishedAt = DateTimeOffset.UtcNow.AddSeconds(-58);
        await db.SaveChangesAsync();
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(10));
        while (true)
        {
            lock (_api.Notifications.Items)
                if (_api.Notifications.Items.Count > 0) break;
            await Task.Delay(50, timeout.Token);
        }
        await notifier.StopAsync(default);
        Assert.Equal(new ScreenChange.Session(_sessionId), Assert.Single(_api.Notifications.Items));
        Assert.Equal("unconfirmed", (await TransferAsync()).Status);
        await Deliver(Reply(id));
        Assert.Equal("confirmed", (await TransferAsync()).Status);
    }

    [Fact]
    public async Task Invalid_feedback_is_dead_lettered_without_receipt_or_settlement()
    {
        var reply = Reply(Guid.NewGuid());
        var json = EventJson.Serialize(reply);
        await using var db = _api.CreateContext();
        var handler = new FeedbackHandler(db, new ScreenChanges(_api.Notifications, NullLogger<ScreenChanges>.Instance));
        foreach (var invalid in new[] { "{", json.Replace("AssignmentProcessingResult", "Other"),
            json.Replace("succeeded", "unknown"), json.Replace("succeeded", "0"),
            EventJson.Serialize(reply with { Source = "Other" }), EventJson.Serialize(reply with { SchemaVersion = 2 }),
            EventJson.Serialize(reply with { Data = reply.Data with { Consumer = "Other" } }),
            EventJson.Serialize(reply with { Data = reply.Data with { Revision = 0 } }) })
        {
            var dead = false;
            await handler.HandleAsync(invalid, _ => throw new InvalidOperationException(),
                (_, _) => { dead = true; return Task.CompletedTask; }, default);
            Assert.True(dead);
        }
        Assert.False(await db.FeedbackReceipts.AnyAsync());
    }
}
