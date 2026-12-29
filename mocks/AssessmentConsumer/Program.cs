using AssessmentConsumer.Models;
using AssessmentConsumer.Services;
using AssessorAssignment.ServiceBus;

var builder = WebApplication.CreateBuilder(args);

var connection = ServiceBusConnection.Required(builder.Configuration);
builder.Services.AddSingleton(_ => connection.CreateClient());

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
