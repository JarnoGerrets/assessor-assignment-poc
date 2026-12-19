using System.Text.Json.Nodes;
using AssessorAssignment.Contracts.Common;
using AssessorAssignment.Contracts.Enums;
using AssessorAssignment.Contracts.Incoming;
using AssessorAssignment.Domain.Models;
using AssessorAssignment.Infrastructure.Messaging;
using AssessorAssignment.Infrastructure.Extensions;
using AssessorAssignment.Infrastructure.Persistence;
using AssessorAssignment.Infrastructure.Persistence.Entities;
using AssessorAssignment.Tests.Infrastructure;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using SimulationData;

namespace AssessorAssignment.Tests.Import;

public sealed class StudentTests : IAsyncLifetime
{
    private readonly TestDatabase database = new();
    private readonly SourceEventProcessingGate gate = new();
    public async Task InitializeAsync()
    {
        await using var db = database.CreateContext();
        await db.Database.MigrateAsync();
    }
    public Task DisposeAsync() { database.Dispose(); gate.Dispose(); return Task.CompletedTask; }

    private async Task Deliver(string json, bool invalid = false)
    {
        await using var db = database.CreateContext();
        var completed = false;
        var rejected = false;
        await Handler(db).HandleAsync(json,
            _ => { completed = true; return Task.CompletedTask; },
            (reason, _) => { Assert.NotEmpty(reason); rejected = true; return Task.CompletedTask; }, default);
        Assert.Equal(!invalid, completed);
        Assert.Equal(invalid, rejected);
    }

    private StudentMessageHandler Handler(AssignmentDbContext db) => new(SourceMessageTestHelper.Processor(db, gate));
    private static string Fixture<T>(T data) => EventJson.Serialize(StudentFixtureEvents.Create(data));
    private static string Mutation<T>(T data, int days = 1) => EventJson.Serialize(new EventEnvelope<T>(
        Guid.NewGuid(), typeof(T).Name, 1, StudentFixtureEvents.OccurredAt.AddDays(days), "StudentPublisher", data));

    private static IEnumerable<string> Dataset() =>
        DomainData.All.Select(Fixture).Concat(StudentData.All.Select(Fixture))
            .Concat(AssessmentData.All.Select(Fixture)).Concat(AssessmentSessionData.All.Select(Fixture))
            .Concat(ParticipationData.All.Select(Fixture));

    [Fact]
    public async Task Full_dataset_twice_has_expected_counts_and_preserves_newer_mutation()
    {
        var fixture = Dataset().ToArray();
        Assert.Equal(fixture, Dataset().ToArray());
        Assert.Equal(900, fixture.Length);
        foreach (var json in fixture) await Deliver(json);
        foreach (var json in fixture) await Deliver(json);
        await using (var db = database.CreateContext())
        {
            Assert.Equal(5, await db.EducationalDomains.CountAsync());
            Assert.Equal(250, await db.Students.CountAsync());
            Assert.Equal(15, await db.Assessments.CountAsync());
            Assert.Equal(30, await db.AssessmentSessions.CountAsync());
            Assert.Equal(600, await db.Participations.CountAsync());
            Assert.Equal(570, await db.Participations.CountAsync(x => x.Status == EnrollmentStatus.Enrolled));
            Assert.Equal(30, await db.Participations.CountAsync(x => x.Status == EnrollmentStatus.Withdrawn));
            Assert.Equal(45, await db.Participations.CountAsync(x => x.IsResit));
            Assert.Equal(900, await db.SourceEvents.CountAsync());
            Assert.Equal(900, await db.SourceEventPositions.CountAsync());
            Assert.False(await db.SourceEvents.AnyAsync(x => x.Outcome == "Pending"));
            foreach (var resit in await db.Participations.Where(x => x.IsResit).ToListAsync())
                Assert.True(await db.Participations.AnyAsync(x => x.StudentId == resit.StudentId && !x.IsResit && x.ParticipationId != resit.ParticipationId));
        }
        var student = StudentData.All[0];
        await Deliver(Mutation(student with { FirstName = "New name" }, 2));
        foreach (var json in fixture) await Deliver(json);
        await Deliver(Mutation(student with { FirstName = "Older name" }));
        await using var verify = database.CreateContext();
        Assert.Equal("New name", (await verify.Students.FindAsync(student.StudentId))!.FirstName);
        Assert.Equal(1, await verify.SourceEvents.CountAsync(x => x.Outcome == "Stale"));
    }

    [Fact]
    public async Task All_five_types_accept_newer_updates_and_preserve_assignment()
    {
        foreach (var json in Dataset()) await Deliver(json);
        Guid assignmentId;
        await using (var db = database.CreateContext())
        {
            var assessor = new Assessor { AssessorId = Guid.NewGuid(), EmployeeNumber = "A1", FirstName = "A", LastName = "B" };
            db.Assessors.Add(assessor);
            var assignment = new Assignment(ParticipationData.All[0].ParticipationId, assessor.AssessorId, "test", DateTimeOffset.UtcNow);
            db.Assignments.Add(assignment);
            assignmentId = assignment.Id;
            await db.SaveChangesAsync();
        }
        await Deliver(Mutation(DomainData.All[0] with { Name = "Changed domain" }));
        await Deliver(Mutation(StudentData.All[0] with { LastName = "Changed student" }));
        await Deliver(Mutation(AssessmentData.All[0] with { Name = "Changed assessment" }));
        await Deliver(Mutation(AssessmentSessionData.All[0] with { Status = AssessmentSessionStatus.Cancelled }));
        await Deliver(Mutation(ParticipationData.All[0] with { Status = EnrollmentStatus.Withdrawn }));
        await using var verify = database.CreateContext();
        Assert.Equal("Changed domain", (await verify.EducationalDomains.FindAsync(DomainData.All[0].DomainId))!.Name);
        Assert.Equal("Changed student", (await verify.Students.FindAsync(StudentData.All[0].StudentId))!.LastName);
        Assert.Equal("Changed assessment", (await verify.Assessments.FindAsync(AssessmentData.All[0].AssessmentId))!.Name);
        Assert.Equal(AssessmentSessionStatus.Cancelled, (await verify.AssessmentSessions.FindAsync(AssessmentSessionData.All[0].SessionId))!.Status);
        Assert.Equal(EnrollmentStatus.Withdrawn, (await verify.Participations.FindAsync(ParticipationData.All[0].ParticipationId))!.Status);
        Assert.True((await verify.Assignments.FindAsync(assignmentId))!.IsActive); // #41 intentionally absent
        Assert.Equal(5, await verify.SourceEvents.CountAsync(x => x.OccurredAtTicks > StudentFixtureEvents.OccurredAt.UtcTicks && x.Outcome == "Applied"));
    }

    [Fact]
    public async Task Missing_dependency_chain_and_duplicate_pending_delivery_resolve()
    {
        var participation = ParticipationData.All[0];
        var session = AssessmentSessionData.All.Single(x => x.SessionId == participation.SessionId);
        var assessment = AssessmentData.All.Single(x => x.AssessmentId == session.AssessmentId);
        await Deliver(Fixture(participation));
        await Deliver(Fixture(participation));
        await Deliver(Fixture(session));
        await Deliver(Fixture(assessment));
        await using (var db = database.CreateContext())
        {
            Assert.Equal(3, await db.SourceEvents.CountAsync(x => x.Outcome == "Pending"));
            Assert.All(await db.SourceEvents.ToListAsync(), x => Assert.StartsWith("Missing", x.Reason));
            Assert.Empty(await db.Participations.ToListAsync());
        }
        await Deliver(Fixture(StudentData.All.Single(x => x.StudentId == participation.StudentId)));
        await Deliver(Fixture(DomainData.All.Single(x => x.DomainId == assessment.DomainId)));
        await using var verify = database.CreateContext();
        Assert.Single(await verify.Participations.ToListAsync());
        Assert.Equal(5, await verify.SourceEvents.CountAsync(x => x.Outcome == "Applied"));
    }

    [Fact]
    public async Task Restart_recovers_pending_events_without_broker_redelivery()
    {
        await Deliver(Fixture(AssessmentData.All[0]));
        // Simulates a committed parent followed by process death before pending recovery.
        await using (var db = database.CreateContext())
        {
            var projection = new StudentProjection(db);
            await new SourceEventStore(db).ProcessAsync(StudentProjection.Parse(Fixture(DomainData.All[0])), projection.ApplyAsync, default);
        }
        await using var restarted = database.CreateContext();
        await Handler(restarted).RecoverAsync(default);
        Assert.Single(await restarted.Assessments.ToListAsync());
        Assert.False(await restarted.SourceEvents.AnyAsync(x => x.Outcome == "Pending"));
    }

    [Fact]
    public async Task Pending_order_is_rechecked_after_newer_state_was_applied()
    {
        var assessment = AssessmentData.All[0];
        await Deliver(Fixture(assessment));
        var otherDomain = DomainData.All[1];
        await Deliver(Fixture(otherDomain));
        await Deliver(Mutation(assessment with { DomainId = otherDomain.DomainId, Name = "New" }));
        await Deliver(Fixture(DomainData.All[0]));
        await using var verify = database.CreateContext();
        Assert.Equal("New", (await verify.Assessments.SingleAsync()).Name);
        Assert.Equal("Stale", (await verify.SourceEvents.FindAsync(StudentFixtureEvents.Create(assessment).EventId))!.Outcome);
    }

    [Fact]
    public async Task Equal_timestamp_conflicts_are_durable_and_never_overwrite_state()
    {
        var student = StudentData.All[0];
        await Deliver(Fixture(student));
        var conflicting = Mutation(student with { FirstName = "Conflict" }, 0);
        await Deliver(conflicting, invalid: true);
        await Deliver(conflicting, invalid: true);
        await using var verify = database.CreateContext();
        Assert.Equal(student.FirstName, (await verify.Students.SingleAsync()).FirstName);
        Assert.Single(await verify.SourceEvents.Where(x => x.Outcome == "Conflict").ToListAsync());
    }

    [Fact]
    public async Task Event_id_reuse_with_changed_payload_is_rejected()
    {
        var student = StudentData.All[0];
        await Deliver(Fixture(student));
        await Deliver(Fixture(student with { FirstName = "Tampered" }), invalid: true);
        await using var verify = database.CreateContext();
        Assert.Equal(student.FirstName, (await verify.Students.SingleAsync()).FirstName);
        Assert.Single(await verify.SourceEvents.ToListAsync());
    }

    [Theory]
    [InlineData("json")]
    [InlineData("schemaVersion")]
    [InlineData("eventType")]
    [InlineData("eventId")]
    [InlineData("occurredAt")]
    [InlineData("source")]
    [InlineData("data")]
    [InlineData("studentId")]
    [InlineData("firstName")]
    [InlineData("envelope")]
    public async Task Invalid_message_is_dead_lettered_and_next_valid_message_runs(string field)
    {
        var root = JsonNode.Parse(Fixture(StudentData.All[0]))!.AsObject();
        switch (field)
        {
            case "schemaVersion": root[field] = 2; break;
            case "eventType": root[field] = "Unknown"; break;
            case "eventId": root[field] = Guid.Empty; break;
            case "occurredAt": root.Remove(field); break;
            case "source": root[field] = ""; break;
            case "data": root[field] = null; break;
            case "studentId": root["data"]![field] = Guid.Empty; break;
            case "firstName": root["data"]![field] = " "; break;
        }
        var json = field switch { "json" => "{broken", "envelope" => "null", _ => root.ToJsonString() };
        await Deliver(json, invalid: true);
        await Deliver(Fixture(StudentData.All[0]));
        await using var verify = database.CreateContext();
        Assert.Single(await verify.Students.ToListAsync());
    }

    [Theory]
    [InlineData("status", "invalid")]
    [InlineData("status", "99")]
    [InlineData("status", null)]
    [InlineData("type", null)]
    public async Task Invalid_or_missing_session_enum_is_rejected(string field, string? value)
    {
        var root = JsonNode.Parse(Fixture(AssessmentSessionData.All[0]))!;
        if (value is null) root["data"]!.AsObject().Remove(field);
        else root["data"]![field] = value == "99" ? JsonValue.Create(99) : JsonValue.Create(value);
        await Deliver(root.ToJsonString(), invalid: true);
    }

    [Fact]
    public async Task Duplicate_student_number_is_permanent_validation_error()
    {
        await Deliver(Fixture(StudentData.All[0]));
        await Deliver(Mutation(StudentData.All[0] with { StudentId = Guid.NewGuid() }), invalid: true);
        await using var verify = database.CreateContext();
        Assert.Single(await verify.Students.ToListAsync());
        Assert.Single(await verify.SourceEvents.Where(x => x.Outcome == "Invalid").ToListAsync());
    }

    [Fact]
    public async Task Metadata_write_failure_rolls_back_source_and_never_acknowledges()
    {
        await using (var db = database.CreateContext())
        {
            await db.Database.ExecuteSqlRawAsync("CREATE TRIGGER FailInbox BEFORE INSERT ON SourceEvents BEGIN SELECT RAISE(ABORT, 'test failure'); END;");
            var acknowledged = false;
            await Assert.ThrowsAsync<DbUpdateException>(() => Handler(db).HandleAsync(Fixture(StudentData.All[0]),
                _ => { acknowledged = true; return Task.CompletedTask; },
                (_, _) => { acknowledged = true; return Task.CompletedTask; }, default));
            Assert.False(acknowledged);
        }
        await using var verify = database.CreateContext();
        Assert.Empty(await verify.Students.ToListAsync());
        Assert.Empty(await verify.SourceEvents.ToListAsync());
        Assert.Empty(await verify.SourceEventPositions.ToListAsync());
    }

    [Fact]
    public async Task Ack_failure_after_commit_and_redelivery_do_not_duplicate()
    {
        var json = Fixture(StudentData.All[0]);
        await using (var db = database.CreateContext())
        {
            await Assert.ThrowsAsync<IOException>(() => Handler(db).HandleAsync(json,
                _ => throw new IOException("Simulated connection loss"), (_, _) => throw new Exception("Unexpected rejection"), default));
        }
        await Deliver(json);
        await using var verify = database.CreateContext();
        Assert.Single(await verify.Students.ToListAsync());
        Assert.Single(await verify.SourceEvents.ToListAsync());
    }

    [Fact]
    public async Task Additive_migration_preserves_existing_source_record()
    {
        using var originalDatabase = new TestDatabase();
        await using var db = originalDatabase.CreateContext();
        await db.GetService<IMigrator>().MigrateAsync("20261217143338_InitialCreate");
        db.Students.Add(new Student { StudentId = Guid.NewGuid(), StudentNumber = "old", FirstName = "Existing", LastName = "Student" });
        await db.SaveChangesAsync();
        await db.Database.MigrateAsync();
        Assert.Single(await db.Students.ToListAsync());
        Assert.Empty(await db.SourceEvents.ToListAsync());
        Assert.False(db.Database.HasPendingModelChanges());
    }

    [Fact]
    public async Task Cancellation_does_not_acknowledge()
    {
        await using var db = database.CreateContext();
        using var cancellation = new CancellationTokenSource();
        cancellation.Cancel();
        var settled = false;
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => Handler(db).HandleAsync(Fixture(StudentData.All[0]),
            _ => { settled = true; return Task.CompletedTask; }, (_, _) => { settled = true; return Task.CompletedTask; }, cancellation.Token));
        Assert.False(settled);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task Listener_refuses_uninitialised_or_outdated_database(bool initialMigrationOnly)
    {
        using var uninitialised = new TestDatabase();
        await using var db = uninitialised.CreateContext();
        if (initialMigrationOnly)
            await db.GetService<IMigrator>().MigrateAsync("20261217143338_InitialCreate");
        var services = new ServiceCollection();
        services.AddLogging();
        services.AddInfrastructure(db.Database.GetConnectionString()!);
        services.AddStudentMessaging("Endpoint=sb://localhost;SharedAccessKeyName=RootManageSharedAccessKey;SharedAccessKey=SAS_KEY_VALUE;UseDevelopmentEmulator=true;");
        await using var provider = services.BuildServiceProvider();
        var listener = Assert.IsType<StudentListener>(provider.GetRequiredService<IHostedService>());
        var exception = await Assert.ThrowsAsync<InvalidOperationException>(() => listener.StartAsync(default));
        Assert.Contains("Initialise", exception.Message);
    }

    [Fact]
    public async Task Pending_participation_requires_both_student_and_session()
    {
        var participation = ParticipationData.All[0];
        await Deliver(Fixture(participation));
        await Deliver(Fixture(StudentData.All.Single(x => x.StudentId == participation.StudentId)));
        await using var db = database.CreateContext();
        var pending = await db.SourceEvents.SingleAsync(x => x.Outcome == "Pending");
        Assert.Contains("Missing session", pending.Reason);
        Assert.Equal(StudentFixtureEvents.Create(participation).OccurredAt.UtcTicks, pending.OccurredAtTicks);
        Assert.Equal(Fixture(participation), pending.Payload);
    }

    [Fact]
    public async Task Duplicate_applied_parent_resumes_recovery_after_commit_before_crash()
    {
        var domain = DomainData.All[0];
        await Deliver(Fixture(AssessmentData.All[0]));
        await using (var db = database.CreateContext())
        {
            var projection = new StudentProjection(db);
            await new SourceEventStore(db).ProcessAsync(StudentProjection.Parse(Fixture(domain)), projection.ApplyAsync, default);
        }
        await Deliver(Fixture(domain));
        await using var verify = database.CreateContext();
        Assert.Single(await verify.Assessments.ToListAsync());
        Assert.False(await verify.SourceEvents.AnyAsync(x => x.Outcome == "Pending"));
    }
}
