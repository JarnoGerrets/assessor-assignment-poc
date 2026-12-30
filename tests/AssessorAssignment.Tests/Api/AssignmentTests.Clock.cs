using System.Net.Http.Json;
using AssessorAssignment.Api.Responses;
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
