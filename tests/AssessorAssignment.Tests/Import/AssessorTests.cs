using System.Text.Json.Nodes;
using AssessorAssignment.Contracts.Common;
using AssessorAssignment.Contracts.Incoming;
using AssessorAssignment.Domain.Models;
using AssessorAssignment.Infrastructure.Extensions;
using AssessorAssignment.Infrastructure.Messaging;
using AssessorAssignment.Infrastructure.Persistence;
using AssessorAssignment.Infrastructure.Sources;
using AssessorAssignment.Tests.Infrastructure;
using Azure.Messaging.ServiceBus;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using SimulationData;

namespace AssessorAssignment.Tests.Import;

public sealed class AssessorTests : IAsyncLifetime
{
    private readonly TestDatabase database = new();
    private readonly SourceEventProcessingGate gate = new();
    private static readonly AssessorUpserted Assessor = AssessorData.All[0];
    private static readonly AssessmentUpserted Assessment = AssessmentData.All[0];
    private static readonly AssessorQualificationUpserted Qualification = new(Assessor.AssessorId, Assessment.AssessmentId, true);

    public async Task InitializeAsync()
    {
        await using var db = database.CreateContext();
        await db.Database.MigrateAsync();
    }

    public Task DisposeAsync() { database.Dispose(); gate.Dispose(); return Task.CompletedTask; }
    private SourceEventProcessor Processor(AssignmentDbContext db) => SourceMessageTestHelper.Processor(db, gate);
    private static string Fixture<T>(T data) => EventJson.Serialize(AssessorFixtureEvents.Create(data));
    private static string StudentFixture<T>(T data) => EventJson.Serialize(StudentFixtureEvents.Create(data));
    private static string Mutation<T>(T data, int days = 1) => EventJson.Serialize(new EventEnvelope<T>(
        Guid.NewGuid(), typeof(T).Name, 1, AssessorFixtureEvents.OccurredAt.AddDays(days), "AssessorPublisher", data));

    private async Task Deliver(string json, bool student = false, bool invalid = false)
    {
        await using var db = database.CreateContext();
        SourceMessageHandler handler = student ? new StudentMessageHandler(Processor(db)) : new AssessorMessageHandler(Processor(db));
        var completed = false;
        var rejected = false;
        await handler.HandleAsync(json, _ => { completed = true; return Task.CompletedTask; },
            (reason, _) => { Assert.NotEmpty(reason); rejected = true; return Task.CompletedTask; }, default);
        Assert.Equal(!invalid, completed);
        Assert.Equal(invalid, rejected);
    }

    private async Task SeedAssessment()
    {
        await Deliver(StudentFixture(DomainData.All.Single(x => x.DomainId == Assessment.DomainId)), student: true);
        await Deliver(StudentFixture(Assessment), student: true);
    }

    [Fact]
    public async Task Certification_and_qualification_updates_preserve_other_pairs_and_assignments()
    {
        await SeedAssessment();
        await Deliver(Fixture(Assessor));
        await Deliver(Fixture(Qualification));
        var second = AssessmentData.All[1];
        await Deliver(StudentFixture(second), student: true);
        await Deliver(Fixture(Qualification with { AssessmentId = second.AssessmentId }));
        var otherAssessor = AssessorData.All[1];
        await Deliver(Fixture(otherAssessor));
        await Deliver(Fixture(Qualification with { AssessorId = otherAssessor.AssessorId }));
        var participation = ParticipationData.All[0];
        await Deliver(StudentFixture(StudentData.All.Single(x => x.StudentId == participation.StudentId)), student: true);
        await Deliver(StudentFixture(AssessmentSessionData.All.Single(x => x.SessionId == participation.SessionId)), student: true);
        await Deliver(StudentFixture(participation), student: true);
        Guid assignmentId;
        await using (var db = database.CreateContext())
        {
            var assignment = new Assignment(participation.ParticipationId, Assessor.AssessorId, "test", DateTimeOffset.UtcNow);
            assignmentId = assignment.Id;
            db.Assignments.Add(assignment);
            await db.SaveChangesAsync();
        }

        await Deliver(Mutation(Assessor with { IsCertified = false, FirstName = "Changed", LastName = "Name", EmployeeNumber = "NEW" }));
        await using (var db = database.CreateContext())
        {
            var assessor = await db.Assessors.SingleAsync(x => x.AssessorId == Assessor.AssessorId);
            Assert.False(assessor.IsCertified);
            Assert.Equal("Changed", assessor.FirstName);
            Assert.Equal("Name", assessor.LastName);
            Assert.Equal("NEW", assessor.EmployeeNumber);
            Assert.True((await db.AssessorQualifications.FindAsync(Qualification.AssessorId, Qualification.AssessmentId))!.IsQualified);
        }
        await Deliver(Mutation(Qualification with { IsQualified = false }));
        await Deliver(Mutation(Assessor, 2));
        await using var verify = database.CreateContext();
        Assert.True((await verify.Assessors.FindAsync(Assessor.AssessorId))!.IsCertified);
        Assert.False((await verify.AssessorQualifications.FindAsync(Qualification.AssessorId, Qualification.AssessmentId))!.IsQualified);
        Assert.Equal(3, await verify.AssessorQualifications.CountAsync());
        Assert.Equal(2, await verify.AssessorQualifications.CountAsync(x => x.IsQualified));
        Assert.True((await verify.Assignments.FindAsync(assignmentId))!.IsActive);
        Assert.Empty(await verify.AssignmentRevisions.ToListAsync());
        Assert.Empty(await verify.OutboxMessages.ToListAsync());
        Assert.Equal(3, await verify.SourceEventPositions.CountAsync(x => x.EventType == nameof(AssessorQualificationUpserted)));
    }

    [Theory]
    [InlineData(true, false)]
    [InlineData(false, true)]
    [InlineData(true, true)]
    public async Task Qualification_waits_for_each_dependency_without_placeholders(bool missingAssessor, bool missingAssessment)
    {
        if (!missingAssessor) await Deliver(Fixture(Assessor with { IsCertified = false }));
        if (!missingAssessment) await SeedAssessment();
        var json = Fixture(Qualification with { IsQualified = false });
        await Deliver(json);
        await Deliver(json);
        await using (var db = database.CreateContext())
        {
            var pending = await db.SourceEvents.SingleAsync(x => x.Outcome == "Pending");
            Assert.Equal(json, pending.Payload);
            Assert.Equal(AssessorFixtureEvents.OccurredAt.UtcTicks, pending.OccurredAtTicks);
            Assert.Empty(await db.AssessorQualifications.ToListAsync());
            Assert.Equal(missingAssessor ? 0 : 1, await db.Assessors.CountAsync());
            Assert.Equal(missingAssessment ? 0 : 1, await db.Assessments.CountAsync());
        }
        if (missingAssessor) await Deliver(Fixture(Assessor with { IsCertified = false }));
        if (missingAssessor && missingAssessment)
        {
            await using var db = database.CreateContext();
            Assert.Contains("Missing assessment", (await db.SourceEvents.SingleAsync(x => x.Outcome == "Pending")).Reason);
        }
        if (missingAssessment) await SeedAssessment();
        await using var verify = database.CreateContext();
        Assert.False((await verify.AssessorQualifications.SingleAsync()).IsQualified);
        Assert.False((await verify.Assessors.SingleAsync()).IsCertified);
        Assert.False(await verify.SourceEvents.AnyAsync(x => x.Outcome == "Pending"));
    }

    [Fact]
    public async Task Student_domain_event_recovers_both_assessment_and_qualification_chain()
    {
        await Deliver(Fixture(Qualification));
        await Deliver(StudentFixture(Assessment), student: true);
        await Deliver(Fixture(Assessor));
        await using (var db = database.CreateContext())
            Assert.Equal(2, await db.SourceEvents.CountAsync(x => x.Outcome == "Pending"));
        await Deliver(StudentFixture(DomainData.All.Single(x => x.DomainId == Assessment.DomainId)), student: true);
        await using var verify = database.CreateContext();
        Assert.True((await verify.AssessorQualifications.SingleAsync()).IsQualified);
        Assert.Equal(4, await verify.SourceEvents.CountAsync(x => x.Outcome == "Applied"));
    }

    [Fact]
    public async Task Restart_and_duplicate_student_parent_recover_assessor_pending_events()
    {
        await Deliver(Fixture(Qualification));
        await Deliver(Fixture(Assessor));
        await Deliver(StudentFixture(Assessment), student: true);
        var domain = StudentFixture(DomainData.All.Single(x => x.DomainId == Assessment.DomainId));
        // Commit a parent without recovery, as if the process died immediately after commit.
        await using (var db = database.CreateContext())
            await new SourceEventStore(db).ProcessAsync(StudentProjection.Parse(domain), new StudentProjection(db).ApplyAsync, default);
        using (var restartedGate = new SourceEventProcessingGate())
        await using (var db = database.CreateContext())
        {
            await new AssessorMessageHandler(SourceMessageTestHelper.Processor(db, restartedGate)).RecoverAsync(default);
            Assert.True((await db.AssessorQualifications.SingleAsync()).IsQualified);
            Assert.False(await db.SourceEvents.AnyAsync(x => x.Outcome == "Pending"));
        }
        // A duplicate from the other topic is also a recovery trigger after a commit/ack gap.
        var second = AssessmentData.All[1];
        await Deliver(Fixture(Qualification with { AssessmentId = second.AssessmentId }));
        await using (var db = database.CreateContext())
            await new SourceEventStore(db).ProcessAsync(StudentProjection.Parse(StudentFixture(second)), new StudentProjection(db).ApplyAsync, default);
        await Deliver(StudentFixture(second), student: true);
        await using var verify = database.CreateContext();
        Assert.Equal(2, await verify.AssessorQualifications.CountAsync());
    }

    [Theory]
    [InlineData(0, "Conflict")]
    [InlineData(1, "Stale")]
    public async Task Recovery_rechecks_ordering_for_pending_qualification(int newerDays, string expected)
    {
        await Deliver(Fixture(Qualification));
        await SeedAssessment();
        await using (var db = database.CreateContext())
        {
            var projection = new AssessorProjection(db);
            var store = new SourceEventStore(db);
            await store.ProcessAsync(AssessorProjection.Parse(Fixture(Assessor)), projection.ApplyAsync, default);
            await store.ProcessAsync(AssessorProjection.Parse(Mutation(Qualification with { IsQualified = false }, newerDays)), projection.ApplyAsync, default);
        }
        await using var restarted = database.CreateContext();
        await new StudentMessageHandler(Processor(restarted)).RecoverAsync(default);
        Assert.False((await restarted.AssessorQualifications.SingleAsync()).IsQualified);
        Assert.Equal(expected, (await restarted.SourceEvents.FindAsync(AssessorFixtureEvents.Create(Qualification).EventId))!.Outcome);
    }

    [Fact]
    public async Task Replay_duplicates_stale_and_equal_time_conflicts_preserve_newer_flags()
    {
        await SeedAssessment();
        var assessorJson = Fixture(Assessor);
        var qualificationJson = Fixture(Qualification);
        await Deliver(assessorJson);
        await Deliver(qualificationJson);
        await Deliver(Mutation(Assessor with { IsCertified = false }, 2));
        await Deliver(Mutation(Qualification with { IsQualified = false }, 2));
        await Deliver(assessorJson);
        await Deliver(qualificationJson);
        await Deliver(Mutation(Assessor));
        await Deliver(Mutation(Qualification));
        var conflict = Mutation(Qualification, 2);
        await Deliver(conflict, invalid: true);
        await Deliver(conflict, invalid: true);
        await Deliver(Mutation(Assessor, 2), invalid: true);
        await Deliver(Fixture(Assessor with { FirstName = "Tampered" }), invalid: true);
        await Deliver(Fixture(Qualification with { IsQualified = false }), invalid: true);
        await using var verify = database.CreateContext();
        Assert.False((await verify.Assessors.SingleAsync()).IsCertified);
        Assert.False((await verify.AssessorQualifications.SingleAsync()).IsQualified);
        Assert.Equal(2, await verify.SourceEvents.CountAsync(x => x.Outcome == "Stale"));
        Assert.Equal(2, await verify.SourceEvents.CountAsync(x => x.Outcome == "Conflict"));
        Assert.Equal(4, await verify.SourceEventPositions.CountAsync());
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task Metadata_failure_rolls_back_flag_and_never_acknowledges(bool qualification)
    {
        await SeedAssessment();
        await Deliver(Fixture(Assessor));
        await Deliver(Fixture(Qualification));
        await using (var db = database.CreateContext())
        {
            await db.Database.ExecuteSqlRawAsync("CREATE TRIGGER FailPosition BEFORE UPDATE ON SourceEventPositions BEGIN SELECT RAISE(ABORT, 'test failure'); END;");
            var settled = false;
            var json = qualification ? Mutation(Qualification with { IsQualified = false }) : Mutation(Assessor with { IsCertified = false });
            await Assert.ThrowsAsync<DbUpdateException>(() => new AssessorMessageHandler(Processor(db)).HandleAsync(json,
                _ => { settled = true; return Task.CompletedTask; }, (_, _) => { settled = true; return Task.CompletedTask; }, default));
            Assert.False(settled);
        }
        await using var verify = database.CreateContext();
        Assert.True((await verify.Assessors.SingleAsync()).IsCertified);
        Assert.True((await verify.AssessorQualifications.SingleAsync()).IsQualified);
        Assert.Equal(4, await verify.SourceEvents.CountAsync());
        Assert.All(await verify.SourceEventPositions.ToListAsync(), x => Assert.Equal(AssessorFixtureEvents.OccurredAt.UtcTicks, x.OccurredAtTicks));
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task Commit_followed_by_ack_failure_is_safe_on_redelivery(bool qualification)
    {
        await SeedAssessment();
        await Deliver(Fixture(Assessor));
        var json = qualification ? Fixture(Qualification) : Mutation(Assessor with { IsCertified = false });
        await using (var db = database.CreateContext())
            await Assert.ThrowsAsync<IOException>(() => new AssessorMessageHandler(Processor(db)).HandleAsync(json,
                _ => throw new IOException("Simulated ack loss"), (_, _) => throw new Exception("Unexpected rejection"), default));
        await Deliver(json);
        await using var verify = database.CreateContext();
        Assert.Single(await verify.Assessors.ToListAsync());
        Assert.Equal(qualification ? 1 : 0, await verify.AssessorQualifications.CountAsync());
        Assert.Equal(4, await verify.SourceEvents.CountAsync());
    }

    [Theory]
    [InlineData(false, "isCertified")]
    [InlineData(false, "assessorId")]
    [InlineData(false, "employeeNumber")]
    [InlineData(true, "isQualified")]
    [InlineData(true, "assessorId")]
    [InlineData(true, "assessmentId")]
    public async Task Mandatory_fields_cannot_silently_default(bool qualification, string field)
    {
        var root = JsonNode.Parse(qualification ? Fixture(Qualification) : Fixture(Assessor))!;
        root["data"]!.AsObject().Remove(field);
        await Deliver(root.ToJsonString(), invalid: true);
        await using var verify = database.CreateContext();
        Assert.Empty(await verify.SourceEvents.ToListAsync());
    }

    [Fact]
    public async Task Employee_number_collision_is_invalid_without_changing_existing_assessor()
    {
        await Deliver(Fixture(Assessor));
        await Deliver(Mutation(Assessor with { AssessorId = Guid.NewGuid() }), invalid: true);
        await using var verify = database.CreateContext();
        Assert.Equal(Assessor.AssessorId, (await verify.Assessors.SingleAsync()).AssessorId);
        Assert.Equal("Invalid", (await verify.SourceEvents.SingleAsync(x => x.Outcome != "Applied")).Outcome);
    }

    [Fact]
    public async Task Both_registered_listeners_share_client_and_writer_gate_and_replay_complete_dataset()
    {
        var services = new ServiceCollection();
        services.AddLogging();
        await using (var db = database.CreateContext()) services.AddInfrastructure(db.Database.GetConnectionString()!);
        // Validate the full service graph. Replay itself uses neither HTTP client.
        services.AddHttpClient<IStudentSource, StudentSourceClient>();
        services.AddHttpClient<IAssessorSource, AssessorSourceClient>();
        const string connection = "Endpoint=sb://localhost;SharedAccessKeyName=RootManageSharedAccessKey;SharedAccessKey=SAS_KEY_VALUE;UseDevelopmentEmulator=true;";
        services.AddStudentMessaging(connection).AddAssessorMessaging(connection);
        await using var provider = services.BuildServiceProvider(new ServiceProviderOptions { ValidateScopes = true, ValidateOnBuild = true });
        Assert.Collection(provider.GetServices<IHostedService>(), x => Assert.IsType<StudentListener>(x), x => Assert.IsType<AssessorListener>(x));
        Assert.Single(provider.GetServices<ServiceBusClient>());
        Assert.Single(provider.GetServices<SourceEventProcessingGate>());
        var options = SourceProcessorOptions.Create();
        Assert.False(options.AutoCompleteMessages);
        Assert.Equal(1, options.MaxConcurrentCalls);

        var students = DomainData.All.Select(StudentFixture).Concat(StudentData.All.Select(StudentFixture))
            .Concat(AssessmentData.All.Select(StudentFixture)).Concat(AssessmentSessionData.All.Select(StudentFixture))
            .Concat(ParticipationData.All.Select(StudentFixture)).ToArray();
        var assessors = AssessorData.All.Select(Fixture).Concat(QualificationData.All.Select(Fixture)).ToArray();
        Assert.Equal(1000, students.Concat(assessors).Select(json => SourceEventDispatcher.Parse(json).EventId).Distinct().Count());
        Assert.Equal(1000, students.Concat(assessors).Select(json =>
        {
            var incoming = SourceEventDispatcher.Parse(json);
            return (incoming.EventType, incoming.EntityId);
        }).Distinct().Count());
        Assert.Equal(assessors, AssessorData.All.Select(Fixture).Concat(QualificationData.All.Select(Fixture)).ToArray());

        async Task Consume(IEnumerable<string> messages, bool student)
        {
            foreach (var json in messages)
            {
                await using var scope = provider.CreateAsyncScope();
                SourceMessageHandler handler = student ? scope.ServiceProvider.GetRequiredService<StudentMessageHandler>()
                    : scope.ServiceProvider.GetRequiredService<AssessorMessageHandler>();
                await handler.HandleAsync(json, _ => Task.CompletedTask,
                    (reason, _) => throw new Exception(reason), default);
            }
        }
        // Separate scopes/DbContexts process the two topics concurrently, including recovery.
        await Task.WhenAll(Task.Run(() => Consume(students, true)), Task.Run(() => Consume(assessors.Reverse(), false)));
        await Task.WhenAll(Task.Run(() => Consume(students, true)), Task.Run(() => Consume(assessors, false)));
        await using var verify = database.CreateContext();
        Assert.Equal(5, await verify.EducationalDomains.CountAsync());
        Assert.Equal(250, await verify.Students.CountAsync());
        Assert.Equal(15, await verify.Assessments.CountAsync());
        Assert.Equal(30, await verify.AssessmentSessions.CountAsync());
        Assert.Equal(600, await verify.Participations.CountAsync());
        Assert.Equal(25, await verify.Assessors.CountAsync());
        Assert.Equal(75, await verify.AssessorQualifications.CountAsync());
        Assert.Equal(40, await (from q in verify.AssessorQualifications join a in verify.Assessors on q.AssessorId equals a.AssessorId
            where q.IsQualified && a.IsCertified select q).CountAsync());
        Assert.Equal(1000, await verify.SourceEvents.CountAsync(x => x.Outcome == "Applied"));
        Assert.Equal(1000, await verify.SourceEventPositions.CountAsync());
        Assert.False(await verify.SourceEvents.AnyAsync(x => x.Outcome != "Applied"));
        Assert.False(verify.Database.HasPendingModelChanges());
    }
}
