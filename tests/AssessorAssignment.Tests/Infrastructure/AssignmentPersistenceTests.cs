using AssessorAssignment.Domain.Enums;
using AssessorAssignment.Domain.Models;
using AssessorAssignment.Infrastructure.Persistence;
using AssessorAssignment.Infrastructure.Persistence.Entities;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;
using System.Text.Json;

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

        Assert.Contains(migrations, x => x.EndsWith("_InitialCreate"));
        Assert.Contains(migrations, x => x.EndsWith("_ExternalAssignmentReferences"));
        Assert.Contains(migrations, x => x.EndsWith("_RemoveSourceProjections"));
        await AssertSchemaAsync(context);
        Assert.Empty(pendingMigrations);
        Assert.False(context.Database.HasPendingModelChanges());
        await AssertIntegrityAsync(context);
    }

    [Theory]
    [InlineData("InitialCreate", false)]
    [InlineData("SourceEventInbox", true)]
    public async Task ExternalAssignmentReferences_RebuildPreservesExistingRowsAndIndexes(
        string previousMigration, bool includeHistory)
    {
        using var database = new TestDatabase();
        await using var context = database.CreateContext();
        await context.Database.OpenConnectionAsync();
        await context.Database.MigrateAsync(previousMigration);

        var assignment = await CreateAssignmentAsync(context, true);
        if (includeHistory)
            await AddHistoryAsync(context, assignment, true);

        var rows = await ReadRowsAsync(context);
        var indexes = await ReadIndexesAsync(context);
        var keys = await ReadForeignKeysAsync(context);

        await context.Database.MigrateAsync("ExternalAssignmentReferences");

        Assert.Equal(rows, await ReadRowsAsync(context));
        Assert.Equal(indexes, await ReadIndexesAsync(context));
        var retained = await ReadForeignKeysAsync(context);
        Assert.Contains("AssignmentAuditLogs.AssignmentId -> Assignments.Id RESTRICT", retained);
        Assert.Empty(retained.Except(keys));
        Assert.Equal(new[]
        {
            "AssignmentRevisions.ParticipationId -> Participations.ParticipationId RESTRICT",
            "Assignments.AssessorId -> Assessors.AssessorId RESTRICT",
            "Assignments.ParticipationId -> Participations.ParticipationId RESTRICT",
            "OutboxMessages.ParticipationId -> Participations.ParticipationId RESTRICT"
        }, keys.Except(retained));
        await AssertIntegrityAsync(context);

        Assert.Equal(1, Assert.Single(await context.Database.SqlQueryRaw<int>("SELECT COUNT(*) FROM AssessorQualifications").ToArrayAsync()));
        // All referenced profiles still exist, so the old constraints can be restored.
        await context.Database.MigrateAsync("SourceEventInbox");
        Assert.Equal(rows, await ReadRowsAsync(context));
        Assert.Equal(keys, await ReadForeignKeysAsync(context));
        await AssertIntegrityAsync(context);
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task ExternalAssignmentReferences_DowngradeRejectsUnresolvedIdsWithoutLosingData(bool foreignKeys)
    {
        using var database = new TestDatabase();
        await using var context = database.CreateContext();
        await context.Database.MigrateAsync("ExternalAssignmentReferences");
        var assignment = new Assignment(Guid.NewGuid(), Guid.NewGuid(), "TestUser", DateTimeOffset.UtcNow);
        context.Assignments.Add(assignment);
        await context.SaveChangesAsync();

        await context.Database.OpenConnectionAsync();
        if (!foreignKeys)
            await context.Database.ExecuteSqlRawAsync("PRAGMA foreign_keys = OFF;");

        var error = await Assert.ThrowsAsync<SqliteException>(() => context.Database.MigrateAsync("SourceEventInbox"));

        Assert.Equal(787, error.SqliteExtendedErrorCode);
        Assert.Equal(assignment.Id, (await context.Assignments.AsNoTracking().SingleAsync()).Id);
        Assert.Contains(await context.Database.GetAppliedMigrationsAsync(), id => id.EndsWith("_ExternalAssignmentReferences"));
        await AssertIntegrityAsync(context);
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

        var sqliteException = Assert.IsType<SqliteException>(exception.InnerException);

        Assert.Equal(2067, sqliteException.SqliteExtendedErrorCode);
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

    [Theory]
    [InlineData("InitialCreate", true)]
    [InlineData("SourceEventInbox", true)]
    [InlineData("ExternalAssignmentReferences", true)]
    [InlineData("ExternalAssignmentReferences", false)]
    public async Task Cleanup_preserves_business_rows(string version, bool populated)
    {
        using var database = new TestDatabase();
        await using var db = database.CreateContext();
        await db.Database.MigrateAsync(version);
        var original = await CreateAssignmentAsync(db, populated);
        await AddHistoryAsync(db, original, populated);
        if (version != "InitialCreate")
            await AddEventAsync(db, "Applied");
        var before = await ReadRowsAsync(db);
        var indexes = await ReadIndexesAsync(db);

        await db.Database.MigrateAsync();

        Assert.Equal(before, await ReadRowsAsync(db));
        Assert.Equal(indexes, await ReadIndexesAsync(db));
        await AssertSchemaAsync(db);
        await AssertIntegrityAsync(db);
        await Assert.ThrowsAsync<NotSupportedException>(() => db.Database.MigrateAsync("ExternalAssignmentReferences"));
        Assert.Equal(before, await ReadRowsAsync(db));
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task Cleanup_stops_for_pending_work_or_rolls_back_partial_drop(bool pending)
    {
        using var database = new TestDatabase();
        await using var db = database.CreateContext();
        await db.Database.OpenConnectionAsync();
        await db.Database.MigrateAsync("ExternalAssignmentReferences");
        await CreateAssignmentAsync(db, true);
        await AddEventAsync(db, pending ? "Pending" : "Applied");
        if (!pending)
            await db.Database.ExecuteSqlRawAsync("ALTER TABLE Students RENAME TO UnexpectedName");
        var before = await ReadRowsAsync(db);

        var failure = await Assert.ThrowsAsync<SqliteException>(() => db.Database.MigrateAsync());
        Assert.Contains(pending ? "Resolve_pending" : "Students", failure.Message);
        Assert.Equal(before, await ReadRowsAsync(db));
        Assert.Equal(1, Assert.Single(await db.Database.SqlQueryRaw<int>("SELECT COUNT(*) FROM Participations").ToArrayAsync()));
        Assert.Equal("original", Assert.Single(await db.Database.SqlQueryRaw<string>("SELECT Payload FROM SourceEvents").ToArrayAsync()));
        Assert.Single(await db.Database.GetPendingMigrationsAsync());
        await AssertIntegrityAsync(db);
    }

    private static Task AddEventAsync(AssignmentDbContext db, string outcome) =>
        db.Database.ExecuteSqlInterpolatedAsync($"""
            INSERT INTO SourceEvents VALUES ({Guid.NewGuid()}, 'ParticipationUpserted', {Guid.NewGuid()}, 1, 'original', {outcome}, NULL);
            """);

    private static async Task AssertSchemaAsync(AssignmentDbContext db)
    {
        Assert.Equal(["AssignmentAuditLogs", "AssignmentRevisions", "Assignments", "OutboxMessages"],
            await db.Database.SqlQueryRaw<string>("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT GLOB '__EF*' ORDER BY name").ToArrayAsync());
        Assert.Equal("AssignmentAuditLogs.AssignmentId -> Assignments.Id RESTRICT", Assert.Single(await ReadForeignKeysAsync(db)));
        Assert.True(db.Model.FindEntityType(typeof(AssignmentRevision))!.FindProperty("Revision")!.IsConcurrencyToken);
        Assert.Equal(5, (await ReadIndexesAsync(db)).Length);
    }

    private static async Task<Assignment> CreateAssignmentAsync(AssignmentDbContext context, bool legacy = false)
    {
        var assignment = new Assignment(Guid.NewGuid(), Guid.NewGuid(), "TestUser", DateTimeOffset.UtcNow);
        if (legacy)
        {
            var domain = Guid.NewGuid();
            var student = Guid.NewGuid();
            var assessment = Guid.NewGuid();
            var session = Guid.NewGuid();
            await context.Database.ExecuteSqlInterpolatedAsync($"""
                INSERT INTO EducationalDomains VALUES ({domain}, 'ICT');
                INSERT INTO Students VALUES ({student}, 'S001', 'Test', 'Student');
                INSERT INTO Assessors VALUES ({assignment.AssessorId}, 'E001', 'Test', 'Assessor', 1);
                INSERT INTO Assessments VALUES ({assessment}, {domain}, 'ICT-001', 'Software Engineering');
                INSERT INTO AssessmentSessions VALUES ({session}, {assessment}, 'Scheduled', 'Scheduled', NULL, NULL);
                INSERT INTO Participations VALUES ({assignment.ParticipationId}, {student}, {session}, 'Enrolled', 0);
                INSERT INTO AssessorQualifications VALUES ({assignment.AssessorId}, {assessment}, 1);
                """);
        }

        context.Assignments.Add(assignment);
        await context.SaveChangesAsync();

        return assignment;
    }

    private static async Task AddHistoryAsync(AssignmentDbContext context, Assignment original, bool legacy)
    {
        var changedAt = original.StartedAt.AddHours(1).ToOffset(TimeSpan.FromHours(2));
        original.Terminate("Replacement", "Editor", changedAt);
        var assessor = Guid.NewGuid();
        if (legacy)
            await context.Database.ExecuteSqlInterpolatedAsync($"INSERT INTO Assessors VALUES ({assessor}, 'E002', 'Test', 'Replacement', 1)");
        await context.SaveChangesAsync();

        var replacement = new Assignment(original.ParticipationId, assessor, "Editor", changedAt);
        context.Assignments.Add(replacement);
        context.AssignmentRevisions.Add(new AssignmentRevision { ParticipationId = original.ParticipationId, Revision = 2 });
        foreach (var assignment in new[] { original, replacement })
        {
            context.AssignmentAuditLogs.Add(new AssignmentAuditLog
            {
                AssignmentId = assignment.Id, PerformedBy = assignment.AssignedBy, PerformedAt = assignment.StartedAt,
                Action = assignment == original ? AssignmentAction.Created : AssignmentAction.Replaced,
                Reason = assignment == original ? null : "Replacement"
            });
            context.OutboxMessages.Add(new OutboxMessage
            {
                EventId = Guid.NewGuid(), ParticipationId = assignment.ParticipationId,
                EventType = "AssignmentStateChanged", Payload = JsonSerializer.Serialize(new { assignment.Id }),
                Revision = assignment == original ? 1 : 2, CreatedAt = assignment.StartedAt,
                PublishedAt = assignment == original ? changedAt : null
            });
        }
        await context.SaveChangesAsync();
    }

    private static async Task<string> ReadRowsAsync(AssignmentDbContext context)
    {
        context.ChangeTracker.Clear();
        return JsonSerializer.Serialize(new
        {
            Assignments = await context.Assignments.OrderBy(a => a.Id).ToArrayAsync(),
            Audit = await context.AssignmentAuditLogs.OrderBy(a => a.Id).ToArrayAsync(),
            Revisions = await context.AssignmentRevisions.ToArrayAsync(),
            Outbox = await context.OutboxMessages.OrderBy(m => m.Revision).ToArrayAsync()
        });
    }

    private static Task<string[]> ReadIndexesAsync(AssignmentDbContext context) => context.Database.SqlQueryRaw<string>("""
        SELECT sql FROM sqlite_schema WHERE type = 'index' AND sql IS NOT NULL AND tbl_name IN
            ('Assignments', 'AssignmentAuditLogs', 'OutboxMessages', 'AssignmentRevisions')
        ORDER BY name
        """).ToArrayAsync();

    private static Task<string[]> ReadForeignKeysAsync(AssignmentDbContext context) => context.Database.SqlQueryRaw<string>("""
        SELECT m.name || '.' || f."from" || ' -> ' || f."table" || '.' || f."to" || ' ' || f.on_delete
        FROM sqlite_schema m, pragma_foreign_key_list(m.name) f
        WHERE m.type = 'table' ORDER BY 1
        """).ToArrayAsync();

    private static async Task AssertIntegrityAsync(AssignmentDbContext context)
    {
        Assert.Equal(1, Assert.Single(await context.Database.SqlQueryRaw<int>("PRAGMA foreign_keys").ToArrayAsync()));
        Assert.Equal("ok", Assert.Single(await context.Database.SqlQueryRaw<string>("PRAGMA integrity_check").ToArrayAsync()));
        Assert.Empty(await context.Database.SqlQueryRaw<string>("""SELECT "table" FROM pragma_foreign_key_check""").ToArrayAsync());
        Assert.Empty(await context.Database.SqlQueryRaw<string>("SELECT name FROM sqlite_schema WHERE name LIKE 'ef_temp_%'").ToArrayAsync());
    }
}
