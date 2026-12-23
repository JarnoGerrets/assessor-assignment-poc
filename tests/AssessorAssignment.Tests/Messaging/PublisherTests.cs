using AssessorAssignment.Api.Mappers;
using AssessorAssignment.Contracts.Sources;
using AssessorAssignment.Infrastructure.Assignments;
using AssessorAssignment.Infrastructure.Messaging;
using AssessorAssignment.Infrastructure.Persistence.Entities;
using AssessorAssignment.Tests.Api;
using AssessorAssignment.Tests.Infrastructure;
using Azure.Messaging.ServiceBus;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;

namespace AssessorAssignment.Tests.Messaging;

public sealed class PublisherTests : IDisposable
{
    private readonly TestDatabase database = new();
    private readonly RecordingQueue queue = new();
    private readonly Guid session = Guid.NewGuid();

    private sealed class Sender(Func<ServiceBusMessage, CancellationToken, Task> send) : ServiceBusSender
    {
        public override Task CloseAsync(CancellationToken cancellationToken = default) => Task.CompletedTask;

        public override Task SendMessageAsync(ServiceBusMessage message, CancellationToken cancellationToken = default)
            => send(message, cancellationToken);
    }

    private OutboxMessage Message(Guid participation, long revision = 1)
        => AssignmentEventFactory.Create(new ParticipationFacts(Guid.NewGuid(), participation, Guid.NewGuid(),
            null, session, Guid.NewGuid(), SessionState.Scheduled, EnrollmentState.Enrolled, false),
            null, revision, DateTimeOffset.UtcNow);

    private async Task Publish(Func<ServiceBusMessage, CancellationToken, Task> send, CancellationToken ct = default)
    {
        await using var db = database.CreateContext();
        await using var sender = new Sender(send);
        var changes = new ScreenChanges(queue, NullLogger<ScreenChanges>.Instance);
        await new AssignmentPublicationBatch(db, sender, changes,
            NullLogger<AssignmentPublicationBatch>.Instance).PublishAsync(ct);
    }

    [Fact]
    public async Task Uncommitted_row_is_invisible_and_rollback_leaves_no_work()
    {
        await using var db = database.CreateContext();
        await db.Database.MigrateAsync();
        await using var tx = await db.Database.BeginTransactionAsync();
        db.OutboxMessages.Add(Message(Guid.NewGuid()));
        await db.SaveChangesAsync();
        var sent = 0;
        Task Send(ServiceBusMessage _, CancellationToken ct)
        {
            Interlocked.Increment(ref sent);
            return Task.CompletedTask;
        }
        await Publish(Send);
        await tx.RollbackAsync();
        await Publish(Send);
        Assert.Equal(0, sent);
        Assert.Empty(queue.Items);
    }

    [Theory]
    [InlineData(ServiceBusFailureReason.ServiceBusy)]
    [InlineData(ServiceBusFailureReason.MessagingEntityNotFound)]
    public async Task Retry_preserves_body_identity_and_order_without_blocking_other_participations(
        ServiceBusFailureReason reason)
    {
        await using var db = database.CreateContext();
        await db.Database.MigrateAsync();
        var id = Guid.NewGuid();
        var first = Message(id);
        var next = Message(id, 2);
        var other = Message(Guid.NewGuid());
        db.AddRange(next, first, other);
        await db.SaveChangesAsync();
        db.ChangeTracker.Clear();
        var sends = new List<ServiceBusMessage>();
        await Publish((m, _) =>
        {
            sends.Add(m);
            return m.MessageId == first.EventId.ToString()
                ? Task.FromException(new ServiceBusException("secret", reason))
                : Task.CompletedTask;
        });
        Assert.Equal(2, sends.Count);
        var failed = await db.OutboxMessages.SingleAsync(x => x.EventId == first.EventId);
        Assert.Null(failed.PublishedAt);
        Assert.Equal(1, failed.RetryCount);
        Assert.Equal($"Service Bus: {reason}", failed.LastError);
        Assert.InRange(failed.NextAttemptAt!.Value, DateTimeOffset.UtcNow, DateTimeOffset.UtcNow.AddSeconds(3));
        Assert.Equal("failed", new TransferMapper(TimeSpan.FromMinutes(1)).Map(id, 1, failed, DateTimeOffset.UtcNow).Status);
        Assert.Equal(other.EventId, (await db.OutboxMessages.SingleAsync(m => m.PublishedAt != null)).EventId);
        Assert.Equal(new ScreenChange.Session(session), Assert.Single(queue.Items));
        await Publish((m, _) => { sends.Add(m); return Task.CompletedTask; });
        Assert.Equal(2, sends.Count);

        failed.NextAttemptAt = DateTimeOffset.UtcNow.AddSeconds(-1);
        await db.SaveChangesAsync();
        await Publish(async (m, ct) =>
        {
            sends.Add(m);
            Assert.False(await db.OutboxMessages.AnyAsync(x => x.ParticipationId == id && x.PublishedAt != null, ct));
        });
        Assert.Equal(first.EventId.ToString(), sends.Last().MessageId);
        Assert.Equal(2, sends.Count(m => m.MessageId == first.EventId.ToString()));
        Assert.All(sends.Where(m => m.MessageId == first.EventId.ToString()), m =>
        {
            Assert.Equal(first.Payload, m.Body.ToString());
            Assert.Equal(first.EventType, m.Subject);
            Assert.Equal("application/json", m.ContentType);
        });
        await db.Entry(failed).ReloadAsync();
        Assert.NotNull(failed.PublishedAt);
        Assert.Null(failed.NextAttemptAt);
        Assert.Null(failed.LastError);
        Assert.Equal(1, failed.RetryCount);
        Assert.Equal("awaitingFeedback", new TransferMapper(TimeSpan.FromMinutes(1)).Map(id, 1, failed, DateTimeOffset.UtcNow).Status);
        await Publish((m, _) => { sends.Add(m); return Task.CompletedTask; });
        Assert.Equal(next.EventId.ToString(), sends.Last().MessageId);
        Assert.Equal(3, await db.OutboxMessages.CountAsync(m => m.PublishedAt != null));
    }

    [Fact]
    public async Task Invalid_payloads_are_isolated_and_skipped_in_the_next_batch()
    {
        await using var db = database.CreateContext();
        await db.Database.MigrateAsync();
        var bad = Enumerable.Range(0, 17).Select(_ => Message(Guid.NewGuid())).ToArray();
        foreach (var m in bad) m.Payload = m.Payload.Insert(1, "\"reason\":\"secret\",");
        bad[0].Payload = "{";
        bad[1].Revision++;
        var valid = Message(Guid.NewGuid());
        db.AddRange(bad);
        db.Add(valid);
        await db.SaveChangesAsync();
        var sent = new List<string>();
        Task Send(ServiceBusMessage m, CancellationToken ct)
        {
            sent.Add(m.MessageId);
            return Task.CompletedTask;
        }
        await Publish(Send);
        Assert.Equal(16, await db.OutboxMessages.CountAsync(m => m.RetryCount == 1));
        await Publish(Send);
        Assert.Equal(valid.EventId.ToString(), Assert.Single(sent));
        var failed = await db.OutboxMessages.AsNoTracking().Where(m => m.PublishedAt == null).ToListAsync();
        Assert.Equal(17, failed.Count);
        Assert.All(failed, m =>
        {
            Assert.StartsWith("Invalid assignment", m.LastError);
            Assert.DoesNotContain("secret", m.LastError);
            Assert.True(m.NextAttemptAt > DateTimeOffset.UtcNow.AddMinutes(4));
            Assert.Equal(1, m.RetryCount);
        });
    }

    [Fact]
    public async Task Shutdown_during_send_leaves_message_pending()
    {
        await using var db = database.CreateContext();
        await db.Database.MigrateAsync();
        db.Add(Message(Guid.NewGuid()));
        await db.SaveChangesAsync();
        using var stop = new CancellationTokenSource();
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => Publish((_, ct) =>
        {
            stop.Cancel();
            return Task.FromCanceled(ct);
        }, stop.Token));
        var saved = await db.OutboxMessages.AsNoTracking().SingleAsync();
        Assert.Null(saved.PublishedAt);
        Assert.Null(saved.LastError);
        Assert.Equal(0, saved.RetryCount);
        Assert.Empty(queue.Items);
    }

    public void Dispose() => database.Dispose();
}
