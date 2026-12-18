using AssessorAssignment.Infrastructure.Persistence;

namespace AssessorAssignment.Infrastructure.Messaging;

// Broker-independent settlement seam: infrastructure exceptions escape without completion.
public sealed class StudentMessageHandler(SourceEventStore store, StudentProjection projection)
{
    public Task RecoverAsync(CancellationToken ct) => store.RecoverAsync(StudentProjection.EventTypes, StudentProjection.Parse, projection.ApplyAsync, ct);

    public async Task HandleAsync(string json, Func<CancellationToken, Task> complete,
        Func<string, CancellationToken, Task> deadLetter, CancellationToken ct)
    {
        string outcome;
        try
        {
            var incoming = StudentProjection.Parse(json);
            outcome = await store.ProcessAsync(incoming, projection.ApplyAsync, ct);
        }
        catch (InvalidSourceEventException ex)
        {
            await deadLetter(ex.Message, ct);
            return;
        }
        if (outcome is "Conflict" or "Invalid")
        {
            await deadLetter($"Source event outcome: {outcome}. Inspect SourceEvents for details.", ct);
            return;
        }
        // Also runs on duplicate redelivery, covering a crash between commit and recovery.
        if (outcome == "Applied") await RecoverAsync(ct);
        await complete(ct);
    }
}
