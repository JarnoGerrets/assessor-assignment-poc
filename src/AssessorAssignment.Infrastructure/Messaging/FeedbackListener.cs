using System.Text.Json;
using System.Text.Json.Serialization;
using AssessorAssignment.Contracts.Common;
using AssessorAssignment.Contracts.Enums;
using AssessorAssignment.Contracts.Feedback;
using AssessorAssignment.Contracts.Outgoing;
using AssessorAssignment.Infrastructure.Assignments;
using AssessorAssignment.Infrastructure.Persistence;
using AssessorAssignment.Infrastructure.Persistence.Entities;
using Azure.Messaging.ServiceBus;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using MySqlConnector;

namespace AssessorAssignment.Infrastructure.Messaging;

public sealed class FeedbackListener(ServiceBusClient client, IServiceScopeFactory scopes, ILogger<FeedbackListener> logger)
    : SourceListener<FeedbackHandler>("assignment-feedback", client, scopes, logger, "InvalidFeedbackEvent");

public sealed class FeedbackHandler(AssignmentDbContext db, ScreenChanges changes) : IIncomingMessageHandler
{
    private static readonly JsonSerializerOptions Contract = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        AllowDuplicateProperties = false,
        RespectRequiredConstructorParameters = true,
        UnmappedMemberHandling = JsonUnmappedMemberHandling.Disallow,
        Converters = { new JsonStringEnumConverter<ProcessingStatus>(JsonNamingPolicy.CamelCase, false) }
    };

    public async Task HandleAsync(string json, Func<CancellationToken, Task> complete,
        Func<string, CancellationToken, Task> deadLetter, CancellationToken ct)
    {
        EventEnvelope<AssignmentProcessingResult> envelope;
        try { envelope = Parse(json); }
        catch (JsonException)
        {
            await deadLetter("Invalid AssignmentProcessingResult v1.", ct);
            return;
        }

        var change = await RecordAsync(envelope, ct);
        if (change != null) changes.Publish(change);
        await complete(ct);
    }

    private static EventEnvelope<AssignmentProcessingResult> Parse(string json)
    {
        var envelope = JsonSerializer.Deserialize<EventEnvelope<AssignmentProcessingResult>>(json, Contract);
        if (envelope is not { SchemaVersion: 1, Source: "AssessmentConsumer",
                EventType: nameof(AssignmentProcessingResult), Data: { Consumer: "AssessmentConsumer" } data }
            || envelope.EventId == Guid.Empty || envelope.OccurredAt == default
            || envelope.EventId == data.OriginalEventId
            || data.OriginalEventId == Guid.Empty || data.ParticipationId == Guid.Empty
            || data.Revision < 1 || data.ProcessedAt == default
            || data.Status == ProcessingStatus.Succeeded && (data.ErrorCode != null || data.ErrorMessage != null)
            || data.Status == ProcessingStatus.Failed && string.IsNullOrWhiteSpace(data.ErrorCode))
            throw new JsonException();

        // The enum converter also accepts numeric strings and comma-separated names.
        using var document = JsonDocument.Parse(json);
        var root = document.RootElement;
        var payload = root.GetProperty("data");
        if (payload.GetProperty("status").GetString() is not ("failed" or "succeeded")
            || !HasOffset(root.GetProperty("occurredAt")) || !HasOffset(payload.GetProperty("processedAt")))
            throw new JsonException();
        return envelope;
    }

    private static bool HasOffset(JsonElement time)
    {
        var value = time.GetString()!;
        return value.EndsWith('Z') || value.Length >= 6 && value[^6] is '+' or '-';
    }

    private async Task<ScreenChange?> RecordAsync(EventEnvelope<AssignmentProcessingResult> envelope, CancellationToken ct)
    {
        var data = envelope.Data;
        await using var tx = await db.Database.BeginTransactionAsync(ct);
        var (revision, message) = await db.LockTransferAsync(data.ParticipationId, ct);
        var now = DateTimeOffset.UtcNow;
        var success = data.Status == ProcessingStatus.Succeeded;
        db.FeedbackReceipts.Add(new FeedbackReceipt
        {
            EventId = envelope.EventId, OriginalEventId = data.OriginalEventId,
            ParticipationId = data.ParticipationId, Revision = data.Revision,
            Succeeded = success, ProcessedAt = data.ProcessedAt, ReceivedAt = now
        });
        try { await db.SaveChangesAsync(ct); }
        catch (DbUpdateException ex) when (ex.InnerException is MySqlException { Number: 1062 })
        {
            // The only insert here is the receipt PK. A committed delivery already owns it.
            await tx.RollbackAsync(ct);
            return null;
        }

        ScreenChange? change = null;
        if (revision == data.Revision && message?.EventId == data.OriginalEventId
            && message.EventType == nameof(AssignmentStateChanged)
            && (message.FeedbackReceivedAt is null || message.FeedbackError is not null && success))
        {
            // Receipt proves delivery even if the publisher crashed before storing its acknowledgement.
            message.PublishedAt ??= now;
            message.LastError = null;
            message.PublicationFailedAt = null;
            message.NextAttemptAt = null;
            message.FeedbackReceivedAt = now;
            // Keep a technical reason, never copy free-form feedback text into HTTP or the outbox.
            message.FeedbackError = success ? null : SafeReason(data.ErrorCode!);
            change = ScreenChange.FromTransfer(message);
            await db.SaveChangesAsync(ct);
        }
        await tx.CommitAsync(ct);
        return change;
    }

    private static string SafeReason(string code) =>
        code.Length <= 64 && code.All(c => char.IsAsciiLetterOrDigit(c) || c is '_' or '-')
            ? code : "PROCESSING_FAILED";
}
