using System.Net;
using System.Net.Http.Json;
using AssessorAssignment.Api.Access;
using AssessorAssignment.Api.Responses;
using AssessorAssignment.Contracts.Enums;
using Microsoft.EntityFrameworkCore;

namespace AssessorAssignment.Tests.Api;

public sealed partial class AssignmentTests
{
    private sealed class DashboardClock : TimeProvider
    {
        public DateTimeOffset Now { get; set; } = DateTimeOffset.Parse("2026-12-18T10:00:00Z");
        public override DateTimeOffset GetUtcNow() => Now;
    }

    private async Task<DashboardClock> UseDashboardClock()
    {
        var clock = new DashboardClock();
        _api.Clock = clock;
        _client.Dispose();
        _client = await _api.RestartAsync();
        _client.DefaultRequestHeaders.Add("X-Demo-User-Id", _technology.UserId.ToString());
        return clock;
    }

    private async Task<DashboardResponse> Dashboard() =>
        Assert.IsType<DashboardResponse>(await _client.GetFromJsonAsync<DashboardResponse>("/api/dashboard"));

    private async Task<IReadOnlyList<SessionResponse>> Selection(string selection) =>
        (await _client.GetFromJsonAsync<SessionsResponse>("/api/sessions?selection=" + selection))!.Items;

    private async Task CheckTotals(int active, int? valid, int? missing, params string[] reasons)
    {
        var result = await Dashboard();
        Assert.Equal(1, result.SessionCount);
        Assert.Equal(active, result.ActiveAssignmentCount);
        Assert.Equal(valid, result.ValidAssignmentCount);
        Assert.Equal(missing, result.MissingAssignmentCount);
        Assert.Equal(valid is null ? "incomplete" : "complete", result.SourceInformation);
        Assert.Equal(reasons.Length > 0 ? 1 : 0, result.AttentionSessionCount);
        Assert.Equal(active > 0, (await Selection("active")).Any());
        Assert.Equal(missing > 0, (await Selection("missing")).Any());
        var attention = await Selection("attention");
        if (reasons.Length == 0) Assert.Empty(attention);
        else Assert.Equal(reasons, Assert.Single(attention).AttentionReasons);
    }

    [Fact]
    public async Task Dashboard_tracks_bulk_replacement_termination_and_filter_intersection()
    {
        Seed();
        var second = AddParticipant(2);
        var third = AddParticipant(3);
        await CheckTotals(0, 0, 3, "missing");
        SetIdempotencyKey();
        var first = Assert.Single((await CreateAssignmentAsync()).Results).AssignmentId!.Value;
        await CheckTotals(1, 1, 2, "missing");
        Assert.Single(await Selection("active&q=ict&readiness=partiallyAssigned"));
        Assert.Empty(await Selection("missing&q=other"));
        await ExecuteBatchAsync("/api/assignments", CreateBatchItem(second), CreateBatchItem(third));
        await CheckTotals(3, 3, 0);
        SeedReplacementAssessor();
        var next = Assert.Single((await ReplaceAssignmentAsync(first, _replacementAssessorId)).Results);
        await CheckTotals(3, 3, 0);
        await TerminateAssignmentAsync(next.AssignmentId!.Value, expectedRevision: 2);
        await CheckTotals(2, 2, 1, "missing");
    }

    [Fact]
    public async Task Dashboard_counts_invalid_and_withdrawn_active_rows_without_ending_them()
    {
        var id = await CreateActiveAssignmentAsync();
        var source = _api.Sources;
        source.AssessorQualifications.Single().IsQualified = false;
        await CheckTotals(1, 0, 1, "missing", "invalid");
        source.AssessorQualifications.Clear();
        await CheckTotals(1, null, null, "unavailable");
        source.Participations.Single().Status = EnrollmentStatus.Withdrawn;
        await CheckTotals(1, 0, 0, "invalid");
        await using var db = _api.CreateContext();
        Assert.Null((await db.Assignments.SingleAsync()).EndedAt);
        Assert.Single(await db.AssignmentAuditLogs.ToListAsync());
        await TerminateAssignmentAsync(id);
        await CheckTotals(0, 0, 0);
    }

    [Fact]
    public async Task Dashboard_uses_current_transfer_including_termination_and_exact_timeout()
    {
        var clock = await UseDashboardClock();
        var first = await CreateActiveAssignmentAsync();
        await using var db = _api.CreateContext();
        var message = await db.OutboxMessages.SingleAsync();
        message.PublishedAt = clock.Now;
        await db.SaveChangesAsync();
        await CheckTotals(1, 1, 0);
        clock.Now = clock.Now.AddSeconds(60);
        await CheckTotals(1, 1, 0, "unconfirmed");
        message.FeedbackReceivedAt = clock.Now;
        message.FeedbackError = "REJECTED";
        await db.SaveChangesAsync();
        await CheckTotals(1, 1, 0, "failed");
        SeedReplacementAssessor();
        var current = Assert.Single((await ReplaceAssignmentAsync(first, _replacementAssessorId)).Results);
        await CheckTotals(1, 1, 0);
        await TerminateAssignmentAsync(current.AssignmentId!.Value, expectedRevision: 2);
        _api.Sources.Participations.Single().Status = EnrollmentStatus.Withdrawn;
        var last = await db.OutboxMessages.SingleAsync(m => m.Revision == 3);
        last.LastError = "unavailable";
        await db.SaveChangesAsync();
        await CheckTotals(0, 0, 0, "failed");
        last.LastError = null;
        last.PublishedAt = last.FeedbackReceivedAt = clock.Now;
        await db.SaveChangesAsync();
        await CheckTotals(0, 0, 0);
    }

    [Fact]
    public async Task Dashboard_orders_mixed_future_sessions_and_never_sums_incomplete_data()
    {
        var clock = await UseDashboardClock();
        Seed();
        var sessions = _api.Sources.AssessmentSessions;
        sessions.Single().StartsAt = clock.Now;
        Guid Add(int? hours, bool submission = false, AssessmentSessionStatus status = AssessmentSessionStatus.Scheduled)
        {
            var date = hours.HasValue ? clock.Now.AddHours(hours.Value) : (DateTimeOffset?)null;
            var id = Guid.NewGuid();
            sessions.Add(new AssessmentSession { SessionId = id, AssessmentId = _assessmentId,
                Type = submission ? AssessmentType.Submission : AssessmentType.Scheduled, Status = status,
                Deadline = submission ? date : null, StartsAt = submission ? null : date });
            return id;
        }
        Add(-1);
        Add(null);
        Add(1, status: AssessmentSessionStatus.Cancelled);
        Add(1, status: AssessmentSessionStatus.Completed);
        var tie = new[] { Add(3), Add(3, true) }.Order().ToArray();
        var deadline = Add(2, true);
        var later = Add(4);
        var result = await Dashboard();
        Assert.Equal(clock.Now, result.AsOf);
        Assert.Equal(9, result.SessionCount);
        Assert.Equal(0, result.ActiveAssignmentCount);
        Assert.Null(result.ValidAssignmentCount);
        Assert.Null(result.MissingAssignmentCount);
        Assert.Equal(2, result.AttentionSessionCount);
        Assert.Equal([deadline, .. tie], result.UpcomingSessions.Select(s => s.SessionId));
        clock.Now = clock.Now.AddHours(3);
        Assert.Equal(later, Assert.Single((await Dashboard()).UpcomingSessions).SessionId);
        clock.Now = clock.Now.AddHours(1);
        Assert.Empty((await Dashboard()).UpcomingSessions);
    }

    [Fact]
    public async Task Dashboard_rejects_scope_overrides_and_recovers_after_outage()
    {
        Seed();
        foreach (var url in new[] { "/api/dashboard?domainId=x", "/api/sessions?selection=all",
            "/api/sessions?selection=active&selection=attention" })
            Assert.Equal(HttpStatusCode.BadRequest, (await _client.GetAsync(url)).StatusCode);
        _api.Sources.Intercept = (_, _) => Task.FromResult<HttpResponseMessage?>(new(HttpStatusCode.ServiceUnavailable));
        Assert.Equal(HttpStatusCode.ServiceUnavailable, (await _client.GetAsync("/api/dashboard")).StatusCode);
        _api.Sources.Intercept = null;
        await CheckTotals(0, 0, 1, "missing");
        _client.DefaultRequestHeaders.Clear();
        Assert.False((await _client.GetAsync("/api/dashboard")).IsSuccessStatusCode);
    }

    [Fact]
    public async Task Dashboard_scopes_all_five_users_even_with_non_enrolled_keys()
    {
        await CreateActiveAssignmentAsync();
        _api.Sources.Participations.Single().Status = EnrollmentStatus.Withdrawn;
        foreach (var user in DemoUserDirectory.GetAll())
        {
            var tech = user == _technology;
            if (!tech)
            {
                var source = _api.Sources;
                source.EducationalDomains.Add(new EducationalDomain { DomainId = user.Domain.DomainId, Name = user.Domain.Name });
                var assessment = Guid.NewGuid();
                var session = Guid.NewGuid();
                source.Assessments.Add(new Assessment { AssessmentId = assessment, DomainId = user.Domain.DomainId,
                    Name = "Example", Code = "TEST" });
                source.AssessmentSessions.Add(new AssessmentSession { SessionId = session, AssessmentId = assessment,
                    Type = AssessmentType.Scheduled, Status = AssessmentSessionStatus.Scheduled,
                    StartsAt = DateTimeOffset.Parse("2026-01-01T10:00:00Z") });
                AddParticipant(1, session);
            }
            _client.DefaultRequestHeaders.Clear();
            _client.DefaultRequestHeaders.Add("X-Demo-User-Id", user.UserId.ToString());
            var result = await Dashboard();
            Assert.Equal(user.Domain, result.Domain);
            Assert.Equal(1, result.SessionCount);
            Assert.Equal(tech ? 1 : 0, result.ActiveAssignmentCount);
            Assert.Equal(1, result.AttentionSessionCount);
            Assert.Equal(tech ? 0 : 1, result.MissingAssignmentCount);
            Assert.Equal(user.Domain, Assert.Single(await Selection("attention")).Domain);
        }
    }

    [Fact]
    public async Task Dashboard_distinguishes_empty_domain_from_missing_information()
    {
        Seed();
        _api.Sources.AssessmentSessions.Clear();
        var result = await Dashboard();
        Assert.Equal("complete", result.SourceInformation);
        Assert.Equal(0, result.SessionCount);
        Assert.Equal(0, result.MissingAssignmentCount);
        Assert.Equal(0, result.ActiveAssignmentCount);
        Assert.Equal(0, result.AttentionSessionCount);
        Assert.Empty(result.UpcomingSessions);
    }
}
