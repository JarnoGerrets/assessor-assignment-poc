using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using AssessorAssignment.Api.Access;
using AssessorAssignment.Api.Responses;
using AssessorAssignment.Contracts.Enums;
using Microsoft.EntityFrameworkCore;

namespace AssessorAssignment.Tests.Api;

public sealed partial class AssignmentTests
{
    private string Roster => $"/api/sessions/{_sessionId}/participations";
    private string Candidates => $"/api/participations/{_participationId}/candidates";

    [Theory]
    [InlineData("withdrawn", "participationNotEnrolled")]
    [InlineData("cancelled", "sessionCancelled")]
    [InlineData("completed", "sessionCompleted")]
    [InlineData("student", "missingSourceData")]
    [InlineData("certification", "assessorNotCertified")]
    [InlineData("qualification", "assessorNotQualified")]
    [InlineData("profile", "assessorNotFound")]
    public async Task ConfirmationRechecksSourceAfterCandidateSelection(string change, string expected)
    {
        Seed();
        SetIdempotencyKey();
        var options = await _client.GetFromJsonAsync<CandidatesResponse>(Candidates);
        Assert.Equal(_assessorId, Assert.Single(options!.Items).AssessorId);

        var source = _api.Sources;
        switch (change)
        {
            case "withdrawn": source.Participations.Single().Status = EnrollmentStatus.Withdrawn; break;
            case "cancelled": source.AssessmentSessions.Single().Status = AssessmentSessionStatus.Cancelled; break;
            case "completed": source.AssessmentSessions.Single().Status = AssessmentSessionStatus.Completed; break;
            case "student": source.Students.Clear(); break;
            case "certification": source.Assessors.Single().IsCertified = false; break;
            case "qualification": source.AssessorQualifications.Single().IsQualified = false; break;
            case "profile": source.Assessors.Clear(); break;
        }

        Assert.Equal(expected, Assert.Single((await CreateAssignmentAsync()).Results).ErrorCode);
        await AssertNoAssignmentChangesAsync();
    }

    [Fact]
    public async Task ProgressAndRosterReflectRevocationAndRedactLostProfileWithoutLosingHistory()
    {
        var original = await CreateActiveAssignmentAsync();
        SeedReplacementAssessor();
        var source = _api.Sources;
        var options = await _client.GetFromJsonAsync<CandidatesResponse>(Candidates + "?purpose=correct");
        Assert.Equal(_replacementAssessorId, Assert.Single(options!.Items).AssessorId);

        source.AssessorQualifications.First().IsQualified = false;
        var progress = await _client.GetFromJsonAsync<SessionsResponse>("/api/sessions?readiness=notAssigned");
        var session = Assert.Single(progress!.Items);
        Assert.Equal(0, session.ValidAssignmentCount);
        Assert.Equal(1, session.MissingAssignmentCount);
        var invalid = await _client.GetFromJsonAsync<ParticipationsResponse>(Roster);
        Assert.Equal("invalid", Assert.Single(invalid!.Items).AssignmentValidity);

        source.AssessorQualifications.RemoveAt(0);
        var unavailable = await _client.GetFromJsonAsync<SessionsResponse>("/api/sessions");
        Assert.Equal("unavailable", Assert.Single(unavailable!.Items).Readiness);
        var list = await _client.GetFromJsonAsync<ParticipationsResponse>(Roster);
        var row = Assert.Single(list!.Items);
        Assert.Equal("unavailable", row.AssignmentValidity);
        Assert.Equal(original, row.ActiveAssignment!.AssignmentId);
        Assert.Null(row.ActiveAssignment.Assessor.EmployeeNumber);
        Assert.Null(row.ActiveAssignment.Assessor.AssessorId);
        Assert.Equal("Beoordelaar niet meer beschikbaar", row.ActiveAssignment.Assessor.DisplayName);
        Assert.Contains("replace", row.AvailableActions);
        Assert.Contains("terminate", row.AvailableActions);
        var filtered = await _client.GetFromJsonAsync<ParticipationsResponse>(Roster + $"?assessorId={_assessorId}");
        Assert.Empty(filtered!.Items);

        var repair = Assert.Single((await ReplaceAssignmentAsync(original, _replacementAssessorId)).Results);
        Assert.Equal("processed", repair.Status);
        source.Participations.Single().Status = EnrollmentStatus.Withdrawn;
        source.Assessors.Clear();
        source.Paths.Clear();
        var ended = await TerminateAssignmentAsync(repair.AssignmentId!.Value, expectedRevision: 2);
        Assert.Equal("processed", Assert.Single(ended.Results).Status);
        Assert.EndsWith("/participations/lookup", Assert.Single(source.Paths));

        await using var db = _api.CreateContext();
        Assert.Equal(_assessorId, (await db.Assignments.SingleAsync(a => a.Id == original)).AssessorId);
        Assert.Equal(2, await db.Assignments.CountAsync(a => a.EndedAt != null));
        Assert.Equal(3, await db.AssignmentAuditLogs.CountAsync());
        Assert.Equal(3, await db.OutboxMessages.CountAsync());
    }

    private Guid AddParticipant(int index, Guid? sessionId = null)
    {
        var student = new Student
        {
            StudentId = Guid.NewGuid(), StudentNumber = $"EX-{index}", FirstName = "Test", LastName = "Student"
        };
        _api.Sources.Students.Add(student);
        var id = Guid.NewGuid();
        _api.Sources.Participations.Add(new Participation
        {
            ParticipationId = id, StudentId = student.StudentId,
            SessionId = sessionId ?? _sessionId, Status = EnrollmentStatus.Enrolled
        });
        return id;
    }

    private object Batch(IEnumerable<Guid> ids) => new
    {
        items = ids.Select(id => new { participationId = id, assessorId = _assessorId, expectedRevision = 0 }).ToArray()
    };

    [Fact]
    public async Task ThreeHundredValidRowsUseTwoHttpRequestsAndPreserveOrder()
    {
        Seed();
        SetIdempotencyKey();
        var ids = Enumerable.Range(1, 299).Select(i => AddParticipant(i)).Prepend(_participationId).ToArray();
        var route = $"/api/sessions/{_sessionId}/candidates?purpose=assign";
        var group = await _client.GetFromJsonAsync<JsonElement>(route);
        var available = group.GetProperty("items").Deserialize<CandidatesResponse[]>(JsonSerializerOptions.Web)!;
        Assert.Equal(300, group.GetProperty("totalCount").GetInt32());
        Assert.Equal(ids.Order(), available.Select(row => row.ParticipationId).Order());
        Assert.All(available, row =>
        {
            Assert.Equal("assign", row.Purpose);
            Assert.Null(row.UnavailableReason);
            Assert.Null(row.ActiveAssignmentId);
            Assert.Equal(0, row.CurrentRevision);
            Assert.Equal(_assessorId, Assert.Single(row.Items).AssessorId);
        });
        Assert.Equal(2, _api.Sources.Paths.Count);
        _api.Sources.Paths.Clear();
        using var response = await _client.PostAsJsonAsync("/api/assignments", Batch(ids));
        var result = await response.Content.ReadFromJsonAsync<CommandResult>();
        Assert.Equal(300, result!.Summary.ProcessedCount);
        Assert.Single(_api.Notifications.Items);
        Assert.Collection(_api.Sources.Paths,
            path => Assert.EndsWith("/participations/lookup", path),
            path => Assert.EndsWith("/qualifications/lookup", path));
        Assert.Equal(ids, result.Results.Select(row => row.ParticipationId));
        Assert.All(result.Results, (row, index) =>
        {
            Assert.Equal(index, row.RowIndex);
            Assert.Equal(index == 0 ? "S001" : $"EX-{index}", row.Student!.StudentNumber);
            Assert.Equal(1, row.CurrentRevision);
        });

        _api.Sources.Paths.Clear();
        var progress = await _client.GetFromJsonAsync<SessionsResponse>("/api/sessions");
        Assert.Equal(300, Assert.Single(progress!.Items).ValidAssignmentCount);
        Assert.Equal(2, _api.Sources.Paths.Count);
        _api.Sources.Paths.Clear();
        var roster = await _client.GetFromJsonAsync<ParticipationsResponse>(Roster);
        Assert.Equal(300, roster!.TotalCount);
        Assert.Equal(3, _api.Sources.Paths.Count);

        var assigned = await _client.GetFromJsonAsync<JsonElement>(route);
        Assert.All(assigned.GetProperty("items").Deserialize<CandidatesResponse[]>(JsonSerializerOptions.Web)!, row =>
        {
            Assert.Empty(row.Items);
            Assert.NotNull(row.ActiveAssignmentId);
            Assert.Equal(1, row.CurrentRevision);
            Assert.Equal("assignmentAlreadyExists", row.UnavailableReason);
        });

        SeedReplacementAssessor();
        _api.Sources.Paths.Clear();
        var changes = await _client.GetFromJsonAsync<JsonElement>($"/api/sessions/{_sessionId}/candidates?purpose=replace");
        Assert.Equal(300, changes.GetProperty("totalCount").GetInt32());
        var snapshots = changes.GetProperty("items").Deserialize<CandidatesResponse[]>(JsonSerializerOptions.Web)!;
        var assignments = result.Results.ToDictionary(r => r.ParticipationId);
        Assert.Equal(300, snapshots.Length);
        Assert.All(snapshots, snapshot =>
        {
            Assert.Equal(1, snapshot.CurrentRevision);
            Assert.Equal(assignments[snapshot.ParticipationId].AssignmentId, snapshot.ActiveAssignmentId);
            Assert.Equal(_replacementAssessorId, Assert.Single(snapshot.Items).AssessorId);
        });
        Assert.Equal(2, _api.Sources.Paths.Count);

        await using var db = _api.CreateContext();
        Assert.Equal(300, await db.Assignments.CountAsync());
        Assert.Equal(300, await db.AssignmentRevisions.CountAsync());
        Assert.Equal(300, await db.AssignmentAuditLogs.CountAsync());
        Assert.Equal(300, await db.OutboxMessages.CountAsync());
    }

    [Fact]
    public async Task HiddenAndDuplicateRowsDoNotPreventOtherRowsFromSucceeding()
    {
        Seed();
        SetIdempotencyKey();
        var business = DemoUserDirectory.GetAll().Single(u => u.Domain.Name == "Business").Domain;
        _api.Sources.EducationalDomains.Add(new EducationalDomain { DomainId = business.DomainId, Name = business.Name });
        var other = new Assessment
        {
            AssessmentId = Guid.NewGuid(), DomainId = business.DomainId, Code = "BUS", Name = "Business"
        };
        _api.Sources.Assessments.Add(other);
        var foreignSession = Guid.NewGuid();
        _api.Sources.AssessmentSessions.Add(new AssessmentSession { SessionId = foreignSession, AssessmentId = other.AssessmentId });
        var hidden = AddParticipant(2, foreignSession);
        var unknown = Guid.NewGuid();
        Guid[] ids = [hidden, _participationId, hidden, unknown, _participationId];
        using var response = await _client.PostAsJsonAsync("/api/assignments", Batch(ids));
        var result = await response.Content.ReadFromJsonAsync<CommandResult>();
        Assert.Equal(ids, result!.Results.Select(r => r.ParticipationId));
        Assert.Equal(["failed", "processed", "skipped", "failed", "skipped"], result.Results.Select(r => r.Status));
        Assert.All(result.Results.Where(r => r.ParticipationId != _participationId), r =>
        {
            Assert.Equal(r.Status == "skipped" ? "duplicateParticipation" : "resourceNotFound", r.ErrorCode);
            Assert.Null(r.AssignmentId);
            Assert.Null(r.Student);
            Assert.Null(r.Transfer);
            Assert.Null(r.CurrentRevision);
        });
        await using var db = _api.CreateContext();
        Assert.Equal(_participationId, (await db.Assignments.SingleAsync()).ParticipationId);
        Assert.Single(await db.AssignmentAuditLogs.ToListAsync());
        Assert.Single(await db.OutboxMessages.ToListAsync());
    }

    [Theory]
    [InlineData("student", 503, "sourceUnavailable")]
    [InlineData("assessor", 503, "sourceUnavailable")]
    [InlineData("timeout", 504, "sourceTimeout")]
    [InlineData("malformed", 502, "invalidSourceResponse")]
    [InlineData("incomplete", 502, "inconsistentSourceData")]
    public async Task PreparationFailureRejectsWholeBatch(string failure, int status, string code)
    {
        Seed();
        SetIdempotencyKey();
        var ids = new[] { _participationId, AddParticipant(2) };
        _api.Sources.Intercept = (request, _) =>
        {
            if (failure != "student" && !request.RequestUri!.AbsolutePath.EndsWith("/qualifications/lookup"))
                return Task.FromResult<HttpResponseMessage?>(null);

            var body = failure switch
            {
                "student" or "assessor" => throw new HttpRequestException("private"),
                "timeout" => throw new TaskCanceledException("private"),
                "malformed" => "private",
                "incomplete" => """{"items":[],"notFound":[]}""",
                _ => throw new InvalidOperationException()
            };
            return Task.FromResult<HttpResponseMessage?>(new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new StringContent(body, Encoding.UTF8, "application/json")
            });
        };

        using var response = await _client.PostAsJsonAsync("/api/assignments", Batch(ids));
        Assert.Equal(status, (int)response.StatusCode);
        var content = await response.Content.ReadAsStringAsync();
        Assert.DoesNotContain("private", content);
        using var json = JsonDocument.Parse(content);
        var error = json.RootElement.GetProperty("error");
        Assert.Equal(code, error.GetProperty("code").GetString());
        Assert.NotEqual(Guid.Empty, error.GetProperty("traceId").GetGuid());
        await AssertNoAssignmentChangesAsync();
    }

    [Fact]
    public async Task SourceFailureDoesNotTurnReadsIntoEmptyCollections()
    {
        Seed();
        _api.Sources.Intercept = (_, _) => throw new HttpRequestException("private");
        foreach (var route in new[] { "/api/sessions", Roster, Candidates })
        {
            using var response = await _client.GetAsync(route);
            Assert.Equal(HttpStatusCode.ServiceUnavailable, response.StatusCode);
            Assert.Contains("sourceUnavailable", await response.Content.ReadAsStringAsync());
        }
    }

    [Fact]
    public async Task CancellationDuringPreparationDoesNotWrite()
    {
        Seed();
        SetIdempotencyKey();
        using var cancellation = new CancellationTokenSource();
        var entered = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var cancelled = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        _api.Sources.Intercept = async (_, token) =>
        {
            entered.SetResult();
            try { await Task.Delay(Timeout.Infinite, token); }
            finally { cancelled.SetResult(); }
            return null;
        };
        var pending = _client.PostAsJsonAsync("/api/assignments", Batch([_participationId]), cancellation.Token);
        await entered.Task.WaitAsync(TimeSpan.FromSeconds(10));
        cancellation.Cancel();
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => pending);
        await cancelled.Task.WaitAsync(TimeSpan.FromSeconds(10));
        await AssertNoAssignmentChangesAsync();
    }
}
