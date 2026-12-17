using AssessorAssignment.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;

namespace AssessorAssignment.Tests.Infrastructure;

public sealed class TestDatabase : IDisposable
{
    private readonly string _databasePath = Path.Combine(Path.GetTempPath(), $"{Guid.NewGuid()}.db");

    public AssignmentDbContext CreateContext()
    {
        var options = new DbContextOptionsBuilder<AssignmentDbContext>()
            .UseSqlite($"Data Source={_databasePath};Foreign Keys=True;Pooling=False")
            .Options;

        return new AssignmentDbContext(options);
    }

    public void Dispose()
    {
        if (File.Exists(_databasePath))
            File.Delete(_databasePath);
    }
}