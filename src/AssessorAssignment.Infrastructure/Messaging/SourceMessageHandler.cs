namespace AssessorAssignment.Infrastructure.Messaging;

public abstract class SourceMessageHandler(SourceEventProcessor processor, Func<string, IncomingSourceEvent> parse)
{
    public Task RecoverAsync(CancellationToken ct) => processor.RecoverAsync(ct);

    public Task HandleAsync(string json, Func<CancellationToken, Task> complete,
        Func<string, CancellationToken, Task> deadLetter, CancellationToken ct) =>
        processor.HandleAsync(json, parse, complete, deadLetter, ct);
}
