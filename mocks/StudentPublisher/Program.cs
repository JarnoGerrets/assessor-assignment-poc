using Azure.Messaging.ServiceBus;
using AssessorAssignment.Contracts.Common;
using AssessorAssignment.ServiceBus;
using SimulationData;
using StudentPublisher;

if (args is ["serve", .. var hostArgs])
{
    await using var app = StudentApi.Build(hostArgs);
    await app.RunAsync();
    return;
}

if (args.Length != 0)
    throw new ArgumentException("Run without arguments to publish, or use serve [host options].");

var connection = ServiceBusConnection.Required(new ConfigurationBuilder().AddEnvironmentVariables().Build(), "student-events");
await using var client = connection.CreateClient();

await using var sender =
    client.CreateSender("student-events");

Console.WriteLine("=== Student and Assessment Publisher ===");
Console.WriteLine();

var total = 0;

total += await PublishAsync(DomainData.All);
total += await PublishAsync(StudentData.All);
total += await PublishAsync(AssessmentData.All);
total += await PublishAsync(AssessmentSessionData.All);
total += await PublishAsync(ParticipationData.All);

Console.WriteLine();
Console.WriteLine($"Successfully published {total} events.");

async Task<int> PublishAsync<T>(IReadOnlyList<T> records)
{
    foreach (var record in records)
    {
        var envelope = StudentFixtureEvents.Create(record);

        var message = new ServiceBusMessage(
            EventJson.Serialize(envelope))
        {
            MessageId = envelope.EventId.ToString(),
            Subject = envelope.EventType,
            ContentType = "application/json"
        };

        await sender.SendMessageAsync(message);
    }

    Console.WriteLine(
        $"[OK] {typeof(T).Name}: {records.Count} events");

    return records.Count;
}
