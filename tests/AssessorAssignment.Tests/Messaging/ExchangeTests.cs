using AssessmentConsumer.Models;
using AssessmentConsumer.Services;
using AssessorAssignment.Contracts.Common;
using AssessorAssignment.Contracts.Outgoing;
using Microsoft.EntityFrameworkCore;

namespace AssessorAssignment.Tests.Api;

public sealed partial class AssignmentTests
{
    // Bridge the stored publisher envelope and consumer decision in CI. The live D06
    // scenario additionally exercises the transport and both real listeners.
    [Theory]
    [InlineData(ProcessingMode.Failure, "failed")]
    [InlineData(ProcessingMode.Silent, "unconfirmed")]
    public async Task Recovery_replays_the_same_assignment_and_confirms_exactly_one_processing(
        ProcessingMode mode, string expected)
    {
        var assignment = await CreateActiveAssignmentAsync();
        await using var db = _api.CreateContext();
        var original = await db.OutboxMessages.SingleAsync();
        var audit = await db.AssignmentAuditLogs.SingleAsync();
        var payload = original.Payload;
        var consumer = new ConsumerState();
        consumer.SetMode(mode);
        var first = consumer.Process(EventJson.Deserialize<AssignmentStateChanged>(payload));
        original.PublishedAt = DateTimeOffset.UtcNow.AddMinutes(-2);
        await db.SaveChangesAsync();
        Assert.Equal(mode == ProcessingMode.Silent, first.Success);
        Assert.Equal(mode == ProcessingMode.Failure, first.SendFeedback);
        if (first.SendFeedback) await Deliver(Reply(original.EventId, first.Success));
        var before = await TransferAsync();
        Assert.Equal(expected, before.Status);
        Assert.True(before.RetryAllowed);

        consumer.SetMode(ProcessingMode.Normal);
        (await RetryAsync(original.EventId)).EnsureSuccessStatusCode();
        db.ChangeTracker.Clear();
        var retry = await db.OutboxMessages.SingleAsync();
        Assert.Null(retry.PublishedAt);
        Assert.Equal(original.EventId, retry.EventId);
        Assert.Equal(payload, retry.Payload);
        var second = consumer.Process(EventJson.Deserialize<AssignmentStateChanged>(retry.Payload));
        Assert.True(second.Success && second.SendFeedback);
        await Deliver(Reply(retry.EventId, second.Success));
        Assert.Equal("confirmed", (await TransferAsync()).Status);
        var state = System.Text.Json.JsonSerializer.SerializeToElement(consumer.GetSnapshot());
        Assert.Equal(1, state.GetProperty("Processed").GetInt32());
        Assert.Equal(mode == ProcessingMode.Silent ? 1 : 0, state.GetProperty("Ignored").GetInt32());
        Assert.Equal(assignment, (await db.Assignments.SingleAsync()).Id);
        Assert.Equal(audit.Id, (await db.AssignmentAuditLogs.SingleAsync()).Id);
        Assert.Equal(1, (await db.AssignmentRevisions.SingleAsync()).Revision);
        Assert.Equal(mode == ProcessingMode.Silent ? 1 : 2, await db.FeedbackReceipts.CountAsync());
    }
}
