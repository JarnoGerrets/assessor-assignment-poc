using AssessorAssignment.Domain.Models;
using AssessorAssignment.Infrastructure.Persistence;
using AssessorAssignment.Infrastructure.Persistence.Entities;
using MySqlConnector;
using Microsoft.EntityFrameworkCore;

namespace AssessorAssignment.Tests.Infrastructure;

public class AssignmentPersistenceTests
{
    [Fact]
    public async Task Migrate_EmptyDatabase_AppliesAllMigrations()
    {
        using var database = new TestDatabase();
        await using var context = database.CreateContext();

        await context.Database.MigrateAsync();

        var migrations = await context.Database.GetAppliedMigrationsAsync();
        var pendingMigrations = await context.Database.GetPendingMigrationsAsync();

        Assert.Collection(migrations,
            first => Assert.EndsWith("_InitialMariaDb", first),
            second => Assert.EndsWith("_ScheduleOutboxRetries", second),
            third => Assert.EndsWith("_RecordAssignmentFeedback", third));
        Assert.Empty(pendingMigrations);
        Assert.False(context.Database.HasPendingModelChanges());
        Assert.True(context.Model.FindEntityType(typeof(AssignmentRevision))!.FindProperty("Revision")!.IsConcurrencyToken);
        var tables = await context.Database.SqlQueryRaw<string>("""
            SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE()
            AND ENGINE = 'InnoDB' AND LEFT(TABLE_NAME, 2) <> '__' ORDER BY TABLE_NAME
            """).ToArrayAsync();
        Assert.Equal(["AssignmentAuditLogs", "AssignmentRevisions", "Assignments", "FeedbackReceipts", "OutboxMessages"], tables);
        Assert.Equal("RESTRICT", Assert.Single(await context.Database.SqlQueryRaw<string>("""
            SELECT DELETE_RULE FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA=DATABASE()
            AND TABLE_NAME='AssignmentAuditLogs' AND REFERENCED_TABLE_NAME='Assignments'
            """).ToArrayAsync()));
    }

    [Fact]
    public async Task Schedule_migration_preserves_preexisting_pending_and_published_rows()
    {
        using var database = new TestDatabase();
        await using var db = database.CreateContext();
        await db.Database.MigrateAsync("20261223003424_InitialMariaDb");
        await db.Database.ExecuteSqlRawAsync("""
            INSERT INTO OutboxMessages
                (EventId, ParticipationId, Revision, EventType, Payload, CreatedAt, PublishedAt, RetryCount, LastError)
            VALUES
                (UUID(), UUID(), 1, 'AssignmentStateChanged', 'old', 1, 2, 0, NULL),
                (UUID(), UUID(), 1, 'AssignmentStateChanged', 'pending', 3, NULL, 2, 'timeout')
            """);
        await db.Database.MigrateAsync();
        var existing = await db.OutboxMessages.OrderBy(x => x.CreatedAt).ToArrayAsync();
        Assert.All(existing, row => Assert.Null(row.NextAttemptAt));
        Assert.Equal(2, existing[0].PublishedAt!.Value.UtcTicks);
        Assert.Null(existing[1].PublishedAt);
        Assert.Equal("pending", existing[1].Payload);
        Assert.Equal("timeout", existing[1].LastError);
        Assert.Equal(2, existing[1].RetryCount);
    }

    [Fact]
    public async Task Migrate_ExistingDatabase_PreservesAssignments()
    {
        using var database = new TestDatabase();

        Guid assignmentId;

        await using (var context = database.CreateContext())
        {
            await context.Database.MigrateAsync();

            var assignment = await CreateAssignmentAsync(context);
            assignmentId = assignment.Id;
        }

        await using var newContext = database.CreateContext();

        await newContext.Database.MigrateAsync();

        var storedAssignment = await newContext.Assignments.SingleAsync();

        Assert.Equal(assignmentId, storedAssignment.Id);
        Assert.True(storedAssignment.IsActive);
    }

    [Fact]
    public async Task SaveChanges_DuplicateActiveAssignment_ThrowsException()
    {
        using var database = new TestDatabase();
        await using var context = database.CreateContext();

        await context.Database.MigrateAsync();

        var original = await CreateAssignmentAsync(context);

        var duplicate = new Assignment(original.ParticipationId, original.AssessorId, "TestUser", DateTimeOffset.UtcNow);

        context.Assignments.Add(duplicate);

        var exception = await Assert.ThrowsAsync<DbUpdateException>(() => context.SaveChangesAsync());

        Assert.Equal(1062, Assert.IsType<MySqlException>(exception.InnerException).Number);
    }

    [Fact]
    public async Task SaveChanges_AfterTermination_AllowsNewAssignment()
    {
        using var database = new TestDatabase();
        await using var context = database.CreateContext();

        await context.Database.MigrateAsync();

        var original = await CreateAssignmentAsync(context);
        var replacementTime = DateTimeOffset.UtcNow;

        original.Terminate("Correction", "TestUser", replacementTime);

        await context.SaveChangesAsync();

        var replacement = new Assignment(original.ParticipationId, original.AssessorId, "TestUser", replacementTime);

        context.Assignments.Add(replacement);

        await context.SaveChangesAsync();

        context.ChangeTracker.Clear();

        var assignments = await context.Assignments.ToListAsync();

        Assert.Equal(2, assignments.Count);
        Assert.Single(assignments, x => x.IsActive);
        Assert.Single(assignments, x => !x.IsActive);
    }

    [Fact]
    public async Task Concurrent_database_inserts_without_writer_cannot_bypass_unique_key()
    {
        using var database = new TestDatabase();
        await using var first = database.CreateContext();
        await using var second = database.CreateContext();
        await first.Database.MigrateAsync();
        await using var transaction = await first.Database.BeginTransactionAsync();
        var original = await CreateAssignmentAsync(first);
        await using var competitor = await second.Database.BeginTransactionAsync();
        second.Assignments.Add(new Assignment(original.ParticipationId, Guid.NewGuid(), "Test", DateTimeOffset.UtcNow));
        var pending = second.SaveChangesAsync();
        Assert.False(pending.IsCompleted);
        await transaction.CommitAsync();
        var failure = await Assert.ThrowsAsync<DbUpdateException>(() => pending);
        Assert.Equal(1062, Assert.IsType<MySqlException>(failure.InnerException).Number);
        await competitor.RollbackAsync();
        Assert.Equal(original.Id, (await first.Assignments.AsNoTracking().SingleAsync()).Id);
    }

    private static async Task<Assignment> CreateAssignmentAsync(AssignmentDbContext context)
    {
        var assignment = new Assignment(Guid.NewGuid(), Guid.NewGuid(), "TestUser", DateTimeOffset.UtcNow);
        context.Assignments.Add(assignment);
        await context.SaveChangesAsync();
        return assignment;
    }
}
