namespace AssessorAssignment.Infrastructure.Messaging;

// One singleton for both listeners in this single-instance PoC. Hold across processing
// and recovery so separate DbContexts cannot race SQLite writes or pending scans.
public sealed class SourceEventProcessingGate : IDisposable
{
    internal SemaphoreSlim Semaphore { get; } = new(1, 1);
    public void Dispose() => Semaphore.Dispose();
}
