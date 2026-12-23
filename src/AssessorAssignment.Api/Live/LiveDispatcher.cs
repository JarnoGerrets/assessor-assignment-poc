using AssessorAssignment.Infrastructure.Assignments;
using Microsoft.AspNetCore.SignalR;

namespace AssessorAssignment.Api.Live;

public sealed class LiveDispatcher(LiveDomains domains, IServiceScopeFactory scopes,
    IHubContext<AssignmentHub, IAssignmentClient> hub, ILogger<LiveDispatcher> logger)
    : BackgroundService, IScreenChangeQueue
{
    private readonly Lock sync = new();
    private readonly SemaphoreSlim available = new(0, 1);
    private HashSet<ScreenChange> pending = [];
    private long lastChange;

    public void Enqueue(ScreenChange change)
    {
        lock (sync)
        {
            lastChange = Environment.TickCount64;
            if (pending.Count == 0) available.Release();
            // Fall back to an identifier-free reread during sustained overload.
            if (pending.Count >= 1024) pending = [new ScreenChange.Overflow()];
            pending.Add(change);
        }
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        while (!stoppingToken.IsCancellationRequested)
        {
            await available.WaitAsync(stoppingToken);
            // Wait for a quiet interval but keep making progress through long fixture replays.
            var start = Environment.TickCount64;
            do
            {
                await Task.Delay(400, stoppingToken);
                lock (sync)
                {
                    if (Environment.TickCount64 - lastChange >= 350) break;
                }
            } while (Environment.TickCount64 - start < 2400);
            HashSet<ScreenChange> batch;
            lock (sync)
            {
                batch = pending;
                pending = [];
            }
            await Task.WhenAll(domains.Active().Select(domain => SendAsync(domain, batch, stoppingToken)));
        }
    }

    private async Task SendAsync(Guid domain, HashSet<ScreenChange> batch, CancellationToken ct)
    {
        ScreenUpdate? update;
        try
        {
            await using var scope = scopes.CreateAsyncScope();
            var impact = scope.ServiceProvider.GetRequiredService<LiveImpact>();
            update = await impact.ResolveAsync(domain, batch, ct);
        }
        catch (Exception ex) when (!ct.IsCancellationRequested)
        {
            logger.LogWarning("Cannot determine screen impact: {Failure}", ex.GetType().Name);
            update = LiveImpact.Fallback(domain, batch);
        }
        if (update is null) return;
        try
        {
            await hub.Clients.Group(domain.ToString()).Changed(update).WaitAsync(TimeSpan.FromSeconds(5), ct);
        }
        catch (Exception ex) when (!ct.IsCancellationRequested)
        {
            logger.LogWarning("Screen notification failed: {Failure}", ex.GetType().Name);
        }
    }
}
