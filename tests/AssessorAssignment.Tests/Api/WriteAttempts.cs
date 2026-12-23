using System.Data.Common;
using AssessorAssignment.Infrastructure.Assignments;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Microsoft.Extensions.Logging;
using MySqlConnector;

namespace AssessorAssignment.Tests.Api;

internal sealed class WriteAttempts : DbCommandInterceptor, ILogger<AssignmentWriter>
{
    private int attempts, deadlocks, timeouts;
    public int Attempts => attempts;
    public int Deadlocks => deadlocks;
    public int Timeouts => timeouts;

    public override ValueTask<InterceptionResult<int>> NonQueryExecutingAsync(DbCommand command,
        CommandEventData eventData, InterceptionResult<int> result, CancellationToken token = default)
    {
        if (command.CommandText.Contains("INSERT INTO AssignmentRevisions"))
            Interlocked.Increment(ref attempts);
        return ValueTask.FromResult(result);
    }

    public bool IsEnabled(LogLevel level) => true;
    public IDisposable? BeginScope<TState>(TState state) where TState : notnull => null;
    public void Log<TState>(LogLevel level, EventId eventId, TState state, Exception? exception,
        Func<TState, Exception?, string> formatter)
    {
        if (exception?.GetBaseException() is MySqlException { Number: 1213 }) Interlocked.Increment(ref deadlocks);
        if (exception?.GetBaseException() is MySqlException { Number: 1205 }) Interlocked.Increment(ref timeouts);
    }
}
