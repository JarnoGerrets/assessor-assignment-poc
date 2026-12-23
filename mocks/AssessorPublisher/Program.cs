using Azure.Messaging.ServiceBus;
using AssessorAssignment.Contracts.Common;
using SimulationData;
using AssessorPublisher;

if (args is ["serve", .. var hostArgs])
{
    await using var app = AssessorApi.Build(hostArgs);
    await app.RunAsync();
    return;
}

if (args.Length != 0)
    throw new ArgumentException("Run without arguments to publish, or use serve [host options].");

var connectionString =
    Environment.GetEnvironmentVariable(
        "SERVICE_BUS_CONNECTION_STRING")
    ?? throw new InvalidOperationException(
        "Service bus connection string missing.");

await using var client =
    new ServiceBusClient(connectionString);

await using var sender =
    client.CreateSender("assessor-events");

Console.WriteLine("=== Assessor and Qualification Publisher ===");
Console.WriteLine();

var total = 0;

total += await PublishAsync(AssessorData.All);
total += await PublishAsync(QualificationData.All);

Console.WriteLine();
Console.WriteLine($"Successfully published {total} events.");

async Task<int> PublishAsync<T>(IReadOnlyList<T> records)
{
    foreach (var record in records)
    {
        var envelope = AssessorFixtureEvents.Create(record);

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
