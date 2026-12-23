using AssessorAssignment.Infrastructure.Assignments;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;

namespace AssessorAssignment.Infrastructure.Messaging;

public sealed class AssignmentPublisher(IServiceScopeFactory scopes, OutboxSignal signal, ILogger<AssignmentPublisher> logger)
    : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        while (!stoppingToken.IsCancellationRequested)
        {
            TimeSpan? delay;
            try
            {
                await using var scope = scopes.CreateAsyncScope();
                var batch = scope.ServiceProvider.GetRequiredService<AssignmentPublicationBatch>();
                delay = await batch.PublishAsync(stoppingToken);
            }
            catch (Exception ex) when (!stoppingToken.IsCancellationRequested)
            {
                // A failed acknowledgement write leaves even accepted sends eligible for replay.
                logger.LogError("Outbox processing failed ({FailureType})", ex.GetType().Name);
                delay = TimeSpan.FromSeconds(5);
            }
            if (delay.HasValue)
                await Task.Delay(delay.Value, stoppingToken);
            else
                await signal.WaitAsync(stoppingToken);
        }
    }
}
