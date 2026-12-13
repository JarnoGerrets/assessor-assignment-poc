
using Azure.Messaging.ServiceBus;

var connectionString =
    Environment.GetEnvironmentVariable("SERVICE_BUS_CONNECTION_STRING")
    ?? throw new InvalidOperationException("Connection string missing.");

await using var client = new ServiceBusClient(connectionString);

await using var receiver = client.CreateReceiver(
    "student-events",
    "assignment-service");

Console.WriteLine("Listening for messages...");

var message = await receiver.ReceiveMessageAsync(
    TimeSpan.FromSeconds(30));

if (message is not null)
{
    Console.WriteLine("Message received!");
    Console.WriteLine(message.Body.ToString());

    await receiver.CompleteMessageAsync(message);

    Console.WriteLine("Message acknowledged.");
}
else
{
    Console.WriteLine("No message received.");
}
