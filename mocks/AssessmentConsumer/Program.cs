using Azure.Messaging.ServiceBus;
using AssessmentConsumer.Models;
using AssessmentConsumer.Services;

var builder = WebApplication.CreateBuilder(args);

var connectionString =
    Environment.GetEnvironmentVariable(
        "SERVICE_BUS_CONNECTION_STRING")
    ?? throw new InvalidOperationException(
        "Service bus connection string missing.");

builder.Services.AddSingleton(
    _ => new ServiceBusClient(connectionString));

builder.Services.AddSingleton<ConsumerState>();

builder.Services.AddHostedService<AssignmentListener>();

var app = builder.Build();

app.UseDefaultFiles();
app.UseStaticFiles();

app.MapGet("/api/state", (ConsumerState state) =>
    Results.Ok(state.GetSnapshot()));

app.MapPost("/api/mode/{mode}", (
    string mode,
    ConsumerState state) =>
{
    if (!Enum.TryParse<ProcessingMode>(
            mode, true, out var processingMode)
        || !Enum.IsDefined(processingMode))
    {
        return Results.BadRequest(
            "Invalid processing mode.");
    }

    state.SetMode(processingMode);

    return Results.Ok(new
    {
        Mode = processingMode.ToString()
    });
});

app.MapGet("/api/health", () =>
    Results.Ok(new
    {
        Status = "Running",
        Application = "AssessmentConsumer"
    }));

app.Run();
