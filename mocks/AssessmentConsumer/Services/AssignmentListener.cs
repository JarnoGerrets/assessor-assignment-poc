using Azure.Messaging.ServiceBus;
using AssessorAssignment.Contracts.Common;
using AssessorAssignment.Contracts.Enums;
using AssessorAssignment.Contracts.Outgoing;
using AssessorAssignment.Contracts.Feedback;

namespace AssessmentConsumer.Services;

public sealed class AssignmentListener(
    ServiceBusClient client,
    ConsumerState state,
    ILogger<AssignmentListener> logger
) : BackgroundService
{
    protected override async Task ExecuteAsync(
        CancellationToken stoppingToken)
    {
        await using var processor = client.CreateProcessor(
            "assignment-events",
            "assessment-consumer",
            new ServiceBusProcessorOptions
            {
                AutoCompleteMessages = false,
                MaxConcurrentCalls = 1
            });

        await using var sender =
            client.CreateSender("assignment-feedback");

        processor.ProcessMessageAsync += async args =>
        {
            EventEnvelope<AssignmentStateChanged> envelope;

            try
            {
                envelope =
                    EventJson.Deserialize<AssignmentStateChanged>(
                        args.Message.Body.ToString());

                if (envelope.EventType != "AssignmentStateChanged"
                    || envelope.SchemaVersion != 1
                    || envelope.Data is null
                    || envelope.EventId == Guid.Empty
                    || envelope.Data.ParticipationId == Guid.Empty
                    || envelope.Data.Revision < 1)
                {
                    throw new InvalidOperationException(
                        "Invalid assignment event.");
                }
            }
            catch (Exception ex) when (
                ex is System.Text.Json.JsonException
                or InvalidOperationException)
            {
                logger.LogWarning(ex, "Invalid assignment message.");

                await args.DeadLetterMessageAsync(
                    args.Message,
                    "InvalidMessage",
                    "Unsupported or invalid assignment event.",
                    args.CancellationToken);

                return;
            }

            var result = state.Process(envelope);

            if (result.SendFeedback)
            {
                var feedback = new AssignmentProcessingResult(
                    envelope.EventId,
                    envelope.Data.ParticipationId,
                    envelope.Data.Revision,
                    "AssessmentConsumer",
                    result.Success
                        ? ProcessingStatus.Succeeded
                        : ProcessingStatus.Failed,
                    DateTimeOffset.UtcNow,
                    result.ErrorCode,
                    result.Success
                        ? null
                        : "Simulated processing failure."
                );

                var feedbackEnvelope =
                    new EventEnvelope<AssignmentProcessingResult>(
                        Guid.NewGuid(),
                        nameof(AssignmentProcessingResult),
                        1,
                        DateTimeOffset.UtcNow,
                        "AssessmentConsumer",
                        feedback
                    );

                var message = new ServiceBusMessage(
                    EventJson.Serialize(feedbackEnvelope))
                {
                    MessageId =
                        feedbackEnvelope.EventId.ToString(),
                    CorrelationId =
                        envelope.EventId.ToString(),
                    Subject =
                        nameof(AssignmentProcessingResult),
                    ContentType = "application/json"
                };

                await sender.SendMessageAsync(
                    message, args.CancellationToken);
            }

            await args.CompleteMessageAsync(
                args.Message, args.CancellationToken);

            logger.LogInformation(
                "Assignment event {EventId} handled. Success: {Success}",
                envelope.EventId,
                result.Success);
        };

        processor.ProcessErrorAsync += args =>
        {
            logger.LogError(
                args.Exception,
                "Service bus processing error: {Source}",
                args.ErrorSource);

            return Task.CompletedTask;
        };

        await processor.StartProcessingAsync(stoppingToken);

        logger.LogInformation(
            "Listening for assignment events.");

        try
        {
            await Task.Delay(
                Timeout.Infinite, stoppingToken);
        }
        catch (OperationCanceledException)
            when (stoppingToken.IsCancellationRequested)
        {
            // Normal application shutdown.
        }
        finally
        {
            await processor.StopProcessingAsync(
                CancellationToken.None);
        }
    }
}
