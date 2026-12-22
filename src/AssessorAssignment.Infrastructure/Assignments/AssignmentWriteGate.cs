namespace AssessorAssignment.Infrastructure.Assignments;

// Single API instance. An event arriving during bulk preparation must see all committed rows.
public sealed class AssignmentWriteGate : IDisposable
{
    private readonly SemaphoreSlim semaphore = new(1, 1);

    internal async Task<IDisposable> EnterAsync(CancellationToken ct)
    {
        await semaphore.WaitAsync(ct);
        return new Release(semaphore);
    }

    private sealed class Release(SemaphoreSlim semaphore) : IDisposable
    {
        public void Dispose() => semaphore.Release();
    }

    public void Dispose() => semaphore.Dispose();
}
