using AssessorAssignment.Infrastructure.Assignments;

namespace AssessorAssignment.Infrastructure.Messaging;

public abstract class SourceMessageHandler(AssignmentRevalidation revalidation, ScreenChanges? changes = null)
    : IIncomingMessageHandler
{
    protected abstract IncomingSourceEvent Parse(string json);

    public async Task HandleAsync(string json, Func<CancellationToken, Task> complete,
        Func<string, CancellationToken, Task> deadLetter, CancellationToken ct)
    {
        ct.ThrowIfCancellationRequested();
        IncomingSourceEvent incoming;
        try { incoming = Parse(json); }
        catch (InvalidSourceEventException ex)
        {
            await deadLetter(ex.Message, ct);
            return;
        }

        await revalidation.CheckAsync(incoming.EventId, incoming.Data, ct);
        // Even a validated event without local relationships can change an open screen.
        changes?.Publish(ScreenChange.FromSource(incoming.Data));
        ct.ThrowIfCancellationRequested();
        await complete(ct);
    }
}
