using AssessorAssignment.Contracts.Enums;
using AssessorAssignment.Domain.Models;
using AssessorAssignment.Infrastructure.Persistence;
using AssessorAssignment.Infrastructure.Persistence.Entities;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;

namespace AssessorAssignment.Tests.Infrastructure;

public class AssignmentPersistenceTests
{
    [Fact]
    public async Task Migrate_EmptyDatabase_AppliesInitialMigration()
    {
        using var database = new TestDatabase();
        await using var context = database.CreateContext();

        await context.Database.MigrateAsync();

        var migrations = await context.Database.GetAppliedMigrationsAsync();
        var pendingMigrations = await context.Database.GetPendingMigrationsAsync();

        Assert.Contains(migrations, x => x.EndsWith("_InitialCreate"));
        Assert.Empty(pendingMigrations);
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

        context.AddRange(domain, student, assessor, assessment, session, participation, qualification, assignment);

        await context.SaveChangesAsync();

        return assignment;
    }
}