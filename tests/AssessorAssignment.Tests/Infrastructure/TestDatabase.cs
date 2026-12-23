using AssessorAssignment.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using MySqlConnector;

namespace AssessorAssignment.Tests.Infrastructure;

public sealed class TestDatabase : IDisposable
{
    private readonly string name = $"poc_test_{Guid.NewGuid():N}";
    private readonly MySqlConnectionStringBuilder settings = new()
    {
        Server = "127.0.0.1",
        Port = uint.Parse(Environment.GetEnvironmentVariable("ASSIGNMENT_TEST_PORT") ?? "3316"),
        UserID = "assignment_test",
        Password = Environment.GetEnvironmentVariable("ASSIGNMENT_TEST_PASSWORD")
            ?? throw new InvalidOperationException("Run setup.ps1 or configure the MariaDB test service."),
        // Each test has a unique connection string. Also expire the provider's
        // short-lived migration pools instead of retaining one per schema.
        ConnectionIdleTimeout = 5,
        GuidFormat = MySqlGuidFormat.Char36
    };

    public TestDatabase()
    {
        Execute($"CREATE DATABASE `{name}` CHARACTER SET utf8mb4");
        settings.Database = name;
    }

    private void Execute(string sql)
    {
        using var connection = new MySqlConnection(settings.ConnectionString);
        connection.Open();
        using var command = new MySqlCommand(sql, connection);
        command.ExecuteNonQuery();
    }

    public AssignmentDbContext CreateContext(params IInterceptor[] interceptors)
    {
        var builder = new DbContextOptionsBuilder<AssignmentDbContext>();
        builder.UseAssignmentDatabase(settings.ConnectionString);
        builder.AddInterceptors(interceptors);
        return new AssignmentDbContext(builder.Options);
    }

    public void Dispose()
    {
        using var context = CreateContext();
        MySqlConnection.ClearPool((MySqlConnection)context.Database.GetDbConnection());
        settings.Database = "";
        Execute($"DROP DATABASE `{name}`");
    }
}
