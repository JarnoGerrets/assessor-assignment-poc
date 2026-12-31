using AssessorAssignment.Api.Responses;
using AssessorAssignment.Contracts.Common;
using AssessorAssignment.Contracts.Enums;
using AssessorAssignment.Contracts.Outgoing;
using AssessorAssignment.Domain.Enums;
using Microsoft.EntityFrameworkCore;
using System.Net;
using System.Net.Http.Json;
using System.Text.Json;

namespace AssessorAssignment.Tests.Api;

public sealed partial class AssignmentTests
{
    private async Task<CommandResult> TerminateAssignmentAsync(Guid assignmentId, string reason = "Assignment cancelled", long expectedRevision = 1)
    {
        SetIdempotencyKey();

        var request = new
        {
            items = new[]
            {
                new
                {
                    participationId = _participationId,
                    expectedActiveAssignmentId = assignmentId,
                    expectedRevision,
                    reason
                }
            }
        };

        using var response = await _client.PostAsJsonAsync("/api/assignments/terminate", request);

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);

        return Assert.IsType<CommandResult>(await response.Content.ReadFromJsonAsync<CommandResult>());
    }

    [Fact]
    public async Task Terminate_MissingStudentBlocksRosterAndDetailsAndIsRecheckedBeforeWriting()
    {
        var original = await CreateActiveAssignmentAsync();
        var source = _api.Sources;
        var student = Assert.Single(source.Students);
        Assert.Contains("terminate", (await GetManagementDetailsAsync()).Participation.AvailableActions);

        source.Students.Clear();
        var rejection = Assert.Single((await TerminateAssignmentAsync(original)).Results);
        Assert.Equal("missingSourceData", rejection.ErrorCode);
        Assert.Null(rejection.Student);
        await AssertOriginalAssignmentUnchangedAsync(original);

        var roster = await _client.GetFromJsonAsync<ParticipationsResponse>(Roster);
        var row = Assert.Single(roster!.Items);
        var detail = (await GetManagementDetailsAsync()).Participation;
        foreach (var item in new[] { row, detail })
        {
            Assert.Null(item.Student);
            Assert.Equal(original, item.ActiveAssignment?.AssignmentId);
            Assert.DoesNotContain("terminate", item.AvailableActions);
        }

        source.Students.Add(student);
        Assert.Contains("terminate", (await GetManagementDetailsAsync()).Participation.AvailableActions);
        var result = Assert.Single((await TerminateAssignmentAsync(original)).Results);
        Assert.Equal("processed", result.Status);
        Assert.Equal(2, result.CurrentRevision);
    }

    [Theory]
    [InlineData(EnrollmentStatus.Withdrawn, AssessmentSessionStatus.Scheduled)]
    [InlineData(EnrollmentStatus.Enrolled, AssessmentSessionStatus.Completed)]
    [InlineData(EnrollmentStatus.Enrolled, AssessmentSessionStatus.Cancelled)]
    public async Task Terminate_WithStudentPreservesExistingExceptions(EnrollmentStatus enrollment,
        AssessmentSessionStatus session)
    {
        var original = await CreateActiveAssignmentAsync();
        _api.Sources.Participations.Single().Status = enrollment;
        _api.Sources.AssessmentSessions.Single().Status = session;
        var row = (await GetManagementDetailsAsync()).Participation;
        Assert.Equal(["terminate"], row.AvailableActions);
        Assert.Equal("revisionConflict", Assert.Single((await TerminateAssignmentAsync(original, expectedRevision: 0)).Results).ErrorCode);
        Assert.Equal("processed", Assert.Single((await TerminateAssignmentAsync(original)).Results).Status);
    }

    [Fact]
    public async Task Terminate_ValidRequest_EndsAssignmentAndPreservesHistory()
    {
        var originalId = await CreateActiveAssignmentAsync();

        var result = await TerminateAssignmentAsync(originalId);

        var row = Assert.Single(result.Results);

        Assert.Equal("processed", row.Status);
        Assert.Null(row.ErrorCode);
        Assert.Null(row.AssignmentId);
        Assert.Equal(2L, row.CurrentRevision);
        Assert.NotNull(row.Transfer);

        await using var context = _api.CreateContext();

        var assignment = await context.Assignments.SingleAsync();

        Assert.Equal(originalId, assignment.Id);
        Assert.False(assignment.IsActive);
        Assert.NotNull(assignment.EndedAt);
        Assert.Equal("Assignment cancelled", assignment.EndReason);
        Assert.Equal(_technology.UserId.ToString(), assignment.EndedBy);

        var audit = await context.AssignmentAuditLogs
            .SingleAsync(x => x.Action == AssignmentAction.Terminated);

        Assert.Equal(originalId, audit.AssignmentId);
        Assert.Equal("Assignment cancelled", audit.Reason);

        Assert.Equal(2, await context.AssignmentAuditLogs.CountAsync());
        Assert.Equal(2, await context.OutboxMessages.CountAsync());

        var revision = await context.AssignmentRevisions.SingleAsync();

        Assert.Equal(2L, revision.Revision);

        var message = await context.OutboxMessages.SingleAsync(x => x.Revision == 2);

        var envelope = EventJson.Deserialize<AssignmentStateChanged>(message.Payload);

        Assert.Equal(row.Transfer.EventId, message.EventId);
        Assert.Null(envelope.Data.ActiveAssignmentId);
        Assert.Null(envelope.Data.AssessorId);
        Assert.False(envelope.Data.AssignmentRequirementMet);
    }

    [Theory]
    [InlineData("")]
    [InlineData("   ")]
    public async Task Terminate_BlankReason_ReturnsMissingTerminationReason(string reason)
    {
        var originalId = await CreateActiveAssignmentAsync();

        var result = await TerminateAssignmentAsync(originalId, reason);

        var row = Assert.Single(result.Results);

        Assert.Equal("failed", row.Status);
        Assert.Equal("missingTerminationReason", row.ErrorCode);

        await AssertOriginalAssignmentUnchangedAsync(originalId);
    }

    [Fact]
    public async Task Terminate_MissingReason_RejectsEntireRequest()
    {
        var originalId = await CreateActiveAssignmentAsync();

        SetIdempotencyKey();

        var request = new
        {
            items = new object[]
            {
                new
                {
                    participationId = _participationId,
                    expectedActiveAssignmentId = originalId,
                    expectedRevision = 1,
                    reason = "Valid reason"
                },
                new
                {
                    participationId = Guid.NewGuid(),
                    expectedActiveAssignmentId = Guid.NewGuid(),
                    expectedRevision = 1
                }
            }
        };

        using var response = await _client.PostAsJsonAsync("/api/assignments/terminate", request);

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);

        using var json = JsonDocument.Parse(await response.Content.ReadAsStringAsync());

        var error = json.RootElement.GetProperty("error");
        var detail = error.GetProperty("details")[0];

        Assert.Equal("invalidRequest", error.GetProperty("code").GetString());
        Assert.Equal("missingTerminationReason", detail.GetProperty("code").GetString());
        Assert.Equal("items[1].reason", detail.GetProperty("path").GetString());

        await AssertOriginalAssignmentUnchangedAsync(originalId);
    }

    [Fact]
    public async Task Terminate_WithoutActiveAssignment_ReturnsNoActiveAssignment()
    {
        Seed();

        var result = await TerminateAssignmentAsync(Guid.NewGuid(), expectedRevision: 0);

        var row = Assert.Single(result.Results);

        Assert.Equal("failed", row.Status);
        Assert.Equal("noActiveAssignment", row.ErrorCode);

        await AssertNoAssignmentChangesAsync();
    }

    [Fact]
    public async Task Terminate_ReassignAfterTermination_CreatesNewAssignmentAndPreservesHistory()
    {
        var originalId = await CreateActiveAssignmentAsync();

        var termination = await TerminateAssignmentAsync(originalId);

        var terminatedRow = Assert.Single(termination.Results);

        Assert.Equal("processed", terminatedRow.Status);
        Assert.Equal(2L, terminatedRow.CurrentRevision);

        SetIdempotencyKey();

        var result = await CreateAssignmentAsync(expectedRevision: 2);

        var row = Assert.Single(result.Results);

        Assert.Equal("processed", row.Status);
        Assert.Equal(3L, row.CurrentRevision);
        Assert.NotNull(row.AssignmentId);
        Assert.NotEqual(originalId, row.AssignmentId.Value);

        await using var context = _api.CreateContext();

        var assignments = await context.Assignments.ToListAsync();

        Assert.Equal(2, assignments.Count);

        var original = Assert.Single(assignments, x => x.Id == originalId);
        var active = Assert.Single(assignments, x => x.IsActive);

        Assert.False(original.IsActive);
        Assert.NotNull(original.EndedAt);

        Assert.Equal(row.AssignmentId, active.Id);
        Assert.Equal(_assessorId, active.AssessorId);
        Assert.Equal(_technology.UserId.ToString(), active.AssignedBy);

        Assert.Equal(3, await context.AssignmentAuditLogs.CountAsync());
        Assert.Equal(3, await context.OutboxMessages.CountAsync());

        var revision = await context.AssignmentRevisions.SingleAsync();

        Assert.Equal(3L, revision.Revision);

        var message = await context.OutboxMessages.SingleAsync(x => x.Revision == 3);

        var envelope = EventJson.Deserialize<AssignmentStateChanged>(message.Payload);

        Assert.Equal(active.Id, envelope.Data.ActiveAssignmentId);
        Assert.Equal(_assessorId, envelope.Data.AssessorId);
        Assert.True(envelope.Data.AssignmentRequirementMet);

        var audit = await context.AssignmentAuditLogs
            .SingleAsync(x => x.AssignmentId == active.Id);

        Assert.Equal(AssignmentAction.Created, audit.Action);
        Assert.Equal(active.AssignedBy, audit.PerformedBy);
        Assert.Equal(active.StartedAt, audit.PerformedAt);
    }

    [Fact]
    public async Task Terminate_IncorrectAssignmentId_ReturnsRevisionConflict()
    {
        var originalId = await CreateActiveAssignmentAsync();

        var result = await TerminateAssignmentAsync(Guid.NewGuid());

        var row = Assert.Single(result.Results);

        Assert.Equal("failed", row.Status);
        Assert.Equal("revisionConflict", row.ErrorCode);

        await AssertOriginalAssignmentUnchangedAsync(originalId);
    }
}
