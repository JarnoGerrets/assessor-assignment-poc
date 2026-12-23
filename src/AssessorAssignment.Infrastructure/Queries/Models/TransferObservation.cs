namespace AssessorAssignment.Infrastructure.Queries.Models;

// Only the current revision matters. Neither payloads nor error text are needed for S01.
public readonly record struct TransferObservation(DateTimeOffset? PublishedAt, bool Received,
    bool FeedbackFailed, bool PublicationFailed)
{
    public string Status(DateTimeOffset asOf, TimeSpan timeout)
    {
        if (Received) return FeedbackFailed ? "failed" : "confirmed";
        if (PublishedAt is { } sent) return asOf < sent + timeout ? "awaitingFeedback" : "unconfirmed";
        return PublicationFailed ? "failed" : "pendingPublication";
    }
}
