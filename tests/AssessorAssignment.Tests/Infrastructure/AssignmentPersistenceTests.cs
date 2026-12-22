using AssessorAssignment.Contracts.Enums;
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

        var assignment = await CreateAssignmentAsync(context);
        if (includeHistory)
            await AddHistoryAsync(context, assignment);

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

    private static async Task<Assignment> CreateAssignmentAsync(AssignmentDbContext context)
    {
        var domain = new EducationalDomain
        {
            DomainId = Guid.NewGuid(),
            Name = "ICT"
        };

        var student = new Student
        {
            StudentId = Guid.NewGuid(),
            StudentNumber = "S001",
            FirstName = "Test",
            LastName = "Student"
        };

        var assessor = new Assessor
        {
            AssessorId = Guid.NewGuid(),
            EmployeeNumber = "E001",
            FirstName = "Test",
            LastName = "Assessor",
            IsCertified = true
        };

        var assessment = new Assessment
        {
            AssessmentId = Guid.NewGuid(),
            DomainId = domain.DomainId,
            Code = "ICT-001",
            Name = "Software Engineering"
        };

        var session = new AssessmentSession
        {
            SessionId = Guid.NewGuid(),
            AssessmentId = assessment.AssessmentId,
            Type = AssessmentType.Scheduled,
            Status = AssessmentSessionStatus.Scheduled,
            StartsAt = DateTimeOffset.UtcNow.AddDays(1)
        };

        var participation = new Participation
        {
            ParticipationId = Guid.NewGuid(),
            StudentId = student.StudentId,
            SessionId = session.SessionId,
            Status = EnrollmentStatus.Enrolled
        };

        var qualification = new AssessorQualification
        {
            AssessorId = assessor.AssessorId,
            AssessmentId = assessment.AssessmentId,
            IsQualified = true
        };

        var assignment = new Assignment(participation.ParticipationId, assessor.AssessorId, "TestUser", DateTimeOffset.UtcNow);

        // A database at either pre-cutover migration still enforces the external keys.
        context.AddRange(domain, student, assessor, assessment, session, participation, qualification);
        await context.SaveChangesAsync();

        context.Assignments.Add(assignment);
        await context.SaveChangesAsync();

        return assignment;
    }

    private static async Task AddHistoryAsync(AssignmentDbContext context, Assignment original)
    {
        var changedAt = original.StartedAt.AddHours(1).ToOffset(TimeSpan.FromHours(2));
        original.Terminate("Replacement", "Editor", changedAt);
        var assessor = new Assessor
        {
            AssessorId = Guid.NewGuid(), EmployeeNumber = "E002", FirstName = "Test",
            LastName = "Replacement", IsCertified = true
        };
        context.Assessors.Add(assessor);
        await context.SaveChangesAsync();

        var replacement = new Assignment(original.ParticipationId, assessor.AssessorId, "Editor", changedAt);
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
            Domains = await context.EducationalDomains.SingleAsync(),
            Students = await context.Students.SingleAsync(),
            Assessors = await context.Assessors.OrderBy(a => a.AssessorId).ToArrayAsync(),
            Assessments = await context.Assessments.SingleAsync(),
            Sessions = await context.AssessmentSessions.SingleAsync(),
            Participations = await context.Participations.SingleAsync(),
            Qualifications = await context.AssessorQualifications.SingleAsync(),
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
