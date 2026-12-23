using System.ComponentModel.DataAnnotations;
using System.ComponentModel.DataAnnotations.Schema;

namespace AssessorAssignment.Infrastructure.Persistence.Entities;

// Keep envelope identities across retries, including ignored and superseded responses.
public sealed class FeedbackReceipt
{
    [Key, DatabaseGenerated(DatabaseGeneratedOption.None)]
    public Guid EventId { get; init; }
    public Guid OriginalEventId { get; init; }
    public Guid ParticipationId { get; init; }
    public long Revision { get; init; }
    public bool Succeeded { get; init; }
    public DateTimeOffset ProcessedAt { get; init; }
    public DateTimeOffset ReceivedAt { get; init; }
}
