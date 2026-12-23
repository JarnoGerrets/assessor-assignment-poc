#:package Azure.Messaging.ServiceBus@7.21.0
using Azure.Messaging.ServiceBus;
using System.Text.Json;

// Test-only injection and inspection on the isolated compose port. No central dispatch code.
const string connection = "Endpoint=sb://localhost:5673;SharedAccessKeyName=RootManageSharedAccessKey;SharedAccessKey=SAS_KEY_VALUE;UseDevelopmentEmulator=true;";
await using var bus = new ServiceBusClient(connection);
using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(60));
var ct = timeout.Token;

if (args is ["send", "student-events"])
{
    await using var sender = bus.CreateSender(args[1]);
    while (Console.ReadLine() is { } line)
    {
        using var document = JsonDocument.Parse(line);
        var root = document.RootElement;
        await sender.SendMessageAsync(new ServiceBusMessage(line)
        {
            MessageId = root.GetProperty("eventId").GetString(),
            Subject = root.GetProperty("eventType").GetString(),
            ContentType = "application/json"
        }, ct);
    }
}
else if (args is ["check"])
{
    foreach (var topic in new[] { "student-events", "assessor-events", "assignment-feedback", "assignment-events" })
    {
        var subscription = topic == "assignment-events" ? "assessment-consumer" : "assignment-service";
        await using var receiver = bus.CreateReceiver(topic, subscription);
        await using var dead = bus.CreateReceiver(topic, subscription,
            new ServiceBusReceiverOptions { SubQueue = SubQueue.DeadLetter });
        if (await receiver.PeekMessageAsync(cancellationToken: ct) is not null ||
            await dead.PeekMessageAsync(cancellationToken: ct) is not null)
            throw new InvalidOperationException($"Unexpected outstanding or dead-lettered message on {topic}");
    }
}
else throw new ArgumentException("Expected send or check.");
