using AssessorAssignment.Api.Responses;
using Microsoft.EntityFrameworkCore;

namespace AssessorAssignment.Tests.Api;

public sealed partial class AssignmentTests
{
    [Fact]
    public async Task Writer_MixedBatch_PreservesOrderAndStateOfFirstOccurrence()
    {
        var original = await CreateActiveAssignmentAsync();
        var stale = AddParticipant(2);
        var open = AddParticipant(3);

        var batch = await ExecuteBatchAsync("/api/assignments",
            CreateBatchItem(stale, expectedRevision: 1),
            CreateBatchItem(_participationId, expectedRevision: 1),
            CreateBatchItem(open),
            new { participationId = _participationId, assessorId = _replacementAssessorId, expectedRevision = 0 },
            CreateBatchItem(stale));

        Assert.Equal(new ResultSummary
        {
            TotalSubmitted = 5, FailedCount = 1, UnchangedCount = 1, ProcessedCount = 1, SkippedCount = 2
        }, batch.Summary);
        Assert.Equal([stale, _participationId, open, _participationId, stale], batch.Results.Select(r => r.ParticipationId));
        Assert.Equal(["failed", "unchanged", "processed", "skipped", "skipped"], batch.Results.Select(r => r.Status));
        Assert.Equal(["revisionConflict", null, null, "duplicateParticipation", "duplicateParticipation"],
            batch.Results.Select(r => r.ErrorCode));
        Assert.All(batch.Results, (row, index) => Assert.Equal(index, row.RowIndex));
        Assert.Equal(original, batch.Results[1].AssignmentId);
        Assert.Equal(original, batch.Results[3].AssignmentId);
        Assert.Equal(1, batch.Results[3].CurrentRevision);
        Assert.Equal(batch.Results[1].Transfer!.EventId, batch.Results[3].Transfer!.EventId);
        Assert.Null(batch.Results[4].AssignmentId);
        Assert.Equal(0, batch.Results[4].CurrentRevision);
        await AssertCreatedExactlyOnceAsync([_participationId, open]);
    }

    [Fact]
    public async Task Writer_CompetingErrors_PreservePrecedenceAcrossSourceAndLocalChecks()
    {
        var original = await CreateActiveAssignmentAsync();
        var other = Guid.NewGuid();
        _api.Sources.AssessorQualifications.Single().IsQualified = false;

        async Task AssertRejectedAsync(string code, Task<CommandResult> request)
        {
            var row = Assert.Single((await request).Results);
            Assert.Equal("failed", row.Status);
            Assert.Equal(code, row.ErrorCode);
            Assert.Equal(original, row.AssignmentId);
            Assert.Equal(1, row.CurrentRevision);
        }

        // The requested assessor is unavailable. Revision and incumbent still take precedence.
        await AssertRejectedAsync("revisionConflict", ExecuteBatchAsync("/api/assignments",
            new { participationId = _participationId, assessorId = other, expectedRevision = 0 }));
        await AssertRejectedAsync("assignmentAlreadyExists", ExecuteBatchAsync("/api/assignments",
            new { participationId = _participationId, assessorId = other, expectedRevision = 1 }));
        await AssertRejectedAsync("assessorNotQualified", CreateAssignmentAsync(expectedRevision: 1));

        await AssertRejectedAsync("revisionConflict", ReplaceAssignmentAsync(Guid.NewGuid(), _assessorId, reason: " "));
        await AssertRejectedAsync("missingTerminationReason", ReplaceAssignmentAsync(original, _assessorId, reason: " "));
        await AssertRejectedAsync("invalidReplacementCandidate", ReplaceAssignmentAsync(original, _assessorId));

        _api.Sources.Students.Clear();
        await AssertRejectedAsync("missingSourceData", TerminateAssignmentAsync(original, reason: " ", expectedRevision: 0));
        await AssertOriginalAssignmentUnchangedAsync(original);
    }

    [Fact]
    public async Task Writer_CorrectionFailsOnSuccessorInsert_RollsBackTheIntermediateClose()
    {
        var original = await CreateActiveAssignmentAsync();
        SeedReplacementAssessor();
        await using (var db = _api.CreateContext())
        {
            await db.Database.ExecuteSqlRawAsync("""
                CREATE TRIGGER FailSuccessor BEFORE INSERT ON Assignments
                FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Forced successor failure';
                """);
        }

        var error = await Assert.ThrowsAsync<DbUpdateException>(
            () => ReplaceAssignmentAsync(original, _replacementAssessorId, kind: "correct"));

        Assert.Contains("Forced successor failure", error.GetBaseException().Message);
        Assert.Single(_api.Notifications.Items);
        await AssertOriginalAssignmentUnchangedAsync(original);
    }
}
