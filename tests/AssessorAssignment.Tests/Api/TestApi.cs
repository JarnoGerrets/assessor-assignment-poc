using AssessorAssignment.Api;
using AssessorAssignment.Api.Endpoints;
using AssessorAssignment.Api.Mappers;
using AssessorAssignment.Domain.Services;
using AssessorAssignment.Infrastructure.Assignments;
using AssessorAssignment.Infrastructure.Persistence;
using AssessorAssignment.Infrastructure.Queries;
using AssessorAssignment.Infrastructure.Sources;
using AssessorAssignment.Tests.Infrastructure;
using AssessorAssignment.Tests.Sources;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.TestHost;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;

namespace AssessorAssignment.Tests.Api;

internal sealed class RecordingQueue : IScreenChangeQueue
{
    internal readonly List<ScreenChange> Items = [];
    internal bool Fail { get; set; }
    public void Enqueue(ScreenChange change)
    {
        if (Fail) throw new IOException();
        lock (Items) Items.Add(change);
    }
}

public sealed class TestApi(SourceHosts? hosts = null) : IAsyncDisposable
{
    private readonly TestDatabase _database = new();
    private WebApplication? _app;
    internal WriteAttempts Counter { get; } = new();
    internal IInterceptor[] Interceptors { get; set; } = [];
    internal RecordingQueue Notifications { get; } = new();
    internal TestSources Sources { get; } = new();
    public TimeProvider Clock { get; set; } = TimeProvider.System;
    public string? DemoReferenceDate { get; set; }
    public Func<Task>? BeforeAssignment { get; set; }

    public async Task<HttpClient> StartAsync()
    {
        var builder = WebApplication.CreateBuilder(DemoReferenceDate is null ? [] : ["--Demo:ReferenceDate=" + DemoReferenceDate]);
        builder.Services.AddSingleton(new DemoCalendar(builder.Configuration));

        builder.Logging.ClearProviders();
        builder.WebHost.UseTestServer();

        builder.Services.AddSingleton<ILogger<AssignmentWriter>>(Counter);
        builder.Services.AddScoped(_ => _database.CreateContext([Counter, .. Interceptors]));
        if (hosts is null)
        {
            builder.Services.AddScoped(sp => Sources.CreateClient(sp.GetRequiredService<AssignmentDbContext>()));
            builder.Services.AddScoped<IStudentSource, StudentSourceClient>();
            builder.Services.AddScoped<IAssessorSource, AssessorSourceClient>();
        }
        else
        {
            builder.Services.AddScoped(_ => hosts.Services.GetRequiredService<IStudentSource>());
            builder.Services.AddScoped(_ => hosts.Services.GetRequiredService<IAssessorSource>());
        }
        builder.Services.AddScoped<SessionQueries>();
        builder.Services.AddScoped<ParticipationQueries>();
        builder.Services.AddScoped<CandidateQueries>();
        builder.Services.AddScoped<AssessorQueries>();
        builder.Services.AddScoped<AssignmentEligibilityService>();
        builder.Services.AddSingleton(new RevalidationDomains([AssessorAssignment.Api.Access.DemoUserDirectory.GetAll()[0].Domain.DomainId]));
        builder.Services.AddScoped<AssignmentRevalidation>();
        builder.Services.AddSingleton<IScreenChangeQueue>(Notifications);
        builder.Services.AddSingleton<ScreenChanges>();
        builder.Services.AddSingleton<OutboxSignal>();
        builder.Services.AddSingleton(new TransferMapper(TimeSpan.FromSeconds(60)));
        builder.Services.AddSingleton(Clock);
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
        _app.MapAssessorEndpoints();
        _app.MapParticipationEndpoints();
        _app.MapAssignmentEndpoints();
        _app.MapHistoryEndpoints();
        _app.MapTransfers();

        await using var context = _database.CreateContext();

        await context.Database.MigrateAsync();

        await _app.StartAsync();

        return _app.GetTestClient();
    }

    internal AsyncServiceScope Scope() => _app!.Services.CreateAsyncScope();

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
