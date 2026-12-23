namespace AssessorAssignment.Infrastructure.Assignments;

// Coalesce wake-ups. The database remains authoritative if a writer stops mid-batch.
public sealed class OutboxSignal : IDisposable
{
    private readonly SemaphoreSlim pending = new(0, 1);
    private readonly Lock sync = new();

    public void Notify()
    {
        lock (sync)
        {
            if (pending.CurrentCount == 0) pending.Release();
        }
    }

    public Task WaitAsync(CancellationToken token) => pending.WaitAsync(TimeSpan.FromSeconds(2), token);

    public void Dispose() => pending.Dispose();
}
