using AssessorAssignment.Api.Access;
using AssessorAssignment.Api.Responses;
using AssessorAssignment.Contracts.Enums;
using AssessorAssignment.Infrastructure.Persistence.Entities;
using Microsoft.EntityFrameworkCore;
using System.Net;
using System.Net.Http.Json;
using System.Text.Json;

namespace AssessorAssignment.Tests.Api;

public sealed partial class AssignmentTests
{
    private async Task<Guid> AddParticipationAsync(string studentNumber, EnrollmentStatus status = EnrollmentStatus.Enrolled)
    {
        await using var context = _api.CreateContext();

        var studentId = Guid.NewGuid();
        var participationId = Guid.NewGuid();

        context.Students.Add(new Student
        {
            StudentId = studentId,
            StudentNumber = studentNumber,
            FirstName = "Test",
            LastName = studentNumber
        });

        context.Participations.Add(new Participation
        {
            ParticipationId = participationId,
            StudentId = studentId,
            SessionId = _sessionId,
            Status = status
        });

        await context.SaveChangesAsync();

        return participationId;
    }

    private async Task<CommandResult> ExecuteBatchAsync(string endpoint, params object[] items)
    {
        SetIdempotencyKey();

        using var response = await _client.PostAsJsonAsync(endpoint, new { items });

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);

        return Assert.IsType<CommandResult>(await response.Content.ReadFromJsonAsync<CommandResult>());
    }

    private object CreateBatchItem(Guid participationId, long expectedRevision = 0)
    {
        return new
        {
            participationId,
            assessorId = _assessorId,
            expectedRevision
        };
    }

    [Fact]
    public async Task Batch_CreateMultipleAssignments_ProcessesAllParticipants()
    {
        await SeedAsync();

        var secondId = await AddParticipationAsync("S002");
        var thirdId = await AddParticipationAsync("S003");

        var result = await ExecuteBatchAsync("/api/assignments",
            CreateBatchItem(_participationId),
            CreateBatchItem(secondId),
            CreateBatchItem(thirdId));

        Assert.Equal(3, result.Summary.TotalSubmitted);
        Assert.Equal(3, result.Summary.ProcessedCount);
        Assert.Equal(0, result.Summary.FailedCount);

        Assert.All(result.Results, row =>
        {
            Assert.Equal("processed", row.Status);
            Assert.Equal(1L, row.CurrentRevision);
            Assert.NotNull(row.AssignmentId);
            Assert.NotNull(row.Transfer);
        });

        await using var context = _api.CreateContext();

        Assert.Equal(3, await context.Assignments.CountAsync());
        Assert.Equal(3, await context.AssignmentAuditLogs.CountAsync());
        Assert.Equal(3, await context.AssignmentRevisions.CountAsync());
        Assert.Equal(3, await context.OutboxMessages.CountAsync());
    }

    [Fact]
    public async Task Batch_WithdrawnParticipant_PreservesSuccessfulAssignments()
    {
        await SeedAsync();

        var withdrawnId = await AddParticipationAsync("S002", EnrollmentStatus.Withdrawn);
        var thirdId = await AddParticipationAsync("S003");

        var result = await ExecuteBatchAsync("/api/assignments",
            CreateBatchItem(_participationId),
            CreateBatchItem(withdrawnId),
            CreateBatchItem(thirdId));

        Assert.Equal(3, result.Summary.TotalSubmitted);
        Assert.Equal(2, result.Summary.ProcessedCount);
        Assert.Equal(1, result.Summary.FailedCount);

        Assert.Collection(result.Results,
            first =>
            {
                Assert.Equal(0, first.RowIndex);
                Assert.Equal("processed", first.Status);
                Assert.Equal(_participationId, first.ParticipationId);
            },
            second =>
            {
                Assert.Equal(1, second.RowIndex);
                Assert.Equal("failed", second.Status);
                Assert.Equal("participationNotEnrolled", second.ErrorCode);
                Assert.Equal(withdrawnId, second.ParticipationId);
            },
            third =>
            {
                Assert.Equal(2, third.RowIndex);
                Assert.Equal("processed", third.Status);
                Assert.Equal(thirdId, third.ParticipationId);
            });

        await using var context = _api.CreateContext();

        Assert.Equal(2, await context.Assignments.CountAsync());
        Assert.Equal(2, await context.AssignmentAuditLogs.CountAsync());
        Assert.Equal(2, await context.OutboxMessages.CountAsync());

        Assert.False(await context.Assignments.AnyAsync(x => x.ParticipationId == withdrawnId));
    }

    [Fact]
    public async Task Batch_DuplicateParticipation_ProcessesOnlyFirstOccurrence()
    {
        await SeedAsync();

        var result = await ExecuteBatchAsync("/api/assignments",
            CreateBatchItem(_participationId),
            CreateBatchItem(_participationId));

        Assert.Equal(2, result.Summary.TotalSubmitted);
        Assert.Equal(1, result.Summary.ProcessedCount);
        Assert.Equal(1, result.Summary.SkippedCount);

        var first = result.Results.First();
        var duplicate = result.Results.Last();

        Assert.Equal("processed", first.Status);
        Assert.Equal("skipped", duplicate.Status);
        Assert.Equal("duplicateParticipation", duplicate.ErrorCode);
        Assert.Equal(first.AssignmentId, duplicate.AssignmentId);
        Assert.Equal(first.CurrentRevision, duplicate.CurrentRevision);

        await using var context = _api.CreateContext();

        Assert.Equal(1, await context.Assignments.CountAsync());
        Assert.Equal(1, await context.AssignmentAuditLogs.CountAsync());
        Assert.Equal(1, await context.OutboxMessages.CountAsync());
    }

    [Fact]
    public async Task Batch_FirstOccurrenceFails_DuplicateRemainsSkipped()
    {
        await SeedAsync();

        var result = await ExecuteBatchAsync("/api/assignments",
            CreateBatchItem(_participationId, expectedRevision: 5),
            CreateBatchItem(_participationId));

        var first = result.Results.First();
        var duplicate = result.Results.Last();

        Assert.Equal("failed", first.Status);
        Assert.Equal("revisionConflict", first.ErrorCode);

        Assert.Equal("skipped", duplicate.Status);
        Assert.Equal("duplicateParticipation", duplicate.ErrorCode);

        await AssertNoAssignmentChangesAsync();
    }

    [Fact]
    public async Task Batch_UnknownParticipation_DoesNotExposeData()
    {
        await SeedAsync();

        var unknownId = Guid.NewGuid();

        var result = await ExecuteBatchAsync("/api/assignments",
            CreateBatchItem(_participationId),
            CreateBatchItem(unknownId),
            CreateBatchItem(unknownId));

        Assert.Equal(1, result.Summary.ProcessedCount);
        Assert.Equal(1, result.Summary.FailedCount);
        Assert.Equal(1, result.Summary.SkippedCount);

        var unknown = result.Results.ElementAt(1);
        var duplicate = result.Results.ElementAt(2);

        Assert.Equal("resourceNotFound", unknown.ErrorCode);
        Assert.Equal("duplicateParticipation", duplicate.ErrorCode);

        Assert.All(new[] { unknown, duplicate }, row =>
        {
            Assert.Null(row.Student);
            Assert.Null(row.AssignmentId);
            Assert.Null(row.CurrentRevision);
            Assert.Null(row.Transfer);
        });

        await using var context = _api.CreateContext();

        Assert.Equal(1, await context.Assignments.CountAsync());
    }

    [Fact]
    public async Task Batch_RetryFailedParticipant_PreservesPreviousSuccess()
    {
        await SeedAsync();

        var secondId = await AddParticipationAsync("S002");

        var firstResult = await ExecuteBatchAsync("/api/assignments",
            CreateBatchItem(_participationId),
            CreateBatchItem(secondId, expectedRevision: 5));

        Assert.Equal(1, firstResult.Summary.ProcessedCount);
        Assert.Equal(1, firstResult.Summary.FailedCount);

        var originalAssignmentId = firstResult.Results.First().AssignmentId;

        var retryResult = await ExecuteBatchAsync("/api/assignments",
            CreateBatchItem(secondId));

        var retry = Assert.Single(retryResult.Results);

        Assert.Equal("processed", retry.Status);
        Assert.Equal(1L, retry.CurrentRevision);
        Assert.NotEqual(firstResult.RequestId, retryResult.RequestId);

        await using var context = _api.CreateContext();

        var original = await context.Assignments
            .SingleAsync(x => x.ParticipationId == _participationId);

        Assert.Equal(originalAssignmentId, original.Id);

        Assert.Equal(2, await context.Assignments.CountAsync());
        Assert.Equal(2, await context.AssignmentAuditLogs.CountAsync());
        Assert.Equal(2, await context.OutboxMessages.CountAsync());

        var revisions = await context.AssignmentRevisions.ToListAsync();

        Assert.Equal(2, revisions.Count);
        Assert.All(revisions, revision => Assert.Equal(1L, revision.Revision));
    }

    private object ReplaceBatchItem(Guid participationId, Guid assignmentId, long expectedRevision = 1)
    {
        return new
        {
            participationId,
            replacementAssessorId = _replacementAssessorId,
            expectedActiveAssignmentId = assignmentId,
            expectedRevision,
            kind = "replace",
            reason = "Planning changed"
        };
    }

    private object TerminateBatchItem(Guid participationId, Guid assignmentId, long expectedRevision = 1)
    {
        return new
        {
            participationId,
            expectedActiveAssignmentId = assignmentId,
            expectedRevision,
            reason = "Assignment cancelled"
        };
    }


    [Fact]
    public async Task Batch_ReplaceMultipleAssignments_PreservesHistory()
    {
        await SeedAsync();
        await SeedReplacementAssessorAsync();

        var secondId = await AddParticipationAsync("S002");

        var created = await ExecuteBatchAsync("/api/assignments",
            CreateBatchItem(_participationId),
            CreateBatchItem(secondId));

        var first = created.Results.First();
        var second = created.Results.Last();

        Assert.NotNull(first.AssignmentId);
        Assert.NotNull(second.AssignmentId);

        var result = await ExecuteBatchAsync("/api/assignments/replace",
            ReplaceBatchItem(_participationId, first.AssignmentId.Value),
            ReplaceBatchItem(secondId, second.AssignmentId.Value));

        Assert.Equal(2, result.Summary.ProcessedCount);
        Assert.Equal(0, result.Summary.FailedCount);

        Assert.All(result.Results, row =>
        {
            Assert.Equal("processed", row.Status);
            Assert.Equal(2L, row.CurrentRevision);
            Assert.NotNull(row.AssignmentId);
            Assert.NotNull(row.Transfer);
        });

        await using var context = _api.CreateContext();

        var assignments = await context.Assignments.ToListAsync();

        Assert.Equal(4, assignments.Count);
        Assert.Equal(2, assignments.Count(x => x.IsActive));
        Assert.Equal(2, assignments.Count(x => !x.IsActive));

        Assert.All(assignments.Where(x => x.IsActive), assignment =>
            Assert.Equal(_replacementAssessorId, assignment.AssessorId));

        Assert.Equal(4, await context.AssignmentAuditLogs.CountAsync());
        Assert.Equal(4, await context.OutboxMessages.CountAsync());
    }

    [Fact]
    public async Task Batch_ReplaceWithStaleRevision_PreservesSuccessfulChanges()
    {
        await SeedAsync();
        await SeedReplacementAssessorAsync();

        var secondId = await AddParticipationAsync("S002");

        var created = await ExecuteBatchAsync("/api/assignments",
            CreateBatchItem(_participationId),
            CreateBatchItem(secondId));

        var first = created.Results.First();
        var second = created.Results.Last();

        Assert.NotNull(first.AssignmentId);
        Assert.NotNull(second.AssignmentId);

        var result = await ExecuteBatchAsync("/api/assignments/replace",
            ReplaceBatchItem(_participationId, first.AssignmentId.Value),
            ReplaceBatchItem(secondId, second.AssignmentId.Value, expectedRevision: 0));

        Assert.Equal(1, result.Summary.ProcessedCount);
        Assert.Equal(1, result.Summary.FailedCount);

        var successful = result.Results.First();
        var failed = result.Results.Last();

        Assert.Equal("processed", successful.Status);
        Assert.Equal(2L, successful.CurrentRevision);

        Assert.Equal("failed", failed.Status);
        Assert.Equal("revisionConflict", failed.ErrorCode);
        Assert.Equal(1L, failed.CurrentRevision);
        Assert.Equal(second.AssignmentId, failed.AssignmentId);

        await using var context = _api.CreateContext();

        var unchanged = await context.Assignments
            .SingleAsync(x => x.ParticipationId == secondId);

        Assert.True(unchanged.IsActive);
        Assert.Equal(_assessorId, unchanged.AssessorId);

        Assert.Equal(3, await context.Assignments.CountAsync());
        Assert.Equal(3, await context.AssignmentAuditLogs.CountAsync());
        Assert.Equal(3, await context.OutboxMessages.CountAsync());
    }


    [Fact]
    public async Task Batch_TerminateMultipleAssignments_EndsAllRelationships()
    {
        await SeedAsync();

        var secondId = await AddParticipationAsync("S002");

        var created = await ExecuteBatchAsync("/api/assignments",
            CreateBatchItem(_participationId),
            CreateBatchItem(secondId));

        var first = created.Results.First();
        var second = created.Results.Last();

        Assert.NotNull(first.AssignmentId);
        Assert.NotNull(second.AssignmentId);

        var result = await ExecuteBatchAsync("/api/assignments/terminate",
            TerminateBatchItem(_participationId, first.AssignmentId.Value),
            TerminateBatchItem(secondId, second.AssignmentId.Value));

        Assert.Equal(2, result.Summary.ProcessedCount);
        Assert.Equal(0, result.Summary.FailedCount);

        Assert.All(result.Results, row =>
        {
            Assert.Equal("processed", row.Status);
            Assert.Equal(2L, row.CurrentRevision);
            Assert.Null(row.AssignmentId);
            Assert.NotNull(row.Transfer);
        });

        await using var context = _api.CreateContext();

        var assignments = await context.Assignments.ToListAsync();

        Assert.Equal(2, assignments.Count);

        Assert.All(assignments, assignment =>
        {
            Assert.False(assignment.IsActive);
            Assert.NotNull(assignment.EndedAt);
            Assert.Equal("Assignment cancelled", assignment.EndReason);
        });

        Assert.Equal(4, await context.AssignmentAuditLogs.CountAsync());
        Assert.Equal(4, await context.OutboxMessages.CountAsync());
    }


    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task Batch_WithdrawnParticipant_RespectsOperationRules(bool terminate)
    {
        await SeedAsync();
        await SeedReplacementAssessorAsync();

        var secondId = await AddParticipationAsync("S002");

        var created = await ExecuteBatchAsync("/api/assignments",
            CreateBatchItem(_participationId),
            CreateBatchItem(secondId));

        var first = created.Results.First();
        var second = created.Results.Last();

        Assert.NotNull(first.AssignmentId);
        Assert.NotNull(second.AssignmentId);

        await using (var context = _api.CreateContext())
        {
            var participation = await context.Participations
                .SingleAsync(x => x.ParticipationId == secondId);

            participation.Status = EnrollmentStatus.Withdrawn;

            await context.SaveChangesAsync();
        }

        var result = terminate
            ? await ExecuteBatchAsync("/api/assignments/terminate",
                TerminateBatchItem(_participationId, first.AssignmentId.Value),
                TerminateBatchItem(secondId, second.AssignmentId.Value))
            : await ExecuteBatchAsync("/api/assignments/replace",
                ReplaceBatchItem(_participationId, first.AssignmentId.Value),
                ReplaceBatchItem(secondId, second.AssignmentId.Value));

        var valid = result.Results.First();
        var withdrawn = result.Results.Last();

        Assert.Equal("processed", valid.Status);

        await using var verification = _api.CreateContext();

        var original = await verification.Assignments
            .SingleAsync(x => x.Id == second.AssignmentId.Value);

        if (terminate)
        {
            Assert.Equal("processed", withdrawn.Status);
            Assert.Equal(2L, withdrawn.CurrentRevision);
            Assert.False(original.IsActive);
            Assert.Equal(4, await verification.OutboxMessages.CountAsync());
        }
        else
        {
            Assert.Equal("failed", withdrawn.Status);
            Assert.Equal("participationNotEnrolled", withdrawn.ErrorCode);
            Assert.Equal(1L, withdrawn.CurrentRevision);
            Assert.True(original.IsActive);
            Assert.Equal(3, await verification.OutboxMessages.CountAsync());
        }
    }


    [Fact]
    public async Task Batch_OutsideUserDomain_ProcessesOnlyAuthorizedParticipants()
    {
        await SeedAsync();

        var business = DemoUserDirectory.GetAll()
            .Single(x => x.Domain.Name == "Business");

        var businessAssessmentId = Guid.NewGuid();
        var businessSessionId = Guid.NewGuid();
        var businessParticipationId = Guid.NewGuid();

        await using (var context = _api.CreateContext())
        {
            context.EducationalDomains.Add(new EducationalDomain
            {
                DomainId = business.Domain.DomainId,
                Name = business.Domain.Name
            });

            context.Assessments.Add(new Assessment
            {
                AssessmentId = businessAssessmentId,
                DomainId = business.Domain.DomainId,
                Code = "BUS-001",
                Name = "Business Management"
            });

            context.AssessmentSessions.Add(new AssessmentSession
            {
                SessionId = businessSessionId,
                AssessmentId = businessAssessmentId,
                Type = AssessmentType.Scheduled,
                Status = AssessmentSessionStatus.Scheduled,
                StartsAt = DateTimeOffset.UtcNow.AddDays(1)
            });

            context.Participations.Add(new Participation
            {
                ParticipationId = businessParticipationId,
                SessionId = businessSessionId,
                StudentId = _studentId,
                Status = EnrollmentStatus.Enrolled
            });

            await context.SaveChangesAsync();
        }

        var result = await ExecuteBatchAsync("/api/assignments",
            CreateBatchItem(_participationId),
            CreateBatchItem(businessParticipationId),
            CreateBatchItem(businessParticipationId));

        Assert.Equal(1, result.Summary.ProcessedCount);
        Assert.Equal(1, result.Summary.FailedCount);
        Assert.Equal(1, result.Summary.SkippedCount);

        var authorized = result.Results.First();
        var unauthorized = result.Results.ElementAt(1);
        var duplicate = result.Results.Last();

        Assert.Equal("processed", authorized.Status);
        Assert.Equal("resourceNotFound", unauthorized.ErrorCode);
        Assert.Equal("duplicateParticipation", duplicate.ErrorCode);

        Assert.All(new[] { unauthorized, duplicate }, row =>
        {
            Assert.Null(row.Student);
            Assert.Null(row.AssignmentId);
            Assert.Null(row.CurrentRevision);
            Assert.Null(row.Transfer);
        });

        await using var verification = _api.CreateContext();

        var assignment = await verification.Assignments.SingleAsync();

        Assert.Equal(_participationId, assignment.ParticipationId);
        Assert.Equal(1, await verification.AssignmentAuditLogs.CountAsync());
        Assert.Equal(1, await verification.OutboxMessages.CountAsync());
    }

    [Fact]
    public async Task Batch_TerminateAfterReplacement_RetriesOnlyTheChangedParticipation()
    {
        await SeedAsync();
        await SeedReplacementAssessorAsync();
        var secondId = await AddParticipationAsync("S002");

        var created = await ExecuteBatchAsync("/api/assignments",
            CreateBatchItem(_participationId),
            CreateBatchItem(secondId));

        var firstId = Assert.IsType<Guid>(created.Results.First().AssignmentId);
        var originalId = Assert.IsType<Guid>(created.Results.Last().AssignmentId);

        // A replacement is committed after the termination selection was made.
        var change = await ExecuteBatchAsync("/api/assignments/replace",
            ReplaceBatchItem(secondId, originalId));
        var replacementId = Assert.IsType<Guid>(Assert.Single(change.Results).AssignmentId);
        Assert.NotEqual(originalId, replacementId);

        var result = await ExecuteBatchAsync("/api/assignments/terminate",
            TerminateBatchItem(_participationId, firstId),
            TerminateBatchItem(secondId, originalId));

        Assert.Equal(1, result.Summary.ProcessedCount);
        Assert.Equal(1, result.Summary.FailedCount);
        Assert.Equal("processed", result.Results.First().Status);
        Assert.Equal(2L, result.Results.First().CurrentRevision);

        var failed = result.Results.Last();
        Assert.Equal("failed", failed.Status);
        Assert.Equal("revisionConflict", failed.ErrorCode);
        Assert.Equal(2L, failed.CurrentRevision);
        Assert.Equal(replacementId, failed.AssignmentId);

        await using (var snapshot = _api.CreateContext())
        {
            var active = await snapshot.Assignments.SingleAsync(x => x.EndedAt == null);
            Assert.Equal(replacementId, active.Id);
            Assert.Equal(secondId, active.ParticipationId);
            Assert.Equal(4, await snapshot.AssignmentAuditLogs.CountAsync());
            Assert.Equal(4, await snapshot.OutboxMessages.CountAsync());
        }

        // Confirm only the failed participation against its current relationship.
        var retry = await ExecuteBatchAsync("/api/assignments/terminate",
            TerminateBatchItem(secondId, replacementId, expectedRevision: 2));

        var retried = Assert.Single(retry.Results);
        Assert.Equal("processed", retried.Status);
        Assert.Equal(3L, retried.CurrentRevision);
        Assert.Null(retried.AssignmentId);

        await using var context = _api.CreateContext();
        Assert.False(await context.Assignments.AnyAsync(x => x.EndedAt == null));
        var revisions = await context.AssignmentRevisions.ToDictionaryAsync(x => x.ParticipationId, x => x.Revision);
        Assert.Equal(2L, revisions[_participationId]);
        Assert.Equal(3L, revisions[secondId]);
        Assert.Equal(5, await context.AssignmentAuditLogs.CountAsync());
        Assert.Equal(5, await context.OutboxMessages.CountAsync());
    }

    [Fact]
    public async Task Batch_DifferentSessions_ReturnsBadRequestWithoutChanges()
    {
        await SeedAsync();

        var secondSessionId = Guid.NewGuid();
        var secondParticipationId = Guid.NewGuid();

        await using (var context = _api.CreateContext())
        {
            context.AssessmentSessions.Add(new AssessmentSession
            {
                SessionId = secondSessionId,
                AssessmentId = _assessmentId,
                Type = AssessmentType.Scheduled,
                Status = AssessmentSessionStatus.Scheduled,
                StartsAt = DateTimeOffset.UtcNow.AddDays(7)
            });

            context.Participations.Add(new Participation
            {
                ParticipationId = secondParticipationId,
                StudentId = _studentId,
                SessionId = secondSessionId,
                Status = EnrollmentStatus.Enrolled,
                IsResit = true
            });

            await context.SaveChangesAsync();
        }

        SetIdempotencyKey();

        var request = new
        {
            items = new[]
            {
                CreateBatchItem(_participationId),
                CreateBatchItem(secondParticipationId)
            }
        };

        using var response = await _client.PostAsJsonAsync("/api/assignments", request);

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);

        using var json = JsonDocument.Parse(await response.Content.ReadAsStringAsync());

        var error = json.RootElement.GetProperty("error");

        Assert.Equal("invalidRequest", error.GetProperty("code").GetString());

        await AssertNoAssignmentChangesAsync();
    }
}