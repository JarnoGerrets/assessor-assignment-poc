namespace AssessorAssignment.Infrastructure.Messaging;

public sealed class SourceEventProcessor(SourceEventStore store, SourceEventDispatcher dispatcher,
    SourceEventProcessingGate gate)
{
    private Task RecoverCoreAsync(CancellationToken ct) => store.RecoverAsync(
        SourceEventDispatcher.EventTypes, SourceEventDispatcher.Parse, dispatcher.ApplyAsync, ct);

    public async Task RecoverAsync(CancellationToken ct)
    {
        await gate.Semaphore.WaitAsync(ct);
        try { await RecoverCoreAsync(ct); }
        finally { gate.Semaphore.Release(); }
    }

    // Broker-independent settlement seam: infrastructure exceptions escape without completion.
    public async Task HandleAsync(string json, Func<string, IncomingSourceEvent> parse,
        Func<CancellationToken, Task> complete, Func<string, CancellationToken, Task> deadLetter, CancellationToken ct)
    {
        string outcome;
        try
        {
            var incoming = parse(json);
            await gate.Semaphore.WaitAsync(ct);
            try
            {
                outcome = await store.ProcessAsync(incoming, dispatcher.ApplyAsync, ct);
                // Includes applied duplicates: recover after a crash between commit and recovery.
                if (outcome == "Applied") await RecoverCoreAsync(ct);
            }
            finally { gate.Semaphore.Release(); }
        }
        catch (InvalidSourceEventException ex)
        {
            await deadLetter(ex.Message, ct);
            return;
        }
        ct.ThrowIfCancellationRequested();
        if (outcome is "Conflict" or "Invalid")
            await deadLetter($"Source event outcome: {outcome}. Inspect SourceEvents for details.", ct);
        else
            await complete(ct);
    }
}
