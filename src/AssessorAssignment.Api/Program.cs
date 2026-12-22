using AssessorAssignment.Api.Access;
using AssessorAssignment.Infrastructure.Assignments;
using AssessorAssignment.Api.Endpoints;
using AssessorAssignment.Api.Sources;
using AssessorAssignment.Infrastructure.Extensions;

var builder = WebApplication.CreateBuilder(args);

var connectionString = builder.Configuration.GetConnectionString("DefaultConnection")
    ?? throw new InvalidOperationException("Database connection string is missing.");

builder.Services.AddInfrastructure(connectionString);
builder.Services.AddSourceClients(builder.Configuration);
// HTTP reads and assignment writes work independently of the optional event listeners.
var serviceBusConnection = builder.Configuration["SERVICE_BUS_CONNECTION_STRING"];
if (!string.IsNullOrWhiteSpace(serviceBusConnection))
{
    builder.Services.AddSingleton(new RevalidationDomains(DemoUserDirectory.GetAll()
        .Select(user => user.Domain.DomainId).Distinct().ToArray()));
    builder.Services.AddStudentMessaging(serviceBusConnection).AddAssessorMessaging(serviceBusConnection);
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
app.MapUserEndpoints();
app.MapSessionEndpoints();
app.MapParticipationEndpoints();
app.MapAssignmentEndpoints();

await app.RunAsync();
