#:package Azure.Messaging.ServiceBus@7.21.0
using Azure.Messaging.ServiceBus;
using System.Text.Json;
using System.Text.Json.Nodes;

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
else if (args is ["peek-sources"])
{
    // The test starts the real listeners only after inspecting the pending publication.
    foreach (var topic in new[] { "student-events", "assessor-events" })
    {
        await using var receiver = bus.CreateReceiver(topic, "assignment-service");
        foreach (var message in await receiver.PeekMessagesAsync(2, cancellationToken: ct))
        {
            var result = new JsonObject
            {
                ["topic"] = topic,
                ["messageId"] = message.MessageId,
                ["subject"] = message.Subject,
                ["contentType"] = message.ContentType,
                ["body"] = JsonNode.Parse(message.Body.ToMemory().Span)
            };
            Console.WriteLine(result.ToJsonString());
        }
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
else throw new ArgumentException("Expected send, peek-sources or check.");
