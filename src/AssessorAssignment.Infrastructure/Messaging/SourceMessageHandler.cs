using AssessorAssignment.Infrastructure.Assignments;

namespace AssessorAssignment.Infrastructure.Messaging;

public abstract class SourceMessageHandler(AssignmentRevalidation revalidation)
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
        ct.ThrowIfCancellationRequested();
        await complete(ct);
    }
}
