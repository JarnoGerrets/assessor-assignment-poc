using AssessorAssignment.Api;
using AssessorAssignment.Api.Access;
using AssessorAssignment.Api.Endpoints;
using AssessorAssignment.Api.Live;
using AssessorAssignment.Api.Mappers;
using AssessorAssignment.Api.Sources;
using AssessorAssignment.Infrastructure.Assignments;
using AssessorAssignment.Infrastructure.Extensions;
using Microsoft.Extensions.FileProviders;

var builder = WebApplication.CreateBuilder(args);
if (builder.Configuration.GetValue<bool>("Demo:ExampleOnly"))
{
    var examplesPath = Path.Combine(AppContext.BaseDirectory, "examples");
    if (!Directory.Exists(examplesPath))
        throw new InvalidOperationException("Demo:ExampleOnly requires the packaged example fixtures.");

    builder.Services.AddHealthChecks();
    await using var preview = builder.Build();
    using var examples = new PhysicalFileProvider(examplesPath);
    preview.UseDefaultFiles();
    preview.UseStaticFiles();
    preview.UseStaticFiles(new StaticFileOptions { FileProvider = examples, RequestPath = "/examples" });
    preview.MapHealthChecks("/health");
    preview.MapMethods("/api/{**path}", [HttpMethods.Get, HttpMethods.Post], () => Results.Json(
        new { message = "De preview heeft geen API-verbinding. Kies expliciet ?adapter=examples." },
        statusCode: StatusCodes.Status503ServiceUnavailable));
    await preview.RunAsync();
    return;
}

builder.Services.AddSingleton(new DemoCalendar(builder.Configuration));

var connectionString = builder.Configuration.GetConnectionString("DefaultConnection")
    ?? throw new InvalidOperationException("Database connection string is missing.");

builder.Services.AddInfrastructure(connectionString);
builder.Services.AddSourceClients(builder.Configuration);
// HTTP reads and assignment writes also work without messaging.
var serviceBusConnection = builder.Configuration["SERVICE_BUS_CONNECTION_STRING"];
// A navigation or leave must be able to supersede an outstanding session check.
builder.Services.AddSignalR().AddHubOptions<AssignmentHub>(options => options.MaximumParallelInvocationsPerClient = 4);
builder.Services.AddSingleton<SessionPresence>();
builder.Services.AddSingleton(TimeProvider.System);
builder.Services.AddSingleton(new TransferMapper(TimeSpan.FromSeconds(
    builder.Configuration.GetValue("AssignmentFeedback:TimeoutSeconds", 60))));
builder.Services.AddHostedService<FeedbackTimeoutNotifier>();
builder.Services.AddSingleton(new LiveDomains(!string.IsNullOrWhiteSpace(serviceBusConnection)));
builder.Services.AddSingleton<ScreenChanges>();
builder.Services.AddSingleton<LiveDispatcher>();
builder.Services.AddSingleton<IScreenChangeQueue>(sp => sp.GetRequiredService<LiveDispatcher>());
builder.Services.AddHostedService(sp => sp.GetRequiredService<LiveDispatcher>());
builder.Services.AddScoped<LiveImpact>();
if (!string.IsNullOrWhiteSpace(serviceBusConnection))
{
    builder.Services.AddSingleton(new RevalidationDomains(DemoUserDirectory.GetAll()
        .Select(user => user.Domain.DomainId).Distinct().ToArray()));
    builder.Services.AddStudentMessaging(serviceBusConnection)
        .AddAssessorMessaging(serviceBusConnection)
        .AddAssignmentMessaging();
}
builder.Services.AddOpenApi();
builder.Services.AddHealthChecks();

var app = builder.Build();

if (app.Environment.IsDevelopment())
{
    await app.Services.InitializeDatabaseAsync();

    app.MapOpenApi();
}

app.UseHttpsRedirection();
app.UseDefaultFiles();
app.UseStaticFiles();

app.MapHealthChecks("/health");
app.MapHub<AssignmentHub>("/live/assignments");
app.MapUserEndpoints();
app.MapSessionEndpoints();
app.MapAssessorEndpoints();
app.MapParticipationEndpoints();
app.MapAssignmentEndpoints();
app.MapHistoryEndpoints();
app.MapTransfers();

await app.RunAsync();
