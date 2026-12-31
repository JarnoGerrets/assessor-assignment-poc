using System.Net;
using System.Net.Http.Json;
using AssessorAssignment.Api.Responses;
using AssessorAssignment.Infrastructure.Assignments;
using Microsoft.EntityFrameworkCore;

namespace AssessorAssignment.Tests.Api;

public sealed partial class AssignmentTests
{
    [Fact]
    public async Task Dashboard_roster_details_and_transfer_cross_the_same_feedback_deadline()
    {
        var clock = await UseDashboardClock("2026-12-14");
        await CreateActiveAssignmentAsync();
        await using var db = _api.CreateContext();
        var message = await db.OutboxMessages.SingleAsync();
        message.PublishedAt = clock.Now;
        await db.SaveChangesAsync();
        var deadline = clock.Now.AddSeconds(60);

        foreach (var offset in new[] { -1, 0, 1 })
        {
            clock.Now = deadline.AddTicks(offset);
            var dashboard = await Dashboard();
            var roster = await GetManagementRosterAsync();
            var details = await GetManagementDetailsAsync();
            var transfer = await _client.GetFromJsonAsync<TransferResponse>($"/api/participations/{_participationId}/transfer");

            Assert.Equal(clock.Now, dashboard.AsOf);
            Assert.Equal(clock.Now, roster.AsOf);
            Assert.Equal(clock.Now, details.AsOf);
            Assert.Equal(offset < 0 ? 0 : 1, dashboard.AttentionSessionCount);
            Assert.Equal(offset < 0 ? "awaitingFeedback" : "unconfirmed", transfer!.Status);
            Assert.Equal(offset >= 0, transfer.RetryAllowed);
            Assert.Equal(transfer, Assert.Single(roster.Items).Transfer);
            Assert.Equal(transfer, details.Participation.Transfer);
        }
    }

    [Theory]
    [InlineData(-1)]
    [InlineData(0)]
    [InlineData(1)]
    public async Task Retry_post_requeues_only_the_requested_event_from_the_feedback_deadline(int offsetTicks)
    {
        var clock = await UseDashboardClock("2028-07-14");
        Seed();
        _api.Sources.AssessmentSessions.Single().StartsAt = clock.Now.AddDays(1);
        var otherId = AddParticipant(2);
        var batch = await ExecuteBatchAsync("/api/assignments", CreateBatchItem(_participationId), CreateBatchItem(otherId));
        Assert.Equal(2, batch.Summary.ProcessedCount);
        Assert.Equal(new DateOnly(2028, 7, 14), (await Dashboard()).DemoReferenceDate);

        // Both transfers expire together, independently of creation time and the demo calendar.
        var published = clock.Now.AddSeconds(7).AddTicks(3);
        await using (var db = _api.CreateContext())
        {
            foreach (var message in await db.OutboxMessages.ToListAsync())
            {
                message.PublishedAt = published;
                message.RetryCount = 2;
            }
            await db.SaveChangesAsync();
        }

        var expected = await ReadAssignmentStateAsync();
        var target = Assert.Single(expected.Outbox, m => m.ParticipationId == _participationId);
        Assert.Equal(1, target.Revision);
        Assert.Equal(published, target.PublishedAt);
        Assert.NotEqual(target.EventId, Assert.Single(expected.Outbox, m => m.ParticipationId == otherId).EventId);
        clock.Now = published.AddSeconds(60).AddTicks(offsetTicks);
        _api.Notifications.Items.Clear();
        SetIdempotencyKey();

        using var response = await RetryAsync(target.EventId, target.Revision);
        if (offsetTicks < 0)
        {
            await ExpectError(response, HttpStatusCode.Conflict, "transferRetryNotAllowed");
            Assert.Empty(_api.Notifications.Items);
        }
        else
        {
            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
            Assert.Equal(_client.DefaultRequestHeaders.GetValues("Idempotency-Key"), response.Headers.GetValues("Idempotency-Key"));
            var pending = new TransferResponse
            {
                ParticipationId = _participationId, EventId = target.EventId, Revision = target.Revision,
                Status = "pendingPublication", LastUpdatedAt = clock.Now
            };
            Assert.Equal(pending, await response.Content.ReadFromJsonAsync<TransferResponse>());
            Assert.Equal(pending, await TransferAsync());
            Assert.Equal(new ScreenChange.Assignment(_technology.Domain.DomainId, _sessionId), Assert.Single(_api.Notifications.Items));
            target.PublishedAt = null;
            target.RetriedAt = clock.Now;
        }
        await CheckPersistedState();

        _api.Notifications.Items.Clear();
        if (offsetTicks >= 0) clock.Now = clock.Now.AddTicks(1);
        using var duplicate = await RetryAsync(target.EventId, target.Revision);
        await ExpectError(duplicate, HttpStatusCode.Conflict, "transferRetryNotAllowed");
        Assert.Empty(_api.Notifications.Items);
        await CheckPersistedState();

        async Task CheckPersistedState()
        {
            var actual = await ReadAssignmentStateAsync();
            Assert.Equivalent(expected.Assignments, actual.Assignments, strict: true);
            Assert.Equivalent(expected.Revisions, actual.Revisions, strict: true);
            Assert.Equivalent(expected.Audit, actual.Audit, strict: true);
            Assert.Equivalent(expected.Outbox, actual.Outbox, strict: true);
            await using var db = _api.CreateContext();
            Assert.False(await db.FeedbackReceipts.AnyAsync());
        }
    }

    [Fact]
    public async Task Demo_calendar_does_not_move_assignment_audit_or_outbox_timestamps()
    {
        var clock = await UseDashboardClock("2028-07-14");
        await CreateActiveAssignmentAsync();
        await using var db = _api.CreateContext();
        Assert.Equal(clock.Now, (await db.Assignments.SingleAsync()).StartedAt);
        Assert.Equal(clock.Now, (await db.AssignmentAuditLogs.SingleAsync()).PerformedAt);
        Assert.Equal(clock.Now, (await db.OutboxMessages.SingleAsync()).CreatedAt);
        Assert.Equal(clock.Now, (await GetAssessorsAsync()).AsOf);
        Assert.Equal(new DateOnly(2028, 7, 14), (await Dashboard()).DemoReferenceDate);
    }
}
