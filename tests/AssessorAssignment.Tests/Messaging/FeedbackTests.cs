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
    {
        var now = _api.Clock.GetUtcNow();
        return new(Guid.NewGuid(), nameof(AssignmentProcessingResult), 1, now, "AssessmentConsumer",
            new(original, _participationId, 1, "AssessmentConsumer",
                success ? ProcessingStatus.Succeeded : ProcessingStatus.Failed,
                now, success ? null : "SIMULATED_FAILURE", null));
    }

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
        var clock = await UseDashboardClock();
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
        message.PublishedAt = clock.Now;
        await db.SaveChangesAsync();
        await CheckTransfer("awaitingFeedback", false);
        await ExpectError(await RetryAsync(id), HttpStatusCode.Conflict, "transferRetryNotAllowed");
        clock.Now = clock.Now.AddMinutes(2);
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

    // Let the test drive the notifier's first tick only after the worker registered its timer.
    private sealed class NotifierClock(DashboardClock clock) : TimeProvider
    {
        private readonly TaskCompletionSource<Action> tick = new(TaskCreationOptions.RunContinuationsAsynchronously);

        public override DateTimeOffset GetUtcNow() => clock.Now;

        public override ITimer CreateTimer(TimerCallback callback, object? state, TimeSpan dueTime, TimeSpan period)
        {
            tick.SetResult(() =>
            {
                clock.Now += dueTime;
                callback(state);
            });
            return new Timer(callback, state, Timeout.InfiniteTimeSpan, Timeout.InfiniteTimeSpan);
        }

        public async Task TickAsync(CancellationToken token) => (await tick.Task.WaitAsync(token))();
    }

    private sealed class HintQueue(IScreenChangeQueue recording) : IScreenChangeQueue
    {
        public TaskCompletionSource Received { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);

        public void Enqueue(ScreenChange change)
        {
            recording.Enqueue(change);
            Received.TrySetResult();
        }
    }

    [Fact]
    public async Task Elapsed_window_emits_one_session_hint_and_late_success_still_confirms()
    {
        var clock = await UseDashboardClock();
        await CreateActiveAssignmentAsync();
        var id = (await TransferAsync()).EventId!.Value;
        var published = clock.Now;
        await using var db = _api.CreateContext();
        var message = await db.OutboxMessages.SingleAsync();
        message.PublishedAt = published;
        await db.SaveChangesAsync();
        clock.Now = published.AddSeconds(59);
        Assert.Equal("awaitingFeedback", (await TransferAsync()).Status);
        _api.Notifications.Items.Clear();
        var domains = new LiveDomains(false);
        domains.Add("observer", _technology.Domain.DomainId);
        var timer = new NotifierClock(clock);
        var hints = new HintQueue(_api.Notifications);
        await using var scope = _api.Scope();
        using var notifier = new FeedbackTimeoutNotifier(domains,
            scope.ServiceProvider.GetRequiredService<IServiceScopeFactory>(),
            scope.ServiceProvider.GetRequiredService<TransferMapper>(),
            new ScreenChanges(hints, NullLogger<ScreenChanges>.Instance),
            timer,
            NullLogger<FeedbackTimeoutNotifier>.Instance);
        await notifier.StartAsync(default);
        try
        {
            // This guard only bounds a stalled worker. The test clock determines the deadline.
            using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(10));
            await timer.TickAsync(timeout.Token);
            await hints.Received.Task.WaitAsync(timeout.Token);
        }
        finally
        {
            await notifier.StopAsync(default);
        }
        Assert.Equal(published.AddSeconds(60), clock.Now);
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
