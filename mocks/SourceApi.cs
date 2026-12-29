using AssessorAssignment.Contracts.Common;
using Azure.Messaging.ServiceBus;
using AssessorAssignment.Contracts.Sources;
using AssessorAssignment.ServiceBus;
using Microsoft.AspNetCore.Diagnostics;
using Microsoft.AspNetCore.Mvc;
using SimulationData;

namespace SourceHosting;

internal static class SourceApi
{
    public static WebApplication Build(string[] args, int port, string eventTopic, Action<WebApplication, RouteGroupBuilder> map)
    {
        var builder = WebApplication.CreateBuilder(args);
        // Request URLs contain external participation and employee identifiers.
        builder.Logging.AddFilter("Microsoft.AspNetCore.Hosting.Diagnostics", LogLevel.Warning);
        if (string.IsNullOrWhiteSpace(builder.Configuration["urls"]))
            builder.WebHost.UseUrls($"http://127.0.0.1:{port}");

        builder.Services.AddOpenApi();
        builder.Services.AddHealthChecks();
        builder.Services.ConfigureHttpJsonOptions(o => SourceHttp.Configure(o.SerializerOptions));
        builder.Services.Configure<RouteHandlerOptions>(o => o.ThrowOnBadRequest = false);

        var connection = ServiceBusConnection.Read(builder.Configuration, eventTopic);
        if (connection is not null)
            builder.Services.AddSingleton(_ => connection.CreateClient());
        var app = builder.Build();
        app.Use(async (context, next) =>
        {
            context.Response.Headers.CacheControl = "no-store";
            await next();
        });
        app.UseExceptionHandler(error => error.Run(context =>
        {
            var invalid = context.Features.Get<IExceptionHandlerFeature>()?.Error is InvalidDataException;
            context.Response.StatusCode = invalid ? 422 : 500;
            return context.Response.WriteAsJsonAsync(new SourceError(invalid ? "missingSourceData" : "sourceFailure"));
        }));
        app.UseStatusCodePages(context =>
        {
            var response = context.HttpContext.Response;
            return response.WriteAsJsonAsync(new SourceError(response.StatusCode switch
            {
                404 => "resourceNotFound",
                422 => "missingSourceData",
                _ => "invalidRequest"
            }));
        });

        app.MapHealthChecks("/health");
        app.MapOpenApi();
        var group = app.MapGroup("/api/domains/{domainId}");
        foreach (var status in new[] { 400, 404, 422, 500 })
            group.WithMetadata(new ProducesResponseTypeAttribute(typeof(SourceError), status));
        group.AddEndpointFilter((context, next) =>
        {
            var route = context.HttpContext.Request.RouteValues;
            if (route.Values.Any(value => !Guid.TryParseExact(value?.ToString(), "D", out var id) || id == Guid.Empty))
                return ValueTask.FromResult<object?>(Results.BadRequest());

            var domainId = Guid.Parse(route["domainId"]!.ToString()!);
            return DomainData.All.Any(d => d.DomainId == domainId)
                ? next(context)
                : ValueTask.FromResult<object?>(Results.NotFound());
        });
        map(app, group);
        return app;
    }

    public static IResult One<T>(T? value) where T : class =>
        value is null ? Results.NotFound() : Results.Ok(value);

    public static IResult Lookup<TKey, TItem>(LookupRequest<TKey> request,
        Func<HashSet<TKey>, IEnumerable<TItem>> query, Func<TItem, TKey> keyOf)
    {
        if (request.Keys.Length == 0 || request.Keys.Any(key => key switch
        {
            Guid id => id == Guid.Empty,
            SessionLinkKey link => !Enum.IsDefined(link.Kind) || link.Id == Guid.Empty,
            QualificationKey pair => pair.AssessorId == Guid.Empty || pair.AssessmentId == Guid.Empty,
            _ => true
        }))
            return Results.BadRequest();

        var keys = request.Keys.ToHashSet();
        var items = query(keys).ToArray();
        return Results.Ok(new LookupResponse<TKey, TItem>(items, keys.Except(items.Select(keyOf)).ToArray()));
    }
}

internal sealed record Change(bool Enabled);
internal sealed record NameChange(string FirstName);

// Each host owns its own snapshots. Readers can see a change while the send is in flight.
internal sealed class SourceRows<T>(IEnumerable<T> initial) where T : class
{
    private volatile T[] rows = initial.ToArray();
    public IEnumerable<T> All => rows;
    private readonly SemaphoreSlim writes = new(1, 1);

    public async Task<IResult> ChangeAsync(HttpContext context, string topic, string source,
        Predicate<T> match, Func<T, T> update)
    {
        if (context.Connection.RemoteIpAddress is not { } address || !System.Net.IPAddress.IsLoopback(address))
            return Results.StatusCode(403);

        var client = context.RequestServices.GetService<ServiceBusClient>();
        if (client is null)
            return Results.StatusCode(503);

        await writes.WaitAsync(context.RequestAborted);
        try
        {
            var index = Array.FindIndex(rows, match);
            if (index < 0)
                return Results.NotFound();

            var changed = update(rows[index]);
            var envelope = new EventEnvelope<T>(Guid.NewGuid(), typeof(T).Name, 1, DateTimeOffset.UtcNow, source, changed);
            var next = (T[])rows.Clone();
            next[index] = changed;
            rows = next;

            try
            {
                await using var sender = client.CreateSender(topic);
                await sender.SendMessageAsync(new ServiceBusMessage(EventJson.Serialize(envelope))
                {
                    MessageId = envelope.EventId.ToString(), Subject = envelope.EventType, ContentType = "application/json"
                }, context.RequestAborted);
                return Results.Ok(new { envelope.EventId, envelope.EventType });
            }
            catch (Exception ex) when (ex is ServiceBusException or TimeoutException or OperationCanceledException)
            {
                // A failed acknowledgement does not prove that the broker rejected the message.
                return Results.Json(new { envelope.EventId, error = "publicationUnconfirmed" }, statusCode: 503);
            }
        }
        finally { writes.Release(); }
    }
}
