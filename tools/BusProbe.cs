#:package Azure.Messaging.ServiceBus@7.21.0
using Azure.Messaging.ServiceBus;
using System.Text.Json;

// Test-only injection and inspection on the isolated compose port. No central dispatch code.
const string connection = "Endpoint=sb://localhost:5673;SharedAccessKeyName=RootManageSharedAccessKey;SharedAccessKey=SAS_KEY_VALUE;UseDevelopmentEmulator=true;";
await using var bus = new ServiceBusClient(connection);
using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(60));
var ct = timeout.Token;

if (args is ["send", "student-events" or "assignment-events"])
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
else if (args is ["feedback", var count])
{
    await using var receiver = bus.CreateReceiver("assignment-feedback", "assignment-service");
    for (var i = 0; i < int.Parse(count); i++)
    {
        var message = await receiver.ReceiveMessageAsync(TimeSpan.FromSeconds(15), ct)
            ?? throw new TimeoutException("Missing feedback");
        Console.WriteLine(message.Body.ToString());
        await receiver.CompleteMessageAsync(message, ct);
    }
}
else if (args is ["check"])
{
    foreach (var topic in new[] { "student-events", "assessor-events" })
    {
        await using var receiver = bus.CreateReceiver(topic, "assignment-service");
        await using var dead = bus.CreateReceiver(topic, "assignment-service",
            new ServiceBusReceiverOptions { SubQueue = SubQueue.DeadLetter });
        if (await receiver.PeekMessageAsync(cancellationToken: ct) is not null ||
            await dead.PeekMessageAsync(cancellationToken: ct) is not null)
            throw new InvalidOperationException($"Unexpected outstanding or dead-lettered message on {topic}");
    }
}
else throw new ArgumentException("Expected send, feedback or check.");
