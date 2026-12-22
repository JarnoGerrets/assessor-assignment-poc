using AssessorAssignment.Api.Responses;
using AssessorAssignment.Contracts.Common;
using AssessorAssignment.Contracts.Outgoing;
using AssessorAssignment.Domain.Enums;
using AssessorAssignment.Infrastructure.Persistence.Entities;
using Microsoft.EntityFrameworkCore;
using System.Net;
using System.Net.Http.Json;

namespace AssessorAssignment.Tests.Api;

public sealed partial class AssignmentTests
{
    private readonly Guid _replacementAssessorId = Guid.NewGuid();

    private async Task SeedReplacementAssessorAsync()
    {
        await using var context = _api.CreateContext();

        context.Assessors.Add(new Assessor
        {
            AssessorId = _replacementAssessorId,
            EmployeeNumber = "A002",
            FirstName = "Replacement",
            LastName = "Assessor",
            IsCertified = true
        });

        context.AssessorQualifications.Add(new AssessorQualification
        {
            AssessorId = _replacementAssessorId,
            AssessmentId = _assessmentId,
            IsQualified = true
        });

        await context.SaveChangesAsync();
    }

    private async Task<Guid> CreateActiveAssignmentAsync()
    {
        await SeedAsync();
        SetIdempotencyKey();

        var result = await CreateAssignmentAsync();
        var row = Assert.Single(result.Results);

        Assert.Equal("processed", row.Status);
        Assert.NotNull(row.AssignmentId);

        return row.AssignmentId.Value;
    }

    private async Task<CommandResult> ReplaceAssignmentAsync(Guid assignmentId, Guid assessorId, string kind = "replace", string reason = "Planning changed", long expectedRevision = 1)
    {
        SetIdempotencyKey();

        var request = new
        {
            items = new[]
            {
                new
                {
                    participationId = _participationId,
                    replacementAssessorId = assessorId,
                    expectedActiveAssignmentId = assignmentId,
                    expectedRevision,
                    kind,
                    reason
                }
            }
        };

        using var response = await _client.PostAsJsonAsync("/api/assignments/replace", request);

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);

        return Assert.IsType<CommandResult>(await response.Content.ReadFromJsonAsync<CommandResult>());
    }

    [Theory]
    [InlineData("replace", AssignmentAction.Replaced)]
    [InlineData("correct", AssignmentAction.Corrected)]
    public async Task Replace_ValidRequest_PreservesHistoryAndCreatesNewAssignment(string kind, AssignmentAction expectedAction)
    {
        var originalId = await CreateActiveAssignmentAsync();

        await SeedReplacementAssessorAsync();

        var result = await ReplaceAssignmentAsync(originalId, _replacementAssessorId, kind);

        var row = Assert.Single(result.Results);

        Assert.Equal("processed", row.Status);
        Assert.Null(row.ErrorCode);
        Assert.Equal(2L, row.CurrentRevision);
        Assert.NotNull(row.AssignmentId);
        Assert.NotEqual(originalId, row.AssignmentId.Value);
        Assert.NotNull(row.Transfer);

        await using var context = _api.CreateContext();

        var assignments = await context.Assignments.ToListAsync();

        Assert.Equal(2, assignments.Count);

        var original = Assert.Single(assignments, x => x.Id == originalId);
        var replacement = Assert.Single(assignments, x => x.IsActive);

        Assert.False(original.IsActive);
        Assert.Equal("Planning changed", original.EndReason);
        Assert.Equal(_technology.UserId.ToString(), original.EndedBy);

        Assert.Equal(_replacementAssessorId, replacement.AssessorId);
        Assert.Equal(row.AssignmentId, replacement.Id);
        Assert.Equal(original.EndedAt, replacement.StartedAt);

        var audit = await context.AssignmentAuditLogs
            .SingleAsync(x => x.Action == expectedAction);

        Assert.Equal(replacement.Id, audit.AssignmentId);
        Assert.Equal("Planning changed", audit.Reason);
        Assert.Equal(_technology.UserId.ToString(), audit.PerformedBy);

        Assert.Equal(2, await context.AssignmentAuditLogs.CountAsync());
        Assert.Equal(2, await context.OutboxMessages.CountAsync());

        var revision = await context.AssignmentRevisions.SingleAsync();

        Assert.Equal(2L, revision.Revision);

        var message = await context.OutboxMessages.SingleAsync(x => x.Revision == 2);

        var envelope = EventJson.Deserialize<AssignmentStateChanged>(message.Payload);

        Assert.Equal(row.Transfer.EventId, message.EventId);
        Assert.Equal(replacement.Id, envelope.Data.ActiveAssignmentId);
        Assert.Equal(_replacementAssessorId, envelope.Data.AssessorId);
        Assert.True(envelope.Data.AssignmentRequirementMet);
    }

    [Fact]
    public async Task Replace_SameAssessor_ReturnsInvalidReplacementCandidate()
    {
        var originalId = await CreateActiveAssignmentAsync();

        var result = await ReplaceAssignmentAsync(originalId, _assessorId);

        var row = Assert.Single(result.Results);

        Assert.Equal("failed", row.Status);
        Assert.Equal("invalidReplacementCandidate", row.ErrorCode);

        await AssertOriginalAssignmentUnchangedAsync(originalId);
    }

    [Fact]
    public async Task Replace_StaleRevision_ReturnsRevisionConflict()
    {
        var originalId = await CreateActiveAssignmentAsync();

        await SeedReplacementAssessorAsync();

        var result = await ReplaceAssignmentAsync(originalId, _replacementAssessorId, expectedRevision: 0);

        var row = Assert.Single(result.Results);

        Assert.Equal("failed", row.Status);
        Assert.Equal("revisionConflict", row.ErrorCode);

        await AssertOriginalAssignmentUnchangedAsync(originalId);
    }

    [Fact]
    public async Task Replace_UnqualifiedAssessor_PreservesOriginalAssignment()
    {
        var originalId = await CreateActiveAssignmentAsync();

        await SeedReplacementAssessorAsync();

        await using (var context = _api.CreateContext())
        {
            var qualification = await context.AssessorQualifications
                .SingleAsync(x => x.AssessorId == _replacementAssessorId);

            qualification.IsQualified = false;

            await context.SaveChangesAsync();
        }

        var result = await ReplaceAssignmentAsync(originalId, _replacementAssessorId);

        var row = Assert.Single(result.Results);

        Assert.Equal("failed", row.Status);
        Assert.Equal("assessorNotQualified", row.ErrorCode);

        await AssertOriginalAssignmentUnchangedAsync(originalId);
    }

    [Fact]
    public async Task Replace_OutboxInsertFails_RollsBackOriginalAssignment()
    {
        var originalId = await CreateActiveAssignmentAsync();

        await SeedReplacementAssessorAsync();

        await using (var context = _api.CreateContext())
        {
            await context.Database.ExecuteSqlRawAsync("""
            CREATE TRIGGER FailOutbox AFTER INSERT ON OutboxMessages
            BEGIN
                SELECT RAISE(ABORT, 'Forced outbox failure');
            END;
            """);
        }

        var error = await Assert.ThrowsAsync<DbUpdateException>(
            () => ReplaceAssignmentAsync(originalId, _replacementAssessorId));

        Assert.Contains("Forced outbox failure", error.GetBaseException().Message);

        await AssertOriginalAssignmentUnchangedAsync(originalId);
    }

    private async Task AssertOriginalAssignmentUnchangedAsync(Guid originalId)
    {
        await using var context = _api.CreateContext();

        var assignment = await context.Assignments.SingleAsync();

        Assert.Equal(originalId, assignment.Id);
        Assert.Equal(_assessorId, assignment.AssessorId);
        Assert.True(assignment.IsActive);
        Assert.Null(assignment.EndedAt);

        Assert.Equal(1, await context.AssignmentAuditLogs.CountAsync());
        Assert.Equal(1, await context.OutboxMessages.CountAsync());

        var revision = await context.AssignmentRevisions.SingleAsync();

        Assert.Equal(1L, revision.Revision);
    }
}