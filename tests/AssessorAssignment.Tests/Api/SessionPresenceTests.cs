using AssessorAssignment.Api.Access;
using AssessorAssignment.Api.Live;
using Microsoft.Extensions.Configuration;
using System.Collections.Concurrent;

namespace AssessorAssignment.Tests.Api;

public class SessionPresenceTests
{
    private static readonly IConfiguration Enabled = new ConfigurationBuilder().AddInMemoryCollection(
        new Dictionary<string, string?> { ["Demo:TechnologyColleagues"] = "true" }).Build();
    private static readonly IReadOnlyList<DemoUser> Users = DemoUserDirectory.GetAll(Enabled);
    private static readonly DemoUser Bas = Users[5], Jarno = Users[6];
    private readonly SessionPresence presence = new();
    private readonly Guid session = Guid.NewGuid();
    private readonly ConcurrentDictionary<string, PresenceUpdate> latest = new();
    private int checks;

    private Task Send(string id, PresenceUpdate update)
    {
        latest.AddOrUpdate(id, update, (_, old) => update.Version > old.Version ? update : old);
        return Task.CompletedTask;
    }

    private Task<bool> Open(string id, Guid? target, int visit = 1) =>
        presence.SetAsync(id, target, visit, (domain, requested) =>
        {
            Interlocked.Increment(ref checks);
            return Task.FromResult(domain == Bas.Domain.DomainId && requested != Guid.Empty);
        }, Send);

    [Fact]
    public void Demo_users_are_opt_in_and_share_the_existing_domain()
    {
        Assert.Equal(5, DemoUserDirectory.GetAll().Count);
        Assert.Equal(DemoUserDirectory.GetAll(), Users.Take(5));
        Assert.Equal(7, Users.Select(u => u.UserId).Distinct().Count());
        foreach (var user in Users.Skip(5))
        {
            Assert.Equal(Users[0].Domain, user.Domain);
            Assert.Null(DemoUserContext.ResolveId(user.UserId.ToString()).User);
            Assert.Equal(user, DemoUserContext.ResolveId(user.UserId.ToString(), Enabled).User);
        }
        Assert.Null(DemoUserContext.ResolveId(Guid.NewGuid().ToString(), Enabled).User);
    }

    [Fact]
    public async Task Peers_are_distinct_by_id_exclude_self_and_leave_with_last_tab()
    {
        presence.Connect("bas", Bas);
        await Open("bas", session);
        Assert.Empty(latest["bas"].Names);
        foreach (var tab in new[] { "one", "two", "three" })
        {
            presence.Connect(tab, Jarno);
            await Open(tab, session);
            Assert.Equal(["Bas"], latest[tab].Names);
            Assert.Equal(["Jarno"], latest["bas"].Names);
        }
        presence.Connect("different-id", Users[0] with { DisplayName = "Jarno" });
        await Open("different-id", session);
        Assert.Equal(["Jarno", "Jarno"], latest["bas"].Names);
        await presence.DisconnectAsync("different-id", Send);
        await presence.DisconnectAsync("one", Send);
        await Open("two", null, 2);
        Assert.Equal(["Jarno"], latest["bas"].Names);
        await Open("three", Guid.NewGuid(), 2);
        Assert.Empty(latest["bas"].Names);
        Assert.Empty(latest["three"].Names);
        await presence.DisconnectAsync("bas", Send);
        Assert.False(await Open("bas", session, 3));
    }

    [Fact]
    public async Task Repeated_commands_do_not_repeat_checks_or_expose_other_domains()
    {
        presence.Connect("a", Jarno);
        presence.Connect("b", Users[1]);
        presence.Connect("c", Users[0]);
        Assert.True(await Open("a", session));
        Assert.False(await Open("a", session));
        Assert.True(await Open("a", session, 2));
        Assert.Equal(1, checks);
        Assert.False(await Open("b", session));
        Assert.False(await Open("c", Guid.Empty));
        Assert.Single(latest);
        Assert.True(await Open("a", null, 3));
        Assert.True(await Open("a", null, 4));
        Assert.False(await Open("a", session, 2));
        await Open("c", session, 2);
        Assert.Empty(latest["c"].Names);
    }

    [Theory]
    [InlineData("move")]
    [InlineData("leave")]
    [InlineData("disconnect")]
    public async Task Delayed_authorization_cannot_undo_a_later_transition(string action)
    {
        presence.Connect("a", Jarno);
        presence.Connect("b", Bas);
        await Open("b", session);
        var source = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
        var delayed = presence.SetAsync("a", session, 1, (_, _) => source.Task, Send);
        if (action == "disconnect") await presence.DisconnectAsync("a", Send);
        else await Open("a", action == "leave" ? null : Guid.NewGuid(), 2);
        source.SetResult(true);
        Assert.False(await delayed);
        Assert.Empty(latest["b"].Names);
    }

    [Fact]
    public async Task Concurrent_arrivals_and_departures_leave_no_ghosts()
    {
        presence.Connect("observer", Users[0]);
        await Open("observer", session);
        var tabs = Enumerable.Range(1, 50).Select(n => n.ToString()).ToArray();
        await Task.WhenAll(tabs.Select(id => Task.Run(async () =>
        {
            presence.Connect(id, int.Parse(id) % 2 == 0 ? Bas : Jarno);
            await Open(id, session);
        })));
        Assert.Equal(["Bas", "Jarno"], latest["observer"].Names);
        await Task.WhenAll(tabs.Select(id => Task.Run(() => presence.DisconnectAsync(id, Send))));
        Assert.Empty(latest["observer"].Names);
        await presence.DisconnectAsync("observer", Send);
        presence.Connect("new", Bas);
        await Open("new", session);
        Assert.Empty(latest["new"].Names);
    }
}
