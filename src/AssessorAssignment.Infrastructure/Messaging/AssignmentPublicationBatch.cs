using System.Text.Json;
using System.Text.Json.Serialization;
using AssessorAssignment.Contracts.Common;
using AssessorAssignment.Contracts.Outgoing;
using AssessorAssignment.Infrastructure.Assignments;
using AssessorAssignment.Infrastructure.Persistence;
using AssessorAssignment.Infrastructure.Persistence.Entities;
using Azure.Messaging.ServiceBus;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;

namespace AssessorAssignment.Infrastructure.Messaging;

public sealed class AssignmentPublicationBatch(AssignmentDbContext db, ServiceBusSender sender,
    ScreenChanges changes, ILogger<AssignmentPublicationBatch> logger)
{
    private const int BatchSize = 16;
    private static readonly JsonSerializerOptions Contract = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        RespectRequiredConstructorParameters = true,
        AllowDuplicateProperties = false,
        UnmappedMemberHandling = JsonUnmappedMemberHandling.Disallow
    };

    // Null means idle. A nonzero delay throttles broker failures even if new work arrives.
    public async Task<TimeSpan?> PublishAsync(CancellationToken token)
    {
        var now = DateTimeOffset.UtcNow;
        // One API instance. Only the oldest outstanding revision of each participation competes.
        var messages = await db.OutboxMessages.AsNoTracking()
            .Where(m => m.PublishedAt == null && (m.NextAttemptAt == null || m.NextAttemptAt <= now))
            .Where(m => !db.OutboxMessages.Any(older => older.ParticipationId == m.ParticipationId
                && older.Revision < m.Revision && older.PublishedAt == null))
            .OrderBy(m => m.NextAttemptAt ?? m.CreatedAt).ThenBy(m => m.EventId)
            .Take(BatchSize).ToListAsync(token);
        if (messages.Count == 0) return null;

        // The query has closed its reader and connection. Only the sender is shared across tasks.
        var results = await Task.WhenAll(messages.Select(message => SendAsync(message, token)));
        // Feedback and even a manual retry may have committed while these sends were in flight.
        // Lock only the selected keys, in one query, after all network operations have finished.
        await using var tx = await db.Database.BeginTransactionAsync(token);
        var parameters = string.Join(",", messages.Select((_, index) => "{" + index + "}"));
        var sql = $"SELECT * FROM OutboxMessages WHERE EventId IN ({parameters}) FOR UPDATE";
        var current = await db.OutboxMessages.FromSqlRaw(sql, messages.Select(m => (object)m.EventId).ToArray())
            .ToDictionaryAsync(m => m.EventId, token);
        var sessions = new HashSet<Guid>();
        foreach (var (sent, result) in messages.Zip(results))
        {
            var message = current[sent.EventId];
            if (message.RetriedAt != sent.RetriedAt) continue;
            if (message.FeedbackReceivedAt.HasValue)
            {
                if (result.Error is null) message.PublishedAt = result.At;
                continue;
            }

            if (result.SessionId.HasValue && (result.Error is null || message.LastError is null))
                sessions.Add(result.SessionId.Value);

            message.LastError = result.Error;
            message.PublicationFailedAt = result.Error is null ? null : result.At;
            if (result.Error is null)
            {
                message.PublishedAt = result.At;
                message.NextAttemptAt = null;
                continue;
            }

            message.RetryCount++;
            var seconds = result.Transient ? Math.Min(60, 1 << Math.Min(message.RetryCount, 6)) : 300;
            message.NextAttemptAt = result.At.AddSeconds(seconds);
            logger.LogWarning("Outbox {EventId} attempt {Attempt} failed ({Reason}), retry in {Seconds}s",
                message.EventId, message.RetryCount, result.Error, seconds);
        }
        await db.SaveChangesAsync(token);
        await tx.CommitAsync(token);
        foreach (var session in sessions)
            changes.Publish(new ScreenChange.Session(session));

        // Throttle a broker outage even when there is a large backlog of fresh messages.
        return results.All(r => r.Transient) ? TimeSpan.FromSeconds(2) : TimeSpan.Zero;
    }

    private sealed record Result(Guid? SessionId, DateTimeOffset At, string? Error = null, bool Transient = false);

    private async Task<Result> SendAsync(OutboxMessage message, CancellationToken token)
    {
        Guid? session = null;
        try
        {
            var envelope = JsonSerializer.Deserialize<EventEnvelope<AssignmentStateChanged>>(message.Payload, Contract);
            if (envelope is not { SchemaVersion: 1, Source: "assignment-service",
                    EventType: nameof(AssignmentStateChanged), Data: { } data }
                || envelope.EventId == Guid.Empty || envelope.EventId != message.EventId
                || envelope.EventType != message.EventType || envelope.OccurredAt == default
                || data.ParticipationId == Guid.Empty || data.ParticipationId != message.ParticipationId
                || data.Revision < 1 || data.Revision != message.Revision
                || data.SessionId == Guid.Empty || data.StudentId == Guid.Empty
                || data.ActiveAssignmentId == Guid.Empty || data.AssessorId == Guid.Empty
                || data.AssignmentRequirementMet != data.ActiveAssignmentId.HasValue
                || data.AssignmentRequirementMet != data.AssessorId.HasValue)
                return new(null, DateTimeOffset.UtcNow, "Invalid assignment envelope");

            session = data.SessionId;
            using var timeout = CancellationTokenSource.CreateLinkedTokenSource(token);
            timeout.CancelAfter(TimeSpan.FromSeconds(10));
            await sender.SendMessageAsync(new ServiceBusMessage(message.Payload)
            {
                MessageId = message.EventId.ToString(),
                Subject = message.EventType,
                ContentType = "application/json"
            }, timeout.Token);
            return new(session, DateTimeOffset.UtcNow);
        }
        catch (JsonException)
        {
            return new(null, DateTimeOffset.UtcNow, "Invalid assignment JSON");
        }
        catch (ServiceBusException ex)
        {
            // The emulator accepts AMQP connections before it has restored the topic on restart.
            var transient = ex.IsTransient || ex.Reason == ServiceBusFailureReason.MessagingEntityNotFound;
            return new(session, DateTimeOffset.UtcNow, $"Service Bus: {ex.Reason}", transient);
        }
        catch (Exception ex) when (!token.IsCancellationRequested)
        {
            // Never persist exception text, broker addresses, credentials or message bodies.
            var transient = ex is OperationCanceledException or TimeoutException or IOException;
            return new(session, DateTimeOffset.UtcNow, $"Send failed: {ex.GetType().Name}", transient);
        }
    }
}
