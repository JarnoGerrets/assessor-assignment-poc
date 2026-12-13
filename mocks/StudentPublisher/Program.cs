
using Azure.Messaging.ServiceBus;
using System.Text.Json;

var connectionString =
    Environment.GetEnvironmentVariable("SERVICE_BUS_CONNECTION_STRING")
    ?? throw new InvalidOperationException("Connection string missing.");

await using var client = new ServiceBusClient(connectionString);
await using var sender = client.CreateSender("student-events");

var studentEvent = new
{
    EventType = "StudentRegistered",
    StudentId = "STU-001",
    FirstName = "Test",
    LastName = "Student",
    AssessmentId = "ASSESSMENT-001",
    Timestamp = DateTimeOffset.UtcNow
};

var message = new ServiceBusMessage(
    JsonSerializer.Serialize(studentEvent))
{
    MessageId = Guid.NewGuid().ToString(),
    ContentType = "application/json",
    Subject = "StudentRegistered"
};

await sender.SendMessageAsync(message);

Console.WriteLine("Message successfully published.");
Console.WriteLine(message.Body.ToString());
