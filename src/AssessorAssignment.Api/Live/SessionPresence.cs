using AssessorAssignment.Api.Access;

namespace AssessorAssignment.Api.Live;

// Visit belongs to one browser connection. Version orders snapshots delivered concurrently.
public sealed record PresenceUpdate(long Visit, long Version, string[] Names);

public sealed class SessionPresence
{
    private sealed class Tab(DemoUser user)
    {
        public DemoUser User { get; } = user;
        public long Visit { get; set; }
        public long Version { get; set; }
        public Guid? SessionId { get; set; }
    }

    private sealed record Delivery(string Connection, PresenceUpdate Update);
    private readonly Dictionary<string, Tab> tabs = [];
    private readonly Lock sync = new();

    public void Connect(string connection, DemoUser user)
    {
        lock (sync) tabs.Add(connection, new(user));
    }

    public Task DisconnectAsync(string connection, Func<string, PresenceUpdate, Task> send)
    {
        Delivery[] updates;
        lock (sync)
        {
            if (!tabs.Remove(connection, out var tab)) return Task.CompletedTask;
            updates = Leave(tab);
        }
        return Publish(updates, send);
    }

    public async Task<bool> SetAsync(string connection, Guid? sessionId, long visit,
        Func<Guid, Guid, Task<bool>> authorize, Func<string, PresenceUpdate, Task> send)
    {
        Tab tab;
        bool check;
        Delivery[] updates;
        lock (sync)
        {
            if (!tabs.TryGetValue(connection, out var current) || visit <= current.Visit) return false;
            tab = current;
            tab.Visit = visit;
            check = sessionId.HasValue && tab.SessionId != sessionId;
            updates = sessionId != tab.SessionId ? Leave(tab)
                : sessionId.HasValue ? Snapshot(tab.User.Domain.DomainId, sessionId.Value, connection) : [];
        }
        await Publish(updates, send);
        if (!check) return true;

        // A later visit, leave or disconnect invalidates a delayed source response.
        if (!await authorize(tab.User.Domain.DomainId, sessionId!.Value)) return false;
        lock (sync)
        {
            if (!tabs.TryGetValue(connection, out var current) || current != tab || tab.Visit != visit) return false;
            tab.SessionId = sessionId;
            var duplicate = tabs.Values.Any(t => t != tab && t.SessionId == sessionId && t.User.UserId == tab.User.UserId);
            updates = Snapshot(tab.User.Domain.DomainId, sessionId.Value, duplicate ? connection : null);
        }
        await Publish(updates, send);
        return true;
    }

    private Delivery[] Leave(Tab tab)
    {
        if (tab.SessionId is not { } session) return [];
        tab.SessionId = null;
        if (tabs.Values.Any(t => t.SessionId == session && t.User.UserId == tab.User.UserId)) return [];
        return Snapshot(tab.User.Domain.DomainId, session);
    }

    private Delivery[] Snapshot(Guid domain, Guid session, string? only = null)
    {
        var peers = tabs.Where(pair => pair.Value.SessionId == session &&
            pair.Value.User.Domain.DomainId == domain).ToArray();
        var people = peers.Select(p => p.Value.User).DistinctBy(u => u.UserId)
            .OrderBy(u => u.DisplayName, StringComparer.Ordinal).ToArray();
        return peers.Where(p => only is null || p.Key == only).Select(pair =>
        {
            var tab = pair.Value;
            var names = people.Where(u => u.UserId != tab.User.UserId).Select(u => u.DisplayName).ToArray();
            return new Delivery(pair.Key, new(tab.Visit, ++tab.Version, names));
        }).ToArray();
    }

    private static Task Publish(Delivery[] updates, Func<string, PresenceUpdate, Task> send) =>
        Task.WhenAll(updates.Select(item => send(item.Connection, item.Update)));
}
