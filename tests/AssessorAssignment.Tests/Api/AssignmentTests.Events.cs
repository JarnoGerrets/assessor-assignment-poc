using AssessorAssignment.Api.Responses;
using AssessorAssignment.Contracts.Common;
using AssessorAssignment.Contracts.Enums;
using AssessorAssignment.Contracts.Incoming;
using AssessorAssignment.Contracts.Outgoing;
using AssessorAssignment.Infrastructure.Assignments;
using AssessorAssignment.Infrastructure.Messaging;
using AssessorAssignment.Infrastructure.Sources;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using System.Net;
using System.Net.Http.Json;
using System.Text.Json.Nodes;

namespace AssessorAssignment.Tests.Api;

public sealed partial class AssignmentTests
{
    private static string Event<T>(T row) => EventJson.Serialize(new EventEnvelope<T>(
        Guid.NewGuid(), typeof(T).Name, 1, DateTimeOffset.UtcNow, "test-source", row));

    private string Withdrawal() => Event(new ParticipationUpserted(
        _participationId, _studentId, _sessionId, EnrollmentStatus.Withdrawn, false));

    private async Task Deliver(string json, bool assessor = false, bool invalid = false,
        bool loseAck = false, CancellationToken ct = default)
    {
        await using var scope = _api.Scope();
        var check = scope.ServiceProvider.GetRequiredService<AssignmentRevalidation>();
        var changes = scope.ServiceProvider.GetRequiredService<ScreenChanges>();
        SourceMessageHandler handler = assessor ? new AssessorMessageHandler(check, changes) : new StudentMessageHandler(check, changes);
        var settled = 0;
        await handler.HandleAsync(json, _ =>
        {
            Assert.False(invalid);
            if (loseAck) throw new IOException("lost lock");
            settled++;
            return Task.CompletedTask;
        }, (reason, _) =>
        {
            Assert.True(invalid, reason);
            settled++;
            return Task.CompletedTask;
        }, ct);
        Assert.Equal(1, settled);
    }

    [Fact]
    public async Task Validated_event_without_assignment_still_invalidates_the_screen()
    {
        await Deliver("{}", invalid: true);
        Assert.Empty(_api.Notifications.Items);
        await Deliver(Withdrawal());
        Assert.Equal(new ScreenChange.Participation(_participationId), Assert.Single(_api.Notifications.Items));
        Assert.Empty(_api.Sources.Paths);
    }

    [Fact]
    public async Task Notification_failure_cannot_fail_writes_or_settlement()
    {
        _api.Notifications.Fail = true;
        await CreateActiveAssignmentAsync();
        _api.Sources.Participations.Single().Status = EnrollmentStatus.Withdrawn;
        await Deliver(Withdrawal());
        await using var db = _api.CreateContext();
        Assert.Equal(2, await db.OutboxMessages.CountAsync());
        Assert.Equal(2, await db.AssignmentAuditLogs.CountAsync());
        Assert.Equal(2, (await db.AssignmentRevisions.SingleAsync()).Revision);
    }

    [Fact]
    public async Task Aborted_bulk_reports_previously_committed_session()
    {
        Seed();
        SetIdempotencyKey();
        var second = AddParticipant(2);
        await using var db = _api.CreateContext();
        await db.Database.ExecuteSqlRawAsync("""
            CREATE TRIGGER FailSecond BEFORE INSERT ON OutboxMessages
            FOR EACH ROW BEGIN IF (SELECT count(*) FROM OutboxMessages) = 1 THEN
                SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'second row fails'; END IF; END;
            """);
        await Assert.ThrowsAsync<DbUpdateException>(() =>
            _client.PostAsJsonAsync("/api/assignments", Batch([_participationId, second])));
        Assert.Equal(_participationId, (await db.Assignments.SingleAsync()).ParticipationId);
        Assert.Equal(new ScreenChange.Assignment(_technology.Domain.DomainId, _sessionId),
            Assert.Single(_api.Notifications.Items));
    }

    [Theory]
    [InlineData("withdrawal")]
    [InlineData("qualification")]
    [InlineData("certification")]
    public async Task Current_negative_fact_ends_once_even_after_lost_ack_and_restart(string kind)
    {
        var assignmentId = await CreateActiveAssignmentAsync();
        var source = _api.Sources;
        string json;
        if (kind == "withdrawal")
        {
            source.Participations.Single().Status = EnrollmentStatus.Withdrawn;
            json = Withdrawal();
        }
        else if (kind == "qualification")
        {
            source.AssessorQualifications.Single().IsQualified = false;
            json = Event(new AssessorQualificationUpserted(_assessorId, _assessmentId, false));
        }
        else
        {
            source.Assessors.Single().IsCertified = false;
            json = Event(new AssessorUpserted(_assessorId, "A001", "Test", "Staff", false));
        }

        var assessor = kind != "withdrawal";
        await Assert.ThrowsAsync<IOException>(() => Deliver(json, assessor, loseAck: true));
        using var restarted = await _api.RestartAsync();
        await Deliver(json, assessor);
        source.Participations.Single().Status = EnrollmentStatus.Enrolled;
        source.Assessors.Single().IsCertified = true;
        source.AssessorQualifications.Single().IsQualified = true;
        await Deliver(json, assessor);

        await using var db = _api.CreateContext();
        var ended = await db.Assignments.SingleAsync();
        Assert.Equal(assignmentId, ended.Id);
        Assert.Equal("system:source-revalidation", ended.EndedBy);
        Assert.NotNull(ended.EndedAt);
        Assert.Equal(2, (await db.AssignmentRevisions.SingleAsync()).Revision);
        Assert.Equal(2, await db.AssignmentAuditLogs.CountAsync());
        var audit = await db.AssignmentAuditLogs.SingleAsync(a => a.SourceEventId != null);
        Assert.Equal(JsonNode.Parse(json)!["eventId"]!.GetValue<Guid>(), audit.SourceEventId);
        Assert.Equal(ended.EndReason, audit.Reason);
        Assert.False(string.IsNullOrWhiteSpace(audit.Reason));
        Assert.Equal(ended.EndedAt, audit.PerformedAt);
        Assert.Equal(ended.EndedBy, audit.PerformedBy);
        Assert.Equal(2, await db.OutboxMessages.CountAsync());
        var message = await db.OutboxMessages.SingleAsync(m => m.Revision == 2);
        var envelope = EventJson.Deserialize<AssignmentStateChanged>(message.Payload);
        Assert.Equal(message.EventId, envelope.EventId);
        Assert.Equal(new AssignmentStateChanged(_participationId, _studentId, _sessionId, null, null, false, 2), envelope.Data);
        Assert.DoesNotContain("system:", message.Payload);
        Assert.DoesNotContain(ended.EndReason!, message.Payload);
    }

    [Fact]
    public async Task Unrelated_events_and_redelivery_without_active_row_skip_http()
    {
        Seed();
        await Deliver(Withdrawal());
        await Deliver(Event(new AssessorUpserted(_assessorId, "A001", "Test", "Staff", false)), true);
        await Deliver(Event(new StudentUpserted(_studentId, "S001", "Test", "Student")));
        Assert.Empty(_api.Sources.Paths);
        await using var db = _api.CreateContext();
        Assert.Empty(await db.AssignmentAuditLogs.ToListAsync());
    }

    [Fact]
    public async Task Delayed_negative_payloads_and_session_cancellation_do_not_prove_loss()
    {
        await CreateActiveAssignmentAsync();
        var old = Withdrawal();
        await Deliver(Event(new ParticipationUpserted(_participationId, _studentId, _sessionId, EnrollmentStatus.Enrolled, false)));
        await Deliver(old);
        await Deliver(Event(new AssessorQualificationUpserted(_assessorId, _assessmentId, false)), true);
        var session = _api.Sources.AssessmentSessions.Single();
        session.Status = AssessmentSessionStatus.Cancelled;
        await Deliver(Event(new AssessmentSessionUpserted(_sessionId, _assessmentId, session.Type,
            session.Status, session.StartsAt, null)));
        await using var db = _api.CreateContext();
        Assert.True((await db.Assignments.SingleAsync()).IsActive);
        Assert.Single(await db.OutboxMessages.ToListAsync());
    }

    [Theory]
    [InlineData("missing")]
    [InlineData("hidden")]
    [InlineData("unavailable")]
    [InlineData("forbidden")]
    [InlineData("no-flag")]
    public async Task Inconclusive_evidence_leaves_work_unsettled(string failure)
    {
        await CreateActiveAssignmentAsync();
        var sources = _api.Sources;
        if (failure == "missing") sources.Participations.Clear();
        if (failure == "hidden") sources.Assessors.Clear();
        if (failure == "no-flag") sources.AssessorQualifications.Clear();
        if (failure is "unavailable" or "forbidden")
            sources.Intercept = (_, _) => Task.FromResult<HttpResponseMessage?>(new HttpResponseMessage(
                failure == "forbidden" ? HttpStatusCode.Forbidden : HttpStatusCode.ServiceUnavailable));
        var json = Event(new AssessorQualificationUpserted(_assessorId, _assessmentId, false));
        await Assert.ThrowsAsync<SourceException>(() => Deliver(json, true));
        await using var db = _api.CreateContext();
        Assert.True((await db.Assignments.SingleAsync()).IsActive);
        Assert.Single(await db.OutboxMessages.ToListAsync());
    }

    [Fact]
    public async Task Transaction_failure_rolls_back_before_redelivery()
    {
        await CreateActiveAssignmentAsync();
        _api.Sources.Participations.Single().Status = EnrollmentStatus.Withdrawn;
        var json = Withdrawal();
        await using var db = _api.CreateContext();
        await db.Database.ExecuteSqlRawAsync("CREATE TRIGGER Fail BEFORE INSERT ON OutboxMessages FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'fail';");
        var before = _api.Notifications.Items.Count;
        await Assert.ThrowsAsync<DbUpdateException>(() => Deliver(json));
        Assert.Equal(before, _api.Notifications.Items.Count);
        Assert.True((await db.Assignments.AsNoTracking().SingleAsync()).IsActive);
        Assert.Equal(1, (await db.AssignmentRevisions.AsNoTracking().SingleAsync()).Revision);
        Assert.Single(await db.AssignmentAuditLogs.ToListAsync());
        await db.Database.ExecuteSqlRawAsync("DROP TRIGGER Fail");
        await Deliver(json);
        Assert.Equal(2, await db.OutboxMessages.CountAsync());
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task Withdrawal_committed_while_manual_source_read_waits_rejects_stale_command(bool replacing)
    {
        var original = await CreateActiveAssignmentAsync();
        SeedReplacementAssessor();
        var entered = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var resume = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        _api.Sources.Intercept = async (request, ct) =>
        {
            if (entered.Task.IsCompleted || (replacing && !request.RequestUri!.AbsolutePath.EndsWith("/qualifications/lookup"))) return null;
            entered.TrySetResult();
            await resume.Task.WaitAsync(ct);
            return null;
        };
        var manual = replacing ? ReplaceAssignmentAsync(original, _replacementAssessorId) : TerminateAssignmentAsync(original);
        await entered.Task.WaitAsync(TimeSpan.FromSeconds(10));
        _api.Sources.Participations.Single().Status = EnrollmentStatus.Withdrawn;
        await Deliver(Withdrawal()).WaitAsync(TimeSpan.FromSeconds(10));
        resume.SetResult();
        await using var db = _api.CreateContext();
        Assert.Empty(await db.Assignments.Where(a => a.EndedAt == null).ToListAsync());
        const int changes = 2;
        Assert.Equal("revisionConflict", Assert.Single((await manual).Results).ErrorCode);
        Assert.Equal(changes, (await db.AssignmentRevisions.SingleAsync()).Revision);
        Assert.Equal(changes, await db.AssignmentAuditLogs.CountAsync());
        Assert.Equal(changes, await db.OutboxMessages.CountAsync());
    }

    [Fact]
    public async Task Withdrawal_before_bulk_commit_is_visible_on_next_read_and_rechecked_on_redelivery()
    {
        Seed();
        SetIdempotencyKey();
        var resit = AddParticipant(1);
        _api.Sources.Participations.Last().StudentId = _studentId;
        _api.Sources.Participations.Last().IsResit = true;
        var read = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var resume = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        _api.Sources.Intercept = async (request, ct) =>
        {
            if (request.RequestUri!.AbsolutePath.EndsWith("/qualifications/lookup"))
            {
                read.SetResult();
                await resume.Task.WaitAsync(ct);
            }
            return null;
        };
        var batch = _client.PostAsJsonAsync("/api/assignments", Batch([_participationId, resit]));
        await read.Task.WaitAsync(TimeSpan.FromSeconds(10));
        _api.Sources.Participations.First().Status = EnrollmentStatus.Withdrawn;
        var signal = Withdrawal();
        await Deliver(signal);
        _api.Sources.Intercept = null;
        resume.SetResult();
        using var response = await batch;
        Assert.Equal(2, (await response.Content.ReadFromJsonAsync<CommandResult>())!.Summary.ProcessedCount);
        var roster = await _client.GetFromJsonAsync<ParticipationsResponse>(Roster);
        var withdrawn = Assert.Single(roster!.Items, x => x.ParticipationId == _participationId);
        Assert.NotNull(withdrawn.ActiveAssignment);
        Assert.Equal("withdrawn", withdrawn.EnrollmentStatus);
        Assert.Equal("invalid", withdrawn.AssignmentValidity);
        await Deliver(signal);
        await using var db = _api.CreateContext();
        Assert.Equal(resit, (await db.Assignments.SingleAsync(a => a.EndedAt == null)).ParticipationId);
        Assert.Equal(3, await db.OutboxMessages.CountAsync());
    }

    [Fact]
    public async Task Withdrawal_OnlyEndsAffectedParticipationForSameStudent()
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

        var result = await ExecuteBatchAsync("/api/assignments", CreateBatchItem(resitParticipationId));

        Assert.Equal(1, result.Summary.ProcessedCount);

        var resitAssignmentId = Assert.Single(result.Results).AssignmentId;

        Assert.NotNull(resitAssignmentId);

        var participation = _api.Sources.Participations
            .Single(p => p.ParticipationId == _participationId);

        participation.Status = EnrollmentStatus.Withdrawn;

        var message = Withdrawal();

        await Deliver(message);
        await Deliver(message);

        await using var db = _api.CreateContext();

        var original = await db.Assignments.SingleAsync(a => a.Id == originalId);
        var resit = await db.Assignments.SingleAsync(a => a.Id == resitAssignmentId.Value);

        Assert.NotNull(original.EndedAt);
        Assert.Equal("system:source-revalidation", original.EndedBy);
        Assert.Null(resit.EndedAt);

        Assert.Equal(2, await db.Assignments.CountAsync());

        var revisions = await db.AssignmentRevisions
            .ToDictionaryAsync(r => r.ParticipationId, r => r.Revision);

        Assert.Equal(2, revisions[_participationId]);
        Assert.Equal(1, revisions[resitParticipationId]);

        Assert.Equal(2, await db.AssignmentAuditLogs.CountAsync(a => a.AssignmentId == originalId));
        Assert.Equal(1, await db.AssignmentAuditLogs.CountAsync(a => a.AssignmentId == resitAssignmentId.Value));

        Assert.Equal(3, await db.OutboxMessages.CountAsync());
    }

    [Fact]
    public async Task Reenrollment_ReopensWorkWithoutRestoringEndedAssignment()
    {
        var assignmentId = await CreateActiveAssignmentAsync();

        var participation = _api.Sources.Participations.Single();

        participation.Status = EnrollmentStatus.Withdrawn;

        await Deliver(Withdrawal());

        var withdrawn = await _client.GetFromJsonAsync<SessionsResponse>("/api/sessions");

        var withdrawnSession = Assert.Single(withdrawn!.Items);

        Assert.Equal(0, withdrawnSession.EnrolledParticipantCount);
        Assert.Equal(0, withdrawnSession.ValidAssignmentCount);
        Assert.Equal(0, withdrawnSession.MissingAssignmentCount);
        Assert.Equal("noParticipants", withdrawnSession.Readiness);

        participation.Status = EnrollmentStatus.Enrolled;

        var reenrollment = Event(new ParticipationUpserted(
            _participationId, _studentId, _sessionId, EnrollmentStatus.Enrolled, false));

        await Deliver(reenrollment);

        var enrolled = await _client.GetFromJsonAsync<SessionsResponse>("/api/sessions");

        var enrolledSession = Assert.Single(enrolled!.Items);

        Assert.Equal(1, enrolledSession.EnrolledParticipantCount);
        Assert.Equal(0, enrolledSession.ValidAssignmentCount);
        Assert.Equal(1, enrolledSession.MissingAssignmentCount);
        Assert.Equal("notAssigned", enrolledSession.Readiness);

        await using var db = _api.CreateContext();

        var assignment = await db.Assignments.SingleAsync();

        Assert.Equal(assignmentId, assignment.Id);
        Assert.NotNull(assignment.EndedAt);

        Assert.Equal(2, (await db.AssignmentRevisions.SingleAsync()).Revision);
        Assert.Equal(2, await db.AssignmentAuditLogs.CountAsync());
        Assert.Equal(2, await db.OutboxMessages.CountAsync());
    }

    [Fact]
    public async Task Qualification_only_ends_matching_pairs_and_survives_partial_redelivery()
    {
        Seed();

        var second = AddParticipant(1);
        var other = AddParticipant(2);
        var otherAssessment = Guid.NewGuid();
        _api.Sources.Assessments.Add(new Assessment
        {
            AssessmentId = otherAssessment,
            DomainId = _technology.Domain.DomainId,
            Code = "B",
            Name = "Other"
        });
        var session = new AssessmentSession
        {
            SessionId = Guid.NewGuid(),
            AssessmentId = otherAssessment,
            Type = AssessmentType.Scheduled,
            Status = AssessmentSessionStatus.Scheduled
        };
        _api.Sources.AssessmentSessions.Add(session);
        _api.Sources.Participations.Last().SessionId = session.SessionId;
        _api.Sources.AssessorQualifications.Add(new AssessorQualification
        {
            AssessorId = _assessorId,
            AssessmentId = otherAssessment,
            IsQualified = true
        });
        var firstSession = await ExecuteBatchAsync("/api/assignments", CreateBatchItem(_participationId), CreateBatchItem(second));
        var otherSession = await ExecuteBatchAsync("/api/assignments", CreateBatchItem(other));

        Assert.Equal(2, firstSession.Summary.ProcessedCount);
        Assert.Equal(1, otherSession.Summary.ProcessedCount);

        _api.Sources.AssessorQualifications.First().IsQualified = false;
        var hidden = _api.Sources.Participations[1];
        _api.Sources.Participations.Remove(hidden);
        var json = Event(new AssessorQualificationUpserted(_assessorId, _assessmentId, false));
        await Assert.ThrowsAsync<SourceException>(() => Deliver(json, true));
        _api.Sources.Participations.Add(hidden);
        using var restarted = await _api.RestartAsync();
        await Deliver(json, true);
        await Deliver(json, true);
        await using var db = _api.CreateContext();
        Assert.Equal(other, (await db.Assignments.SingleAsync(a => a.EndedAt == null)).ParticipationId);
        Assert.Equal(2, await db.AssignmentAuditLogs.CountAsync(a => a.SourceEventId != null));
        Assert.Equal(5, await db.OutboxMessages.CountAsync());
    }

    [Fact]
    public async Task Cancelled_delivery_is_not_settled()
    {
        using var cancelled = new CancellationTokenSource();
        cancelled.Cancel();
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => Deliver(Withdrawal(), ct: cancelled.Token));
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
        var root = JsonNode.Parse(Event(new StudentUpserted(_studentId, "S", "Test", "Student")))!.AsObject();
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
        await Deliver(Event(new StudentUpserted(_studentId, "S", "Test", "Student")));
    }

    [Theory]
    [InlineData("status", "invalid")]
    [InlineData("status", "99")]
    [InlineData("status", null)]
    [InlineData("type", null)]
    public async Task Invalid_or_missing_session_enum_is_rejected(string field, string? value)
    {
        var root = JsonNode.Parse(Event(new AssessmentSessionUpserted(_sessionId, _assessmentId, AssessmentType.Scheduled, AssessmentSessionStatus.Scheduled, null, null)))!;
        if (value is null) root["data"]!.AsObject().Remove(field);
        else root["data"]![field] = value == "99" ? JsonValue.Create(99) : JsonValue.Create(value);
        await Deliver(root.ToJsonString(), invalid: true);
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
        var root = JsonNode.Parse(qualification
            ? Event(new AssessorQualificationUpserted(_assessorId, _assessmentId, true))
            : Event(new AssessorUpserted(_assessorId, "A", "Test", "Staff", true)))!;
        root["data"]!.AsObject().Remove(field);
        await Deliver(root.ToJsonString(), assessor: true, invalid: true);
    }
}
