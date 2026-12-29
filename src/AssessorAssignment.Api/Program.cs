using AssessorAssignment.Api;
using AssessorAssignment.Api.Access;
using AssessorAssignment.Api.Endpoints;
using AssessorAssignment.Api.Hosting;
using AssessorAssignment.Api.Live;
using AssessorAssignment.Api.Mappers;
using AssessorAssignment.Api.Sources;
using AssessorAssignment.Infrastructure.Assignments;
using AssessorAssignment.Infrastructure.Extensions;
using AssessorAssignment.ServiceBus;
using Microsoft.Extensions.FileProviders;

if (args is ["migrate" or "migration-status", ..])
{
    Environment.ExitCode = await DatabaseStartup.RunAsync(args);
    return;
}

var builder = WebApplication.CreateBuilder(args);
var exampleOnlySetting = builder.Configuration["Demo:ExampleOnly"] ?? "false";
if (!bool.TryParse(exampleOnlySetting, out var exampleOnly))
    throw new InvalidOperationException("Demo:ExampleOnly must be a boolean.");
var proxyEnabled = HostingConfiguration.ConfigureForwarding(builder.Services, builder.Configuration);
if (exampleOnly)
{
    var examplesPath = Path.Combine(AppContext.BaseDirectory, "examples");
    if (!Directory.Exists(examplesPath))
        throw new InvalidOperationException("Demo:ExampleOnly requires the packaged example fixtures.");

    builder.Services.AddHealthChecks();
    await using var preview = builder.Build();
    using var examples = new PhysicalFileProvider(examplesPath);
    if (proxyEnabled) preview.UseForwardedHeaders();
    preview.UseDefaultFiles();
    preview.UseStaticFiles();
    preview.UseStaticFiles(new StaticFileOptions { FileProvider = examples, RequestPath = "/examples" });
    OperationalHealth.MapEndpoints(preview);
    preview.MapMethods("/api/{**path}", [HttpMethods.Get, HttpMethods.Post], () => Results.Json(
        new { message = "De preview heeft geen API-verbinding. Kies expliciet ?adapter=examples." },
        statusCode: StatusCodes.Status503ServiceUnavailable));
    await preview.RunAsync();
    return;
}

var colleagues = builder.Configuration["Demo:TechnologyColleagues"];
if (colleagues is not null && !bool.TryParse(colleagues, out _))
    throw new InvalidOperationException("Demo:TechnologyColleagues must be a boolean.");
var feedbackTimeout = HostingConfiguration.ReadFeedbackTimeout(builder.Configuration);
builder.Services.AddSingleton(new DemoCalendar(builder.Configuration));

var connectionString = DatabaseStartup.RuntimeConnection(builder.Configuration, builder.Environment);

builder.Services.AddInfrastructure(connectionString);
builder.Services.AddSourceClients(builder.Configuration);
// HTTP reads and assignment writes also work without messaging.
var serviceBus = ServiceBusConnection.Read(builder.Configuration);
// A navigation or leave must be able to supersede an outstanding session check.
builder.Services.AddSignalR().AddHubOptions<AssignmentHub>(options => options.MaximumParallelInvocationsPerClient = 4);
builder.Services.AddSingleton<SessionPresence>();
builder.Services.AddSingleton(TimeProvider.System);
builder.Services.AddSingleton(new TransferMapper(feedbackTimeout));
builder.Services.AddHostedService<FeedbackTimeoutNotifier>();
builder.Services.AddSingleton(new LiveDomains(serviceBus is not null));
builder.Services.AddSingleton<ScreenChanges>();
builder.Services.AddSingleton<LiveDispatcher>();
builder.Services.AddSingleton<IScreenChangeQueue>(sp => sp.GetRequiredService<LiveDispatcher>());
builder.Services.AddHostedService(sp => sp.GetRequiredService<LiveDispatcher>());
builder.Services.AddScoped<LiveImpact>();
if (serviceBus is not null)
{
    builder.Services.AddSingleton(new RevalidationDomains(DemoUserDirectory.GetAll()
        .Select(user => user.Domain.DomainId).Distinct().ToArray()));
    builder.Services.AddStudentMessaging(serviceBus)
        .AddAssessorMessaging(serviceBus)
        .AddAssignmentMessaging();
}
builder.Services.AddOpenApi();
OperationalHealth.Register(builder.Services, serviceBus is not null);

var app = builder.Build();

if (app.Environment.IsDevelopment())
{
    await app.Services.InitializeDatabaseAsync();

    app.MapOpenApi();
}

if (proxyEnabled) app.UseForwardedHeaders();
app.UseHttpsRedirection();
app.UseDefaultFiles();
app.UseStaticFiles();

OperationalHealth.MapEndpoints(app);
app.MapHub<AssignmentHub>("/live/assignments");
app.MapUserEndpoints();
app.MapSessionEndpoints();
app.MapAssessorEndpoints();
app.MapParticipationEndpoints();
app.MapAssignmentEndpoints();
app.MapHistoryEndpoints();
app.MapTransfers();

await app.RunAsync();
