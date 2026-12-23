using Azure.Messaging.ServiceBus;
using AssessorAssignment.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;

namespace AssessorAssignment.Infrastructure.Messaging;

public static class SourceProcessorOptions
{
    public static ServiceBusProcessorOptions Create() => new()
    {
        AutoCompleteMessages = false,
        MaxConcurrentCalls = 1,
        PrefetchCount = 0
    };
}

public interface IIncomingMessageHandler
{
    Task HandleAsync(string json, Func<CancellationToken, Task> complete,
        Func<string, CancellationToken, Task> deadLetter, CancellationToken ct);
}

public abstract class SourceListener<THandler>(string topic, ServiceBusClient client, IServiceScopeFactory scopes,
    ILogger logger, string invalidReason = "InvalidSourceEvent") : BackgroundService where THandler : class, IIncomingMessageHandler
{
    // StartAsync is deliberately gated: BackgroundService.ExecuteAsync runs asynchronously
    // in .NET 10 and cannot by itself enforce a startup prerequisite.
    public override async Task StartAsync(CancellationToken cancellationToken)
    {
        await using var scope = scopes.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<AssignmentDbContext>();
        if (!await db.Database.CanConnectAsync(cancellationToken) ||
            (await db.Database.GetPendingMigrationsAsync(cancellationToken)).Any())
            throw new InvalidOperationException("Initialise the assignment database with all EF migrations before starting source listeners.");
        await base.StartAsync(cancellationToken);
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        await using var processor = client.CreateProcessor(topic, "assignment-service", SourceProcessorOptions.Create());
        processor.ProcessMessageAsync += async args =>
        {
            await using var scope = scopes.CreateAsyncScope();
            try
            {
                await scope.ServiceProvider.GetRequiredService<THandler>().HandleAsync(
                    args.Message.Body.ToString(),
                    async ct =>
                    {
                        await args.CompleteMessageAsync(args.Message, ct);
                        logger.LogInformation("Completed {Topic} message {MessageId}", topic, args.Message.MessageId);
                    },
                    (reason, ct) => args.DeadLetterMessageAsync(args.Message, invalidReason, reason, ct),
                    args.CancellationToken);
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                // Avoid logging exception messages that may contain SQL parameters or payloads.
                logger.LogError("Source event processing failed: MessageId={MessageId}, Subject={Subject}, FailureType={FailureType}",
                    args.Message.MessageId, args.Message.Subject, ex.GetType().Name);
                // Leave settlement failures to the SDK. A lost lock after commit is safe on replay.
                if (ex is ServiceBusException) throw;
                var delay = TimeSpan.FromSeconds(Math.Min(16, 1 << Math.Min(args.Message.DeliveryCount, 4)));
                await Task.Delay(delay, args.CancellationToken);
                await args.AbandonMessageAsync(args.Message, cancellationToken: args.CancellationToken);
            }
        };
        processor.ProcessErrorAsync += args =>
        {
            logger.LogError("Source processor failure: Entity={Entity}, Operation={Operation}, FailureType={FailureType}",
                args.EntityPath, args.ErrorSource, args.Exception.GetType().Name);
            return Task.CompletedTask;
        };
        await processor.StartProcessingAsync(stoppingToken);
        try { await Task.Delay(Timeout.Infinite, stoppingToken); }
        catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested) { }
        finally { await processor.StopProcessingAsync(CancellationToken.None); }
    }
}
