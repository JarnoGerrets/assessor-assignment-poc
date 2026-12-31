using AssessorAssignment.Api.Mappers;
using AssessorAssignment.Infrastructure.Assignments;
using AssessorAssignment.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;

namespace AssessorAssignment.Api.Live;

// HTTP derives the deadline directly. Only connected screens need a hint when it passes.
public sealed class FeedbackTimeoutNotifier(LiveDomains domains, IServiceScopeFactory scopes, TransferMapper transfers,
    ScreenChanges changes, TimeProvider clock, ILogger<FeedbackTimeoutNotifier> logger) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        var previous = clock.GetUtcNow() - transfers.FeedbackTimeout;
        using var timer = new PeriodicTimer(TimeSpan.FromSeconds(1), clock);
        while (await timer.WaitForNextTickAsync(stoppingToken))
        {
            var cutoff = clock.GetUtcNow() - transfers.FeedbackTimeout;
            try
            {
                if (domains.Active().Length > 0)
                {
                    await using var scope = scopes.CreateAsyncScope();
                    var db = scope.ServiceProvider.GetRequiredService<AssignmentDbContext>();
                    var expired = await (from m in db.OutboxMessages.AsNoTracking()
                                          join r in db.AssignmentRevisions on m.ParticipationId equals r.ParticipationId
                                          where m.Revision == r.Revision && m.FeedbackReceivedAt == null
                                              && m.PublishedAt > previous && m.PublishedAt <= cutoff
                                          select m).ToListAsync(stoppingToken);
                    foreach (var change in expired.Select(ScreenChange.FromTransfer).Distinct())
                        changes.Publish(change);
                }
                previous = cutoff;
            }
            catch (Exception ex) when (!stoppingToken.IsCancellationRequested)
            {
                logger.LogWarning("Feedback deadline check failed: {Failure}", ex.GetType().Name);
            }
        }
    }
}
