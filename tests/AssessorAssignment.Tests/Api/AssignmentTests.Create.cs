using AssessorAssignment.Api.Access;
using AssessorAssignment.Api.Responses;
using AssessorAssignment.Contracts.Common;
using AssessorAssignment.Contracts.Enums;
using AssessorAssignment.Contracts.Outgoing;
using AssessorAssignment.Domain.Enums;
using AssessorAssignment.Infrastructure.Persistence.Entities;
using Microsoft.EntityFrameworkCore;
using System.Net;
using System.Net.Http.Json;
using System.Text.Json;

namespace AssessorAssignment.Tests.Api;

public sealed partial class AssignmentTests : IAsyncLifetime
{
    private readonly TestApi _api = new();

    private HttpClient _client = null!;

    private readonly DemoUser _technology = DemoUserDirectory.GetAll()
        .Single(x => x.Domain.Name == "Technology");

    private readonly Guid _assessmentId = Guid.NewGuid();
    private readonly Guid _sessionId = Guid.NewGuid();
    private readonly Guid _studentId = Guid.NewGuid();
    private readonly Guid _assessorId = Guid.NewGuid();
    private readonly Guid _participationId = Guid.NewGuid();

    private async Task SeedAsync()
    {
        await using var context = _api.CreateContext();

        context.EducationalDomains.Add(new EducationalDomain
        {
            DomainId = _technology.Domain.DomainId,
            Name = _technology.Domain.Name
        });

        context.Assessments.Add(new Assessment
        {
            AssessmentId = _assessmentId,
            DomainId = _technology.Domain.DomainId,
            Code = "ICT-001",
            Name = "Software Engineering"
        });

        context.AssessmentSessions.Add(new AssessmentSession
        {
            SessionId = _sessionId,
            AssessmentId = _assessmentId,
            Type = AssessmentType.Scheduled,
            Status = AssessmentSessionStatus.Scheduled,
            StartsAt = DateTimeOffset.UtcNow.AddDays(1)
        });

        context.Students.Add(new Student
        {
            StudentId = _studentId,
            StudentNumber = "S001",
            FirstName = "Test",
            LastName = "Student"
        });

        context.Assessors.Add(new Assessor
        {
            AssessorId = _assessorId,
            EmployeeNumber = "A001",
            FirstName = "Test",
            LastName = "Assessor",
            IsCertified = true
        });

        context.AssessorQualifications.Add(new AssessorQualification
        {
            AssessorId = _assessorId,
            AssessmentId = _assessmentId,
            IsQualified = true
        });

        context.Participations.Add(new Participation
        {
            ParticipationId = _participationId,
            StudentId = _studentId,
            SessionId = _sessionId,
            Status = EnrollmentStatus.Enrolled
        });

        await context.SaveChangesAsync();
    }

    private async Task<CommandResult> CreateAssignmentAsync(long expectedRevision = 0)
    {
        var request = new
        {
            items = new[]
            {
            new
            {
                participationId = _participationId,
                assessorId = _assessorId,
                expectedRevision
            }
        }
        };

        using var response = await _client.PostAsJsonAsync("/api/assignments", request);

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);

        var result = await response.Content.ReadFromJsonAsync<CommandResult>();

        return Assert.IsType<CommandResult>(result);
    }

    public async Task InitializeAsync()
    {
        _client = await _api.StartAsync();

        _client.DefaultRequestHeaders.Add("X-Demo-User-Id", _technology.UserId.ToString());
    }



    public async Task DisposeAsync()
    {
        _client.Dispose();

        await _api.DisposeAsync();
    }

    [Fact]
    public async Task Create_WithoutIdempotencyKey_ReturnsBadRequest()
    {
        var request = new
        {
            items = new[]
            {
                new
                {
                    participationId = Guid.NewGuid(),
                    assessorId = Guid.NewGuid(),
                    expectedRevision = 0
                }
            }
        };

        var response = await _client.PostAsJsonAsync("/api/assignments", request);

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);

        using var json = JsonDocument.Parse(await response.Content.ReadAsStringAsync());

        Assert.Equal("invalidRequest", json.RootElement.GetProperty("error").GetProperty("code").GetString());
    }

    [Fact]
    public async Task Create_EmptyItems_ReturnsBadRequest()
    {
        SetIdempotencyKey();

        var request = new
        {
            items = Array.Empty<object>()
        };

        var response = await _client.PostAsJsonAsync("/api/assignments", request);

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
    }

    [Fact]
    public async Task Create_NegativeRevision_ReturnsBadRequest()
    {
        SetIdempotencyKey();

        var request = new
        {
            items = new[]
            {
                new
                {
                    participationId = Guid.NewGuid(),
                    assessorId = Guid.NewGuid(),
                    expectedRevision = -1
                }
            }
        };

        var response = await _client.PostAsJsonAsync("/api/assignments", request);

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
    }

    private void SetIdempotencyKey()
    {
        _client.DefaultRequestHeaders.Remove("Idempotency-Key");
        _client.DefaultRequestHeaders.Add("Idempotency-Key", Guid.NewGuid().ToString());
    }

    [Fact]
    public async Task Create_ValidAssignment_PersistsAssignmentAuditRevisionAndOutbox()
    {
        await SeedAsync();
        SetIdempotencyKey();

        var result = await CreateAssignmentAsync();

        var row = Assert.Single(result.Results);

        Assert.Equal("processed", row.Status);
        Assert.Null(row.ErrorCode);
        Assert.Equal(1L, row.CurrentRevision);
        Assert.Equal(1, result.Summary.ProcessedCount);

        Assert.NotNull(row.Transfer);
        Assert.Equal("pendingPublication", row.Transfer.Status);

        await using var context = _api.CreateContext();

        var assignment = Assert.Single(await context.Assignments.ToListAsync());
        var audit = Assert.Single(await context.AssignmentAuditLogs.ToListAsync());
        var revision = Assert.Single(await context.AssignmentRevisions.ToListAsync());
        var message = Assert.Single(await context.OutboxMessages.ToListAsync());

        Assert.Equal(_participationId, assignment.ParticipationId);
        Assert.Equal(_assessorId, assignment.AssessorId);
        Assert.Equal(_technology.UserId.ToString(), assignment.AssignedBy);
        Assert.True(assignment.IsActive);

        Assert.Equal(assignment.Id, audit.AssignmentId);
        Assert.Equal(AssignmentAction.Created, audit.Action);
        Assert.Equal(assignment.AssignedBy, audit.PerformedBy);
        Assert.Equal(assignment.StartedAt, audit.PerformedAt);

        Assert.Equal(_participationId, revision.ParticipationId);
        Assert.Equal(1L, revision.Revision);

        Assert.Equal(row.Transfer.EventId, message.EventId);
        Assert.Equal(revision.Revision, message.Revision);
        Assert.Null(message.PublishedAt);

        var envelope = EventJson.Deserialize<AssignmentStateChanged>(message.Payload);

        Assert.Equal(message.EventId, envelope.EventId);
        Assert.Equal(assignment.Id, envelope.Data.ActiveAssignmentId);
        Assert.Equal(_assessorId, envelope.Data.AssessorId);
        Assert.Equal(_studentId, envelope.Data.StudentId);
        Assert.Equal(_sessionId, envelope.Data.SessionId);
        Assert.True(envelope.Data.AssignmentRequirementMet);
    }

    [Fact]
    public async Task Create_RepeatedRequest_ReturnsRevisionConflictWithoutDuplicates()
    {
        await SeedAsync();
        SetIdempotencyKey();

        var first = await CreateAssignmentAsync();
        var second = await CreateAssignmentAsync();

        var original = Assert.Single(first.Results);
        var repeated = Assert.Single(second.Results);

        Assert.Equal("processed", original.Status);
        Assert.Equal("failed", repeated.Status);
        Assert.Equal("revisionConflict", repeated.ErrorCode);

        Assert.Equal(original.AssignmentId, repeated.AssignmentId);
        Assert.Equal(original.Transfer?.EventId, repeated.Transfer?.EventId);

        await using var context = _api.CreateContext();

        Assert.Equal(1, await context.Assignments.CountAsync());
        Assert.Equal(1, await context.AssignmentAuditLogs.CountAsync());
        Assert.Equal(1, await context.OutboxMessages.CountAsync());

        var revision = await context.AssignmentRevisions.SingleAsync();

        Assert.Equal(1L, revision.Revision);
    }

    [Fact]
    public async Task Create_RevokedQualification_ReturnsFailedWithoutChanges()
    {
        await SeedAsync();
        SetIdempotencyKey();

        await using (var context = _api.CreateContext())
        {
            var qualification = await context.AssessorQualifications.SingleAsync();

            qualification.IsQualified = false;

            await context.SaveChangesAsync();
        }

        var result = await CreateAssignmentAsync();

        var row = Assert.Single(result.Results);

        Assert.Equal("failed", row.Status);
        Assert.Equal("assessorNotQualified", row.ErrorCode);
        Assert.Equal(0L, row.CurrentRevision);

        await using var verification = _api.CreateContext();

        Assert.False(await verification.Assignments.AnyAsync());
        Assert.False(await verification.AssignmentAuditLogs.AnyAsync());
        Assert.False(await verification.AssignmentRevisions.AnyAsync());
        Assert.False(await verification.OutboxMessages.AnyAsync());
    }

    [Fact]
    public async Task Create_AfterRestart_PreservesAssignmentAndPreventsDuplicates()
    {
        await SeedAsync();
        SetIdempotencyKey();

        var key = _client.DefaultRequestHeaders.GetValues("Idempotency-Key").Single();

        var first = await CreateAssignmentAsync();
        var original = Assert.Single(first.Results);

        Assert.Equal("processed", original.Status);
        Assert.NotNull(original.Transfer);

        _client.Dispose();

        _client = await _api.RestartAsync();

        _client.DefaultRequestHeaders.Add("X-Demo-User-Id", _technology.UserId.ToString());
        _client.DefaultRequestHeaders.Add("Idempotency-Key", key);

        var second = await CreateAssignmentAsync();
        var repeated = Assert.Single(second.Results);

        Assert.Equal("failed", repeated.Status);
        Assert.Equal("revisionConflict", repeated.ErrorCode);
        Assert.Equal(original.AssignmentId, repeated.AssignmentId);
        Assert.Equal(original.Transfer.EventId, repeated.Transfer?.EventId);

        await using var context = _api.CreateContext();

        Assert.Equal(1, await context.Assignments.CountAsync());
        Assert.Equal(1, await context.AssignmentAuditLogs.CountAsync());
        Assert.Equal(1, await context.OutboxMessages.CountAsync());

        var revision = await context.AssignmentRevisions.SingleAsync();

        Assert.Equal(1L, revision.Revision);
    }

    private async Task AssertNoAssignmentChangesAsync()
    {
        await using var context = _api.CreateContext();

        Assert.False(await context.Assignments.AnyAsync());
        Assert.False(await context.AssignmentAuditLogs.AnyAsync());
        Assert.False(await context.AssignmentRevisions.AnyAsync());
        Assert.False(await context.OutboxMessages.AnyAsync());
    }

    [Fact]
    public async Task Create_OutsideUserDomain_ReturnsResourceNotFoundWithoutChanges()
    {
        await SeedAsync();
        SetIdempotencyKey();

        var business = DemoUserDirectory.GetAll()
            .Single(x => x.Domain.Name == "Business");

        _client.DefaultRequestHeaders.Remove("X-Demo-User-Id");
        _client.DefaultRequestHeaders.Add("X-Demo-User-Id", business.UserId.ToString());

        var result = await CreateAssignmentAsync();
        var row = Assert.Single(result.Results);

        Assert.Equal("failed", row.Status);
        Assert.Equal("resourceNotFound", row.ErrorCode);

        Assert.Null(row.Student);
        Assert.Null(row.AssignmentId);
        Assert.Null(row.CurrentRevision);
        Assert.Null(row.Transfer);

        await AssertNoAssignmentChangesAsync();
    }

    [Theory]
    [InlineData(true, "assessorNotQualified")]
    [InlineData(false, "assessorNotFound")]
    public async Task Create_OnlyQualifiedForAnotherAssessment_RespectsDomainVisibility(bool sameDomain, string expectedError)
    {
        await SeedAsync();
        SetIdempotencyKey();

        await using (var db = _api.CreateContext())
        {
            var domainId = _technology.Domain.DomainId;
            if (!sameDomain)
            {
                domainId = DemoUserDirectory.GetAll().Single(u => u.Domain.Name == "Business").Domain.DomainId;
                db.EducationalDomains.Add(new EducationalDomain { DomainId = domainId, Name = "Business" });
            }

            var otherId = Guid.NewGuid();
            db.Assessments.Add(new Assessment
            {
                AssessmentId = otherId,
                DomainId = domainId,
                Code = "ALT-002",
                Name = "Other assessment"
            });

            db.AssessorQualifications.Remove(await db.AssessorQualifications.SingleAsync());
            db.AssessorQualifications.Add(new AssessorQualification
            {
                AssessmentId = otherId,
                AssessorId = _assessorId,
                IsQualified = true
            });
            await db.SaveChangesAsync();
        }

        var row = Assert.Single((await CreateAssignmentAsync()).Results);
        Assert.Equal("failed", row.Status);
        Assert.Equal(expectedError, row.ErrorCode);
        Assert.Equal(0L, row.CurrentRevision);
        await AssertNoAssignmentChangesAsync();
    }

    [Fact]
    public async Task Create_OutboxInsertFails_RollsBackAllChanges()
    {
        await SeedAsync();
        SetIdempotencyKey();

        await using (var db = _api.CreateContext())
        {
            await db.Database.ExecuteSqlRawAsync("""
                CREATE TRIGGER FailOutbox AFTER INSERT ON OutboxMessages
                BEGIN
                    SELECT RAISE(ABORT, 'Forced outbox failure');
                END;
                """);
        }

        var error = await Assert.ThrowsAsync<DbUpdateException>(() => CreateAssignmentAsync());
        Assert.Contains("Forced outbox failure", error.GetBaseException().Message);
        await AssertNoAssignmentChangesAsync();
    }

    [Fact]
    public async Task Create_ConcurrentRequestsAtSameRevision_CommitsExactlyOnce()
    {
        await SeedAsync();
        var arrived = 0;
        var bothReady = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        _api.BeforeAssignment = async () =>
        {
            if (Interlocked.Increment(ref arrived) == 2)
                bothReady.TrySetResult();

            await bothReady.Task.WaitAsync(TimeSpan.FromSeconds(10));
        };

        var firstKey = Guid.NewGuid();
        var secondKey = Guid.NewGuid();
        var results = await Task.WhenAll(SendAsync(firstKey), SendAsync(secondKey));
        var rows = results.Select(result => Assert.Single(result.Results)).ToArray();
        var success = Assert.Single(rows, row => row.Status == "processed");
        var conflict = Assert.Single(rows, row => row.Status == "failed");

        Assert.Equal("revisionConflict", conflict.ErrorCode);
        Assert.Equal(1L, conflict.CurrentRevision);
        Assert.Equal(success.AssignmentId, conflict.AssignmentId);
        Assert.NotNull(success.Transfer);

        await using var db = _api.CreateContext();
        var assignment = await db.Assignments.SingleAsync();
        var audit = await db.AssignmentAuditLogs.SingleAsync();
        var revision = await db.AssignmentRevisions.SingleAsync();
        var message = await db.OutboxMessages.SingleAsync();

        Assert.True(assignment.IsActive);
        Assert.Equal(_participationId, assignment.ParticipationId);
        Assert.Equal(success.AssignmentId, assignment.Id);
        Assert.Equal(assignment.Id, audit.AssignmentId);
        Assert.Equal(_participationId, revision.ParticipationId);
        Assert.Equal(1L, revision.Revision);
        Assert.Equal(success.Transfer.EventId, message.EventId);
        Assert.Equal(revision.Revision, message.Revision);

        async Task<CommandResult> SendAsync(Guid key)
        {
            using var request = new HttpRequestMessage(HttpMethod.Post, "/api/assignments");
            request.Headers.Add("Idempotency-Key", key.ToString());
            request.Content = JsonContent.Create(new
            {
                items = new[] { new { participationId = _participationId, assessorId = _assessorId, expectedRevision = 0L } }
            });

            using var response = await _client.SendAsync(request);
            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
            var result = Assert.IsType<CommandResult>(await response.Content.ReadFromJsonAsync<CommandResult>());
            Assert.Equal(key, result.RequestId);
            return result;
        }
    }
}
