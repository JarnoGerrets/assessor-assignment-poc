using AssessorAssignment.Infrastructure.Persistence;
using AssessorAssignment.Infrastructure.Persistence.Entities;
using Microsoft.EntityFrameworkCore;

namespace AssessorAssignment.Infrastructure.Messaging;

// Reusable transaction, inbox, ordering and pending recovery logic.
// SourceEventProcessor serializes both listeners through their shared processing gate.
public sealed class SourceEventStore(AssignmentDbContext db)
{
    public async Task<string> ProcessAsync(IncomingSourceEvent incoming,
        Func<IncomingSourceEvent, CancellationToken, Task<string?>> apply, CancellationToken ct)
    {
        await using var transaction = await db.Database.BeginTransactionAsync(ct);
        var stored = await db.SourceEvents.FindAsync([incoming.EventId], ct);
        if (stored is not null)
        {
            if (stored.Payload != incoming.Payload)
                throw new InvalidSourceEventException("Event ID reused with different content.");
            if (stored.Outcome != "Pending") return stored.Outcome;
        }
        else
        {
            stored = new SourceEvent { EventId = incoming.EventId, EventType = incoming.EventType,
                EntityId = incoming.EntityId, OccurredAtTicks = incoming.OccurredAtTicks,
                Payload = incoming.Payload, Outcome = "Pending" };
            db.SourceEvents.Add(stored);
        }

        var position = await db.SourceEventPositions.FindAsync([incoming.EventType, incoming.EntityId], ct);
        if (position is not null && incoming.OccurredAtTicks <= position.OccurredAtTicks)
        {
            stored.Outcome = incoming.OccurredAtTicks < position.OccurredAtTicks ? "Stale" : "Conflict";
            stored.Reason = stored.Outcome == "Conflict" ? "Different event at the same source timestamp." : "Older than current source state.";
        }
        else
        {
            try
            {
                stored.Reason = await apply(incoming, ct);
                stored.Outcome = stored.Reason is null ? "Applied" : "Pending";
            }
            catch (InvalidSourceEventException ex)
            {
                stored.Outcome = "Invalid";
                stored.Reason = ex.Message;
            }
            if (stored.Outcome == "Applied")
            {
                if (position is null)
                    db.SourceEventPositions.Add(position = new() { EventType = incoming.EventType, EntityId = incoming.EntityId });
                position.EventId = incoming.EventId;
                position.OccurredAtTicks = incoming.OccurredAtTicks;
            }
        }
        await db.SaveChangesAsync(ct);
        await transaction.CommitAsync(ct);
        return stored.Outcome;
    }

    public async Task RecoverAsync(string[] eventTypes, Func<string, IncomingSourceEvent> parse,
        Func<IncomingSourceEvent, CancellationToken, Task<string?>> apply, CancellationToken ct)
    {
        bool progressed;
        do
        {
            progressed = false;
            var pending = await db.SourceEvents.AsNoTracking().Where(x => x.Outcome == "Pending" && eventTypes.Contains(x.EventType))
                .OrderBy(x => x.OccurredAtTicks).ThenBy(x => x.EventId).ToListAsync(ct);
            foreach (var item in pending)
            {
                ct.ThrowIfCancellationRequested();
                var outcome = await ProcessAsync(parse(item.Payload), apply, ct);
                progressed |= outcome == "Applied";
            }
            // Only a successful source change can unlock another dependency chain.
        } while (progressed);
    }
}
