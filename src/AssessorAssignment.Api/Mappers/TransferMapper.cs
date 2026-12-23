using AssessorAssignment.Api.Responses;
using AssessorAssignment.Infrastructure.Persistence.Entities;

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

        if (message.FeedbackReceivedAt is { } received)
        {
            if (message.FeedbackError is null)
                return transfer with { Status = "confirmed", LastUpdatedAt = received };

            return transfer with
            {
                Status = "failed", LastUpdatedAt = received, RetryAllowed = true,
                ErrorCode = "externalProcessingFailed",
                ErrorMessage = $"AssessmentConsumer rejected revision {revision}: {message.FeedbackError}."
            };
        }
        if (message.PublishedAt is { } published)
        {
            var deadline = published + FeedbackTimeout;
            if (now < deadline)
                return transfer with { Status = "awaitingFeedback", LastUpdatedAt = published };

            return transfer with
            {
                Status = "unconfirmed", LastUpdatedAt = deadline, RetryAllowed = true,
                ErrorCode = "feedbackTimeout",
                ErrorMessage = "No matching feedback arrived within the configured observation window."
            };
        }
        var pending = message.RetriedAt ?? message.CreatedAt;
        if (message.LastError is null)
            return transfer with { Status = "pendingPublication", LastUpdatedAt = pending };

        return transfer with
        {
            Status = "failed", LastUpdatedAt = message.PublicationFailedAt ?? pending,
            ErrorCode = "publicationFailed", ErrorMessage = "Publication failed."
        };
    }
}
