using System.Text.Json.Serialization;
using AssessorAssignment.Api.Access;
using Microsoft.AspNetCore.SignalR;

namespace AssessorAssignment.Api.Live;

public interface IAssignmentClient
{
    Task Ready(bool sourceEventsConfigured);
    Task Changed(ScreenUpdate update);
}

// Empty sessionIds means reread the current view within the user's domain.
public sealed record ScreenUpdate(string Kind, Guid[] SessionIds,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)] bool Assessors = false);

public sealed class LiveDomains(bool sourceEventsConfigured)
{
    private readonly Dictionary<string, Guid> connections = [];
    public bool SourceEventsConfigured => sourceEventsConfigured;
    public void Add(string id, Guid domain) { lock (connections) connections[id] = domain; }
    public void Remove(string id) { lock (connections) connections.Remove(id); }
    public Guid[] Active() { lock (connections) return connections.Values.Distinct().ToArray(); }
}

public sealed class AssignmentHub(LiveDomains domains) : Hub<IAssignmentClient>
{
    public override async Task OnConnectedAsync()
    {
        var request = Context.GetHttpContext()!.Request;
        var (user, _) = DemoUserContext.ResolveId(request.Query["userId"]);
        if (user is null)
        {
            Context.Abort();
            return;
        }

        var domain = user.Domain.DomainId;
        await Groups.AddToGroupAsync(Context.ConnectionId, domain.ToString(), Context.ConnectionAborted);
        domains.Add(Context.ConnectionId, domain);
        // Handshake alone does not guarantee group membership. Close the initial HTTP race here.
        try { await Clients.Caller.Ready(domains.SourceEventsConfigured); }
        catch
        {
            domains.Remove(Context.ConnectionId);
            throw;
        }
    }

    public override Task OnDisconnectedAsync(Exception? exception)
    {
        domains.Remove(Context.ConnectionId);
        return Task.CompletedTask;
    }
}
