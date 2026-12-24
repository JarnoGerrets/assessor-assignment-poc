using System.Text.Json.Serialization;
using AssessorAssignment.Api.Access;
using AssessorAssignment.Infrastructure.Sources;
using Microsoft.AspNetCore.SignalR;

namespace AssessorAssignment.Api.Live;

public interface IAssignmentClient
{
    Task Ready(bool sourceEventsConfigured);
    Task Changed(ScreenUpdate update);
    Task PresenceChanged(PresenceUpdate update);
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

public sealed class AssignmentHub(LiveDomains domains, SessionPresence presence, IStudentSource students,
    IConfiguration configuration, ILogger<AssignmentHub> logger) : Hub<IAssignmentClient>
{
    public override async Task OnConnectedAsync()
    {
        var request = Context.GetHttpContext()!.Request;
        var (user, _) = DemoUserContext.ResolveId(request.Query["userId"], configuration);
        if (user is null)
        {
            Context.Abort();
            return;
        }

        var domain = user.Domain.DomainId;
        await Groups.AddToGroupAsync(Context.ConnectionId, domain.ToString(), Context.ConnectionAborted);
        domains.Add(Context.ConnectionId, domain);
        presence.Connect(Context.ConnectionId, user);
        // Handshake alone does not guarantee group membership. Close the initial HTTP race here.
        try { await Clients.Caller.Ready(domains.SourceEventsConfigured); }
        catch
        {
            domains.Remove(Context.ConnectionId);
            await presence.DisconnectAsync(Context.ConnectionId, SendAsync);
            throw;
        }
    }

    public Task<bool> SetSession(Guid? sessionId, long visit) =>
        presence.SetAsync(Context.ConnectionId, sessionId, visit, CanOpenAsync, SendAsync);

    private async Task<bool> CanOpenAsync(Guid domain, Guid sessionId)
    {
        try
        {
            var session = await students.GetSessionAsync(domain, sessionId, Context.ConnectionAborted);
            return !Context.ConnectionAborted.IsCancellationRequested &&
                session.SessionId == sessionId && session.Domain.DomainId == domain;
        }
        catch (SourceException) { return false; }
        catch (OperationCanceledException) { return false; }
    }

    private async Task SendAsync(string connection, PresenceUpdate update)
    {
        try { await Clients.Client(connection).PresenceChanged(update).WaitAsync(TimeSpan.FromSeconds(5)); }
        catch (Exception ex) { logger.LogWarning("Presence delivery failed: {Failure}", ex.GetType().Name); }
    }

    public override Task OnDisconnectedAsync(Exception? exception)
    {
        domains.Remove(Context.ConnectionId);
        return presence.DisconnectAsync(Context.ConnectionId, SendAsync);
    }
}
