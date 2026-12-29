using AssessorAssignment.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;
using MySqlConnector;

namespace AssessorAssignment.Tests.Infrastructure;

public class AssignmentSchemaTests
{
    [Fact]
    public async Task Empty_schema_is_initialized_and_current_schema_is_unchanged()
    {
        using var database = new TestDatabase();
        await using var db = database.CreateContext();
        var connection = db.Database.GetConnectionString()!;
        var cancellation = CancellationToken.None;

        Assert.Equal((0, 3), await AssignmentSchema.RunAsync(connection, migrate: false, cancellation));
        Assert.Equal((3, 0), await AssignmentSchema.RunAsync(connection, migrate: true, cancellation));
        var history = await db.Database.GetAppliedMigrationsAsync(cancellation);
        Assert.Equal((3, 0), await AssignmentSchema.RunAsync(connection, migrate: true, cancellation));
        Assert.Equal(history, await db.Database.GetAppliedMigrationsAsync(cancellation));
    }

    [Fact]
    public async Task Upgrade_preserves_data_and_refuses_partial_schema_until_repaired()
    {
        using var database = new TestDatabase();
        await using var db = database.CreateContext();
        var cancellation = CancellationToken.None;
        var connection = db.Database.GetConnectionString()!;
        await db.Database.MigrateAsync("20261223003424_InitialMariaDb", cancellation);
        await db.Database.ExecuteSqlRawAsync("""
            INSERT INTO OutboxMessages
                (EventId, ParticipationId, Revision, EventType, Payload, CreatedAt, RetryCount)
            VALUES (UUID(), UUID(), 1, 'AssignmentStateChanged', 'before upgrade', 1, 0)
            """, cancellation);
        var history = (await db.Database.GetAppliedMigrationsAsync(cancellation)).ToArray();
        Assert.Equal((1, 2), await AssignmentSchema.RunAsync(connection, migrate: false, cancellation));

        // MariaDB can commit this preparatory DDL before the next migration step fails.
        await db.Database.ExecuteSqlRawAsync("ALTER TABLE OutboxMessages DROP INDEX IX_OutboxMessages_PublishedAt", cancellation);
        await Assert.ThrowsAsync<AssignmentSchemaException>(() => AssignmentSchema.RunAsync(connection, migrate: true, cancellation));
        Assert.Equal(history, await db.Database.GetAppliedMigrationsAsync(cancellation));

        await db.Database.ExecuteSqlRawAsync("CREATE INDEX IX_OutboxMessages_PublishedAt ON OutboxMessages (PublishedAt)", cancellation);
        Assert.Equal((3, 0), await AssignmentSchema.RunAsync(connection, migrate: true, cancellation));
        var after = await db.Database.GetAppliedMigrationsAsync(cancellation);
        Assert.Equal(history, after.Take(history.Length));
        Assert.Equal("before upgrade", (await db.OutboxMessages.SingleAsync(cancellation)).Payload);
    }

    [Fact]
    public void Required_tls_defaults_to_hostname_verification_and_rejects_weaker_modes()
    {
        const string connection = "Server=db.example.test;Database=assignments;User ID=assignment_app";
        const string key = "ConnectionStrings:DefaultConnection";
        var validated = AssignmentDatabase.ValidateConnectionString(connection, key, requireTls: true);
        Assert.Equal(MySqlSslMode.VerifyFull, new MySqlConnectionStringBuilder(validated).SslMode);
        Assert.Throws<InvalidOperationException>(() => AssignmentDatabase.ValidateConnectionString(
            $"{connection};SslMode=VerifyCA", key, requireTls: true));
        Assert.Throws<InvalidOperationException>(() => AssignmentDatabase.ValidateConnectionString(
            $"{connection};DeferCertificateValidation=true", key, requireTls: true));
    }
}
