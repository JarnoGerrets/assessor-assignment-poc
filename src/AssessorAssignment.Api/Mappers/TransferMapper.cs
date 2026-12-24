using AssessorAssignment.Api.Responses;
using AssessorAssignment.Infrastructure.Persistence.Entities;
using AssessorAssignment.Infrastructure.Queries.Models;

namespace AssessorAssignment.Api.Mappers;

public sealed class TransferMapper(TimeSpan feedbackTimeout)
{
    public TimeSpan FeedbackTimeout { get; } = feedbackTimeout > TimeSpan.Zero
        ? feedbackTimeout : throw new ArgumentOutOfRangeException(nameof(feedbackTimeout));

    public TransferResponse Map(Guid id, long revision, OutboxMessage? message, DateTimeOffset now)
    {
        if (message is null && revision > 0)
            throw new InvalidOperationException("Missing outbox message for the current revision.");

        var transfer = new TransferResponse
        {
            ParticipationId = id, Revision = revision, EventId = message?.EventId,
            Status = "notApplicable", FeedbackReceivedAt = message?.FeedbackReceivedAt
        };
        if (message is null) return transfer;

        var observation = new TransferObservation(message.PublishedAt, message.FeedbackReceivedAt.HasValue,
            message.FeedbackError is not null, message.LastError is not null);
        transfer = transfer with { Status = observation.Status(now, FeedbackTimeout) };
        if (message.FeedbackReceivedAt is { } received)
        {
            if (transfer.Status == "confirmed")
                return transfer with { LastUpdatedAt = received };

            return transfer with
            {
                LastUpdatedAt = received, RetryAllowed = true,
                ErrorCode = "externalProcessingFailed",
                ErrorMessage = $"AssessmentConsumer rejected revision {revision}: {message.FeedbackError}."
            };
        }
        if (message.PublishedAt is { } published)
        {
            if (transfer.Status == "awaitingFeedback")
                return transfer with { LastUpdatedAt = published };

            return transfer with
            {
                LastUpdatedAt = published + FeedbackTimeout, RetryAllowed = true,
                ErrorCode = "feedbackTimeout",
                ErrorMessage = "No matching feedback arrived within the configured observation window."
            };
        }
        var pending = message.RetriedAt ?? message.CreatedAt;
        if (transfer.Status == "pendingPublication")
            return transfer with { LastUpdatedAt = pending };

        return transfer with
        {
            LastUpdatedAt = message.PublicationFailedAt ?? pending,
            ErrorCode = "publicationFailed", ErrorMessage = "Publication failed."
        };
    }
}
