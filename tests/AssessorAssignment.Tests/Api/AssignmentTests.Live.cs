using AssessorAssignment.Api.Access;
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
        Assert.Empty((await impact.ResolveAsync(domain, changes, default))!.SessionIds);
        changes.Add(new ScreenChange.Student());
        Assert.Empty((await impact.ResolveAsync(other.DomainId, changes, default))!.SessionIds);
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
