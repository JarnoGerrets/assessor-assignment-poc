using AssessorAssignment.Api.Endpoints;
using AssessorAssignment.Domain.Services;
using AssessorAssignment.Infrastructure.Assignments;
using AssessorAssignment.Infrastructure.Persistence;
using AssessorAssignment.Infrastructure.Queries;
using AssessorAssignment.Tests.Infrastructure;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.TestHost;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace AssessorAssignment.Tests.Api;

public sealed class TestApi : IAsyncDisposable
{
    private readonly TestDatabase _database = new();
    private WebApplication? _app;
    public Func<Task>? BeforeAssignment { get; set; }

    public async Task<HttpClient> StartAsync()
    {
        var builder = WebApplication.CreateBuilder();

        builder.WebHost.UseTestServer();

        builder.Services.AddScoped(_ => _database.CreateContext());
        builder.Services.AddScoped<SessionQueries>();
        builder.Services.AddScoped<ParticipationQueries>();
        builder.Services.AddScoped<CandidateQueries>();
        builder.Services.AddScoped<AssignmentEligibilityService>();
        builder.Services.AddScoped<AssignmentWriter>();
        builder.Services.AddScoped<AssignmentValidator>();
        builder.Services.AddScoped<HistoryQueries>();


        _app = builder.Build();

        _app.Use(async (http, next) =>
        {
            if (http.Request.Path == "/api/assignments" && BeforeAssignment is { } wait)
                await wait();

            await next(http);
        });

        _app.MapUserEndpoints();
        _app.MapSessionEndpoints();
        _app.MapParticipationEndpoints();
        _app.MapAssignmentEndpoints();
        _app.MapHistoryEndpoints();

        await using var context = _database.CreateContext();

        await context.Database.MigrateAsync();

        await _app.StartAsync();

        return _app.GetTestClient();
    }

    public AssignmentDbContext CreateContext()
    {
        return _database.CreateContext();
    }

    public async Task<HttpClient> RestartAsync()
    {
        if (_app is not null)
        {
            await _app.DisposeAsync();
            _app = null;
        }

        return await StartAsync();
    }
    public async ValueTask DisposeAsync()
    {
        if (_app is not null)
            await _app.DisposeAsync();

        _database.Dispose();
    }
}
