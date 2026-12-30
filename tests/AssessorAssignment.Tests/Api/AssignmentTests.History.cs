using AssessorAssignment.Api.Access;
using AssessorAssignment.Api.Responses;
using AssessorAssignment.Contracts.Enums;
using System.Net;
using System.Net.Http.Json;
using System.Text.Json;

namespace AssessorAssignment.Tests.Api;

public sealed partial class AssignmentTests
{
    private async Task<HistoryResponse> GetHistoryAsync(Guid participationId)
    {
        using var response = await _client.GetAsync($"/api/participations/{participationId}/history");

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);

        return Assert.IsType<HistoryResponse>(
            await response.Content.ReadFromJsonAsync<HistoryResponse>());
    }

    [Fact]
    public async Task History_WithoutAssignments_ReturnsEmptyHistory()
    {
        Seed();

        var history = await GetHistoryAsync(_participationId);

        Assert.Equal(_participationId, history.ParticipationId);
        Assert.Equal(0L, history.Revision);

        Assert.NotNull(history.Student);
        Assert.Equal(_studentId, history.Student.StudentId);

        Assert.Empty(history.Assignments);
        Assert.Empty(history.Audit);
    }

    [Fact]
    public async Task History_ActiveAssignment_ReturnsAssignmentAndAudit()
    {
        var assignmentId = await CreateActiveAssignmentAsync();

        var history = await GetHistoryAsync(_participationId);

        Assert.Equal(1L, history.Revision);

        var assignment = Assert.Single(history.Assignments);
        var audit = Assert.Single(history.Audit);

        Assert.Equal(assignmentId, assignment.AssignmentId);
        Assert.Equal(_participationId, assignment.ParticipationId);
        Assert.Equal(_assessorId, assignment.Assessor.AssessorId);

        Assert.Null(assignment.EndedAt);
        Assert.Null(assignment.EndedBy);
        Assert.Null(assignment.EndReason);

        Assert.Equal(_technology.UserId, assignment.AssignedBy.UserId);
        Assert.Equal("demoUser", assignment.AssignedBy.Type);

        Assert.Equal(assignmentId, audit.AssignmentId);
        Assert.Equal("created", audit.Action);
        Assert.Equal(_technology.UserId, audit.Actor.UserId);
        Assert.Equal(assignment.StartedAt, audit.OccurredAt);

        Assert.Null(audit.Reason);
        Assert.Null(audit.SourceEventId);
    }

    [Fact]
    public async Task History_CompleteLifecycle_PreservesAssignmentsAndAudit()
    {
        var originalId = await CreateActiveAssignmentAsync();

        SeedReplacementAssessor();

        var correction = await ReplaceAssignmentAsync(originalId, _replacementAssessorId, "correct", "Incorrect assessor");

        var corrected = Assert.Single(correction.Results);

        Assert.Equal("processed", corrected.Status);
        Assert.NotNull(corrected.AssignmentId);

        var replacement = await ReplaceAssignmentAsync(corrected.AssignmentId.Value, _assessorId, "replace", "Planning changed", 2);

        var replaced = Assert.Single(replacement.Results);

        Assert.Equal("processed", replaced.Status);
        Assert.NotNull(replaced.AssignmentId);

        var termination = await TerminateAssignmentAsync(replaced.AssignmentId.Value, "Assignment cancelled", 3);

        Assert.Equal("processed", Assert.Single(termination.Results).Status);

        var history = await GetHistoryAsync(_participationId);

        Assert.Equal(4L, history.Revision);
        Assert.Equal(3, history.Assignments.Count);
        Assert.Equal(4, history.Audit.Count);

        var original = Assert.Single(history.Assignments, x => x.AssignmentId == originalId);
        var correctionAssignment = Assert.Single(history.Assignments, x => x.AssignmentId == corrected.AssignmentId);
        var replacementAssignment = Assert.Single(history.Assignments, x => x.AssignmentId == replaced.AssignmentId);

        Assert.Equal(_assessorId, original.Assessor.AssessorId);
        Assert.Equal("Incorrect assessor", original.EndReason);

        Assert.Equal(_replacementAssessorId, correctionAssignment.Assessor.AssessorId);
        Assert.Equal("Planning changed", correctionAssignment.EndReason);

        Assert.Equal(_assessorId, replacementAssignment.Assessor.AssessorId);
        Assert.Equal("Assignment cancelled", replacementAssignment.EndReason);

        Assert.Equal(original.EndedAt, correctionAssignment.StartedAt);
        Assert.Equal(correctionAssignment.EndedAt, replacementAssignment.StartedAt);

        Assert.All(history.Assignments, assignment =>
        {
            Assert.NotNull(assignment.EndedAt);
            Assert.NotNull(assignment.EndedBy);
            Assert.Equal(_technology.UserId, assignment.AssignedBy.UserId);
            Assert.Equal(_technology.UserId, assignment.EndedBy.UserId);
        });

        var createdAudit = Assert.Single(history.Audit, x => x.Action == "created");
        var correctedAudit = Assert.Single(history.Audit, x => x.Action == "corrected");
        var replacedAudit = Assert.Single(history.Audit, x => x.Action == "replaced");
        var terminatedAudit = Assert.Single(history.Audit, x => x.Action == "terminated");

        Assert.Equal(originalId, createdAudit.AssignmentId);
        Assert.Equal(corrected.AssignmentId, correctedAudit.AssignmentId);
        Assert.Equal(replaced.AssignmentId, replacedAudit.AssignmentId);
        Assert.Equal(replaced.AssignmentId, terminatedAudit.AssignmentId);

        Assert.Equal(original.StartedAt, createdAudit.OccurredAt);
        Assert.Equal(correctionAssignment.StartedAt, correctedAudit.OccurredAt);
        Assert.Equal(replacementAssignment.StartedAt, replacedAudit.OccurredAt);
        Assert.Equal(replacementAssignment.EndedAt, terminatedAudit.OccurredAt);

        Assert.Null(createdAudit.Reason);
        Assert.Equal("Incorrect assessor", correctedAudit.Reason);
        Assert.Equal("Planning changed", replacedAudit.Reason);
        Assert.Equal("Assignment cancelled", terminatedAudit.Reason);

        Assert.All(history.Audit, audit =>
        {
            Assert.Equal("demoUser", audit.Actor.Type);
            Assert.Equal(_technology.UserId, audit.Actor.UserId);
            Assert.Equal(_technology.DisplayName, audit.Actor.DisplayName);
            Assert.Null(audit.SourceEventId);
        });
    }

    [Fact]
    public async Task History_MultipleChanges_ReturnsChronologicalOrder()
    {
        var originalId = await CreateActiveAssignmentAsync();

        SeedReplacementAssessor();

        var replacement = await ReplaceAssignmentAsync(originalId, _replacementAssessorId);

        var replaced = Assert.Single(replacement.Results);

        Assert.NotNull(replaced.AssignmentId);

        var termination = await TerminateAssignmentAsync(replaced.AssignmentId.Value, expectedRevision: 2);

        Assert.Equal("processed", Assert.Single(termination.Results).Status);

        var history = await GetHistoryAsync(_participationId);

        Assert.Equal(2, history.Assignments.Count);
        Assert.Equal(3, history.Audit.Count);

        var expectedAssignments = history.Assignments
            .OrderBy(x => x.StartedAt)
            .ThenBy(x => x.AssignmentId)
            .ToList();

        var expectedAudit = history.Audit
            .OrderBy(x => x.OccurredAt)
            .ThenBy(x => x.AuditId)
            .ToList();

        Assert.Equal(expectedAssignments, history.Assignments);
        Assert.Equal(expectedAudit, history.Audit);
    }

    [Fact]
    public async Task History_OutsideUserDomain_ReturnsResourceNotFound()
    {
        await CreateActiveAssignmentAsync();

        var business = DemoUserDirectory.GetAll()
            .Single(x => x.Domain.Name == "Business");

        _client.DefaultRequestHeaders.Remove("X-Demo-User-Id");
        _client.DefaultRequestHeaders.Add("X-Demo-User-Id", business.UserId.ToString());

        using var response = await _client.GetAsync($"/api/participations/{_participationId}/history");

        Assert.Equal(HttpStatusCode.NotFound, response.StatusCode);

        using var json = JsonDocument.Parse(await response.Content.ReadAsStringAsync());

        var error = json.RootElement.GetProperty("error");

        Assert.Equal("resourceNotFound", error.GetProperty("code").GetString());
    }

    [Fact]
    public async Task History_UnknownParticipation_ReturnsResourceNotFound()
    {
        Seed();

        using var response = await _client.GetAsync($"/api/participations/{Guid.NewGuid()}/history");

        Assert.Equal(HttpStatusCode.NotFound, response.StatusCode);

        using var json = JsonDocument.Parse(await response.Content.ReadAsStringAsync());

        var error = json.RootElement.GetProperty("error");

        Assert.Equal("resourceNotFound", error.GetProperty("code").GetString());
    }

    [Fact]
    public async Task History_ResitOfSameStudent_DoesNotExposeOriginalHistory()
    {
        var originalId = await CreateActiveAssignmentAsync();

        var resitSessionId = Guid.NewGuid();
        var resitParticipationId = Guid.NewGuid();

        _api.Sources.AssessmentSessions.Add(new AssessmentSession
        {
            SessionId = resitSessionId,
            AssessmentId = _assessmentId,
            Type = AssessmentType.Scheduled,
            Status = AssessmentSessionStatus.Scheduled,
            StartsAt = DateTimeOffset.UtcNow.AddDays(14)
        });

        _api.Sources.Participations.Add(new Participation
        {
            ParticipationId = resitParticipationId,
            StudentId = _studentId,
            SessionId = resitSessionId,
            Status = EnrollmentStatus.Enrolled,
            IsResit = true
        });

        var original = await GetHistoryAsync(_participationId);
        var resit = await GetHistoryAsync(resitParticipationId);

        Assert.NotNull(original.Student);
        Assert.NotNull(resit.Student);

        Assert.Equal(original.Student.StudentId, resit.Student.StudentId);
        Assert.NotEqual(original.ParticipationId, resit.ParticipationId);

        Assert.Equal(originalId, Assert.Single(original.Assignments).AssignmentId);
        Assert.Single(original.Audit);

        Assert.Equal(0L, resit.Revision);
        Assert.Empty(resit.Assignments);
        Assert.Empty(resit.Audit);
    }

    [Fact]
    public async Task History_FormerAssessorNameIsCurrentWithoutChangingTheAssignmentOrAudit()
    {
        var original = await CreateActiveAssignmentAsync();
        SeedReplacementAssessor();
        var replacement = Assert.Single((await ReplaceAssignmentAsync(original, _replacementAssessorId)).Results);
        var before = await GetHistoryAsync(_participationId);
        _api.Sources.Assessors.Single(person => person.AssessorId == _assessorId).FirstName = "Alex";
        var after = await GetHistoryAsync(_participationId);
        var former = Assert.Single(after.Assignments, entry => entry.AssignmentId == original);
        Assert.Equal("Alex Assessor", former.Assessor.DisplayName);
        Assert.NotEqual(before.Assignments.Single(entry => entry.AssignmentId == original).Assessor.DisplayName,
            former.Assessor.DisplayName);
        Assert.Equal(replacement.AssignmentId, (await GetManagementDetailsAsync()).Participation.ActiveAssignment?.AssignmentId);
        Assert.Equal(before.Revision, after.Revision);
        Assert.Equivalent(before.Audit, after.Audit, strict: true);
    }

    [Fact]
    public async Task History_HiddenAssessor_RedactsProfileAndKeepsAssignment()
    {
        var assignmentId = await CreateActiveAssignmentAsync();
        _api.Sources.AssessorQualifications.Clear();

        var history = await GetHistoryAsync(_participationId);
        var assignment = Assert.Single(history.Assignments);

        Assert.Equal(assignmentId, assignment.AssignmentId);
        Assert.Null(assignment.Assessor.AssessorId);
        Assert.Null(assignment.Assessor.EmployeeNumber);
        Assert.Equal("Beoordelaar niet meer beschikbaar", assignment.Assessor.DisplayName);
        Assert.Equal(assignmentId, Assert.Single(history.Audit).AssignmentId);
    }
}
