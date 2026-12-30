using AssessorAssignment.Api.Access;
using AssessorAssignment.Contracts.Enums;
using AssessorAssignment.Contracts.Incoming;
using AssessorAssignment.Api.Live;
using AssessorAssignment.Infrastructure.Assignments;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Primitives;

namespace AssessorAssignment.Tests.Api;

public sealed partial class AssignmentTests
{
    [Fact]
    public void Live_identity_requires_exactly_one_known_demo_user()
    {
        var id = _technology.UserId.ToString();
        Assert.Null(DemoUserContext.ResolveId(StringValues.Empty).User);
        Assert.Null(DemoUserContext.ResolveId(new StringValues([id, id])).User);
        Assert.Null(DemoUserContext.ResolveId(_technology.Domain.DomainId.ToString()).User);
        Assert.Equal(_technology, DemoUserContext.ResolveId(id).User);
    }

    [Fact]
    public async Task Scope_comes_from_current_sources_even_without_assignments()
    {
        Seed();
        var domain = _technology.Domain.DomainId;
        var other = DemoUserDirectory.GetAll()[1].Domain;
        _api.Sources.EducationalDomains.Add(new EducationalDomain { DomainId = other.DomainId, Name = other.Name });
        await using var scope = _api.Scope();
        var impact = ActivatorUtilities.CreateInstance<LiveImpact>(scope.ServiceProvider);
        HashSet<ScreenChange> changes = [
            new ScreenChange.Participation(_participationId),
            new ScreenChange.Participation(AddParticipant(2))
        ];
        var update = await impact.ResolveAsync(domain, changes, default);
        Assert.Equal(_sessionId, Assert.Single(update!.SessionIds));
        Assert.Single(_api.Sources.Paths);
        Assert.Null(await impact.ResolveAsync(other.DomainId, changes, default));

        changes.Add(new ScreenChange.Assignment(domain, _sessionId));
        changes.Add(new ScreenChange.Session(_sessionId));
        changes.Add(new ScreenChange.Qualification(_assessorId, _assessmentId));
        Assert.Null(await impact.ResolveAsync(other.DomainId, changes, default));
        Assert.Equal(_sessionId, Assert.Single((await impact.ResolveAsync(domain, changes, default))!.SessionIds));
        changes.Add(new ScreenChange.Student(_studentId));
        Assert.Null(await impact.ResolveAsync(other.DomainId, changes, default));
    }

    [Fact]
    public async Task Student_uses_profile_key_and_includes_a_single_withdrawn_attempt()
    {
        Seed();
        _api.Sources.Participations.Single().Status = EnrollmentStatus.Withdrawn;
        await Deliver(Event(new StudentUpserted(_studentId, "S", "Test", "Changed")));
        var change = Assert.Single(_api.Notifications.Items);
        Assert.Equal(new ScreenChange.Student(_studentId), change);
        await using var scope = _api.Scope();
        var impact = ActivatorUtilities.CreateInstance<LiveImpact>(scope.ServiceProvider);
        var domain = _technology.Domain.DomainId;
        var update = await impact.ResolveAsync(domain, new HashSet<ScreenChange> { change }, default);
        Assert.Equal("roster", update!.Kind);
        Assert.Equal(_sessionId, Assert.Single(update.SessionIds));
        _api.Sources.Participations.Clear();
        Assert.Null(await impact.ResolveAsync(domain, new HashSet<ScreenChange> { change }, default));
    }

    [Fact]
    public async Task Candidate_scope_survives_revocation_and_skips_closed_sessions()
    {
        Seed();
        var domain = _technology.Domain.DomainId;
        await using var scope = _api.Scope();
        var impact = ActivatorUtilities.CreateInstance<LiveImpact>(scope.ServiceProvider);
        HashSet<ScreenChange> changes = [new ScreenChange.Assessor(_assessorId)];
        _api.Sources.Assessors.Single().IsCertified = false;
        var update = await impact.ResolveAsync(domain, changes, default);
        Assert.Equal("roster", update!.Kind);
        Assert.Equal(_sessionId, Assert.Single(update.SessionIds));
        Assert.Equal(2, _api.Sources.Paths.Count);
        var combined = await impact.ResolveAsync(domain, new HashSet<ScreenChange>(changes)
        {
            new ScreenChange.Assignment(domain, _sessionId)
        }, default);
        Assert.Equal("assignment", combined!.Kind);
        Assert.True(combined.Assessors);
        _api.Sources.AssessorQualifications.Clear();
        changes.Add(new ScreenChange.Qualification(_assessorId, _assessmentId));
        Assert.Equal(_sessionId, Assert.Single((await impact.ResolveAsync(domain, changes, default))!.SessionIds));
        _api.Sources.AssessmentSessions.Single().Status = AssessmentSessionStatus.Completed;
        var closed = await impact.ResolveAsync(domain, changes, default);
        Assert.Equal("assessors", closed!.Kind);
        Assert.Empty(closed.SessionIds);
        changes.Add(new ScreenChange.Assessment(domain, _assessmentId));
        Assert.Equal("source", (await impact.ResolveAsync(domain, changes, default))!.Kind);
    }

    [Fact]
    public async Task Staff_and_last_qualification_updates_reach_only_the_owning_domain_without_sessions()
    {
        Seed();
        var source = _api.Sources;
        source.AssessmentSessions.Clear();
        var other = DemoUserDirectory.GetAll()[1].Domain;
        source.EducationalDomains.Add(new EducationalDomain { DomainId = other.DomainId, Name = other.Name });
        await using var scope = _api.Scope();
        var impact = ActivatorUtilities.CreateInstance<LiveImpact>(scope.ServiceProvider);
        async Task Check(ScreenChange change)
        {
            HashSet<ScreenChange> batch = [change];
            var hint = await impact.ResolveAsync(_technology.Domain.DomainId, batch, default);
            Assert.Equal("assessors", hint!.Kind);
            Assert.Empty(hint.SessionIds);
            Assert.Null(await impact.ResolveAsync(other.DomainId, batch, default));
        }
        await Check(new ScreenChange.Assessor(_assessorId));
        var pair = new ScreenChange.Qualification(_assessorId, _assessmentId);
        await Check(pair);
        source.AssessorQualifications.Clear();
        await Check(pair);
    }

    [Fact]
    public async Task Revalidation_retains_exact_active_scope_even_if_candidate_is_missing()
    {
        await CreateActiveAssignmentAsync();
        _api.Notifications.Items.Clear();
        _api.Sources.AssessorQualifications.Clear();
        await Assert.ThrowsAsync<AssessorAssignment.Infrastructure.Sources.SourceException>(() =>
            Deliver(Event(new AssessorUpserted(_assessorId, "A", "Test", "Changed", true)), true));
        Assert.Contains(new ScreenChange.Incumbent(_technology.Domain.DomainId, _sessionId, true),
            _api.Notifications.Items);
    }

    [Fact]
    public async Task Staff_across_domains_resolves_independent_sessions_in_two_calls_per_domain()
    {
        Seed();
        var other = DemoUserDirectory.GetAll()[1].Domain;
        var source = _api.Sources;
        source.EducationalDomains.Add(new EducationalDomain { DomainId = other.DomainId, Name = other.Name });
        var assessment = Guid.NewGuid();
        var second = Guid.NewGuid();
        source.Assessments.Add(new Assessment { AssessmentId = assessment, DomainId = other.DomainId, Name = "Test", Code = "B" });
        source.AssessmentSessions.Add(new AssessmentSession { SessionId = second, AssessmentId = assessment,
            Type = AssessmentType.Scheduled, Status = AssessmentSessionStatus.Scheduled });
        AddParticipant(2, second);
        source.AssessorQualifications.Add(new AssessorQualification { AssessorId = _assessorId,
            AssessmentId = assessment, IsQualified = true });
        await using var scope = _api.Scope();
        var impact = ActivatorUtilities.CreateInstance<LiveImpact>(scope.ServiceProvider);
        HashSet<ScreenChange> batch = [new ScreenChange.Assessor(_assessorId)];
        for (var n = 0; n < 300; n++) batch.Add(new ScreenChange.Student(Guid.NewGuid()));
        Assert.Equal(second, Assert.Single((await impact.ResolveAsync(other.DomainId, batch, default))!.SessionIds));
        Assert.Equal(_sessionId, Assert.Single((await impact.ResolveAsync(_technology.Domain.DomainId, batch, default))!.SessionIds));
        Assert.Equal(4, source.Paths.Count);
        batch = [new ScreenChange.Qualification(_assessorId, _assessmentId)];
        Assert.Null(await impact.ResolveAsync(other.DomainId, batch, default));
    }

    [Fact]
    public async Task Local_signals_are_deduplicated_and_never_request_profiles()
    {
        await using var scope = _api.Scope();
        var impact = ActivatorUtilities.CreateInstance<LiveImpact>(scope.ServiceProvider);
        var domain = _technology.Domain.DomainId;
        HashSet<ScreenChange> batch = [new ScreenChange.Assignment(domain, _sessionId),
            new ScreenChange.Assignment(domain, _sessionId), new ScreenChange.Assignment(Guid.NewGuid(), Guid.NewGuid())];
        var update = await impact.ResolveAsync(domain, batch, default);
        Assert.Equal("assignment", update!.Kind);
        Assert.Equal(_sessionId, Assert.Single(update.SessionIds));
        Assert.Empty(_api.Sources.Paths);
    }
}
