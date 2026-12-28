using AssessorAssignment.Api.Responses;
using Microsoft.EntityFrameworkCore;
using System.Net.Http.Json;

namespace AssessorAssignment.Tests.Api;

public sealed partial class AssignmentTests
{
    [Fact]
    public async Task Management_FailedReplacementThenSuccessfulReplacementAndTermination_PreservesHistory()
    {
        var originalId = await CreateActiveAssignmentAsync();

        SeedReplacementAssessor();

        var qualification = _api.Sources.AssessorQualifications
            .Single(q => q.AssessorId == _replacementAssessorId);

        qualification.IsQualified = false;

        var failedReplacement = await ReplaceAssignmentAsync(originalId, _replacementAssessorId);

        var failed = Assert.Single(failedReplacement.Results);

        Assert.Equal("failed", failed.Status);
        Assert.Equal("assessorNotQualified", failed.ErrorCode);

        await AssertOriginalAssignmentUnchangedAsync(originalId);

        var afterFailure = await GetManagementDetailsAsync();

        Assert.Equal(originalId, afterFailure.Participation.ActiveAssignment?.AssignmentId);
        Assert.Equal(1L, afterFailure.Participation.Revision);

        qualification.IsQualified = true;

        var replacement = await ReplaceAssignmentAsync(originalId, _replacementAssessorId, "replace", "Planning changed");

        var replaced = Assert.Single(replacement.Results);

        Assert.Equal("processed", replaced.Status);
        Assert.NotNull(replaced.AssignmentId);

        var replacementId = replaced.AssignmentId.Value;

        Assert.NotEqual(originalId, replacementId);

        var afterReplacement = await GetManagementDetailsAsync();

        Assert.Equal(replacementId, afterReplacement.Participation.ActiveAssignment?.AssignmentId);
        Assert.Equal(2L, afterReplacement.Participation.Revision);

        var termination = await TerminateAssignmentAsync(replacementId, "Assignment cancelled", 2);

        Assert.Equal("processed", Assert.Single(termination.Results).Status);

        var afterTermination = await GetManagementDetailsAsync();

        Assert.Null(afterTermination.Participation.ActiveAssignment);
        Assert.Equal(3L, afterTermination.Participation.Revision);
        Assert.Contains("assign", afterTermination.Participation.AvailableActions);

        await AssertManagementHistoryAsync(originalId, replacementId);
        await AssertManagementDatabaseAsync();
    }

    private async Task<DetailsResponse> GetManagementDetailsAsync()
    {
        var details = await _client.GetFromJsonAsync<DetailsResponse>($"/api/participations/{_participationId}");

        return Assert.IsType<DetailsResponse>(details);
    }

    private async Task AssertManagementHistoryAsync(Guid originalId, Guid replacementId)
    {
        var history = await GetHistoryAsync(_participationId);

        Assert.Equal(3L, history.Revision);
        Assert.Equal(2, history.Assignments.Count);
        Assert.Equal(3, history.Audit.Count);

        var original = Assert.Single(history.Assignments, a => a.AssignmentId == originalId);
        var replacement = Assert.Single(history.Assignments, a => a.AssignmentId == replacementId);

        Assert.Equal(_assessorId, original.Assessor.AssessorId);
        Assert.Equal(_replacementAssessorId, replacement.Assessor.AssessorId);

        Assert.Equal("Planning changed", original.EndReason);
        Assert.Equal("Assignment cancelled", replacement.EndReason);

        Assert.Equal(original.EndedAt, replacement.StartedAt);
        Assert.NotNull(replacement.EndedAt);

        var created = Assert.Single(history.Audit, a => a.Action == "created");
        var replaced = Assert.Single(history.Audit, a => a.Action == "replaced");
        var terminated = Assert.Single(history.Audit, a => a.Action == "terminated");

        Assert.Equal(originalId, created.AssignmentId);
        Assert.Equal(replacementId, replaced.AssignmentId);
        Assert.Equal(replacementId, terminated.AssignmentId);

        Assert.Equal(original.StartedAt, created.OccurredAt);
        Assert.Equal(replacement.StartedAt, replaced.OccurredAt);
        Assert.Equal(replacement.EndedAt, terminated.OccurredAt);
    }

    private async Task AssertManagementDatabaseAsync()
    {
        await using var db = _api.CreateContext();

        var assignments = await db.Assignments
            .Where(a => a.ParticipationId == _participationId)
            .ToListAsync();

        Assert.Equal(2, assignments.Count);

        Assert.All(assignments, assignment =>
        {
            Assert.NotNull(assignment.EndedAt);
            Assert.False(assignment.IsActive);
        });

        var revision = await db.AssignmentRevisions
            .SingleAsync(r => r.ParticipationId == _participationId);

        Assert.Equal(3L, revision.Revision);
        Assert.Equal(3, await db.AssignmentAuditLogs.CountAsync());
        Assert.Equal(3, await db.OutboxMessages.CountAsync());
    }

    [Theory]
    [InlineData(3)]
    [InlineData(20)]
    public async Task Management_PartialBulkFailure_RetriesOnlyFailedParticipation(int participantCount)
    {
        Seed();
        SeedReplacementAssessor();

        var participationIds = Enumerable.Range(1, participantCount - 1)
            .Select(index => AddParticipant(index))
            .Prepend(_participationId)
            .ToArray();

        var failedParticipationId = participationIds[participantCount / 2];

        var qualification = _api.Sources.AssessorQualifications
            .Single(q => q.AssessorId == _replacementAssessorId);

        qualification.IsQualified = false;

        var items = participationIds
            .Select(id => new
            {
                participationId = id,
                assessorId = id == failedParticipationId ? _replacementAssessorId : _assessorId,
                expectedRevision = 0L
            })
            .ToArray();

        var result = await ExecuteBatchAsync("/api/assignments", items);

        Assert.Equal(participantCount, result.Summary.TotalSubmitted);
        Assert.Equal(participantCount - 1, result.Summary.ProcessedCount);
        Assert.Equal(1, result.Summary.FailedCount);

        var failed = Assert.Single(result.Results, row => row.Status == "failed");

        Assert.Equal(failedParticipationId, failed.ParticipationId);
        Assert.Equal("assessorNotQualified", failed.ErrorCode);

        var successful = result.Results
            .Where(row => row.Status == "processed")
            .ToDictionary(row => row.ParticipationId, row => row.AssignmentId);

        Assert.Equal(participantCount - 1, successful.Count);

        var beforeRetry = await GetManagementRosterAsync();

        Assert.Equal(participantCount - 1, beforeRetry.Session.ValidAssignmentCount);
        Assert.Equal(1, beforeRetry.Session.MissingAssignmentCount);
        Assert.Equal("partiallyAssigned", beforeRetry.Session.Readiness);

        var pending = Assert.Single(beforeRetry.Items, p => p.ParticipationId == failedParticipationId);

        Assert.Null(pending.ActiveAssignment);
        Assert.Equal(0L, pending.Revision);

        qualification.IsQualified = true;

        var retryItem = new
        {
            participationId = pending.ParticipationId,
            assessorId = _replacementAssessorId,
            expectedRevision = pending.Revision
        };

        var retry = await ExecuteBatchAsync("/api/assignments", retryItem);

        Assert.NotEqual(result.RequestId, retry.RequestId);
        Assert.Equal(1, retry.Summary.TotalSubmitted);
        Assert.Equal(1, retry.Summary.ProcessedCount);
        Assert.Equal(0, retry.Summary.FailedCount);

        var retried = Assert.Single(retry.Results);

        Assert.Equal(failedParticipationId, retried.ParticipationId);
        Assert.Equal("processed", retried.Status);
        Assert.NotNull(retried.AssignmentId);

        var afterRetry = await GetManagementRosterAsync();

        Assert.Equal(participantCount, afterRetry.Session.ValidAssignmentCount);
        Assert.Equal(0, afterRetry.Session.MissingAssignmentCount);
        Assert.Equal("fullyAssigned", afterRetry.Session.Readiness);

        Assert.All(afterRetry.Items, participant =>
        {
            Assert.NotNull(participant.ActiveAssignment);
            Assert.Equal(1L, participant.Revision);

            if (participant.ParticipationId == failedParticipationId)
            {
                Assert.Equal(retried.AssignmentId, participant.ActiveAssignment.AssignmentId);
            }
            else
            {
                Assert.Equal(successful[participant.ParticipationId], participant.ActiveAssignment.AssignmentId);
            }
        });

        await AssertBulkManagementDatabaseAsync(participantCount);
    }

    private async Task<ParticipationsResponse> GetManagementRosterAsync()
    {
        var roster = await _client.GetFromJsonAsync<ParticipationsResponse>(Roster);

        return Assert.IsType<ParticipationsResponse>(roster);
    }

    private async Task AssertBulkManagementDatabaseAsync(int participantCount)
    {
        await using var db = _api.CreateContext();

        var assignments = await db.Assignments.ToListAsync();

        Assert.Equal(participantCount, assignments.Count);

        Assert.All(assignments, assignment => Assert.True(assignment.IsActive));

        Assert.Equal(participantCount, assignments.Select(a => a.ParticipationId).Distinct().Count());

        var revisions = await db.AssignmentRevisions.ToListAsync();

        Assert.Equal(participantCount, revisions.Count);

        Assert.All(revisions, revision => Assert.Equal(1L, revision.Revision));

        Assert.Equal(participantCount, await db.AssignmentAuditLogs.CountAsync());
        Assert.Equal(participantCount, await db.OutboxMessages.CountAsync());
    }
}