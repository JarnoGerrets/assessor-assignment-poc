using AssessorAssignment.Contracts.Sources;
using Microsoft.AspNetCore.Diagnostics;
using Microsoft.AspNetCore.Mvc;
using SimulationData;

namespace SourceHosting;

internal static class SourceApi
{
    public static WebApplication Build(string[] args, int port, Action<RouteGroupBuilder> map)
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
        map(group);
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
            QualificationKey pair => pair.AssessorId == Guid.Empty || pair.AssessmentId == Guid.Empty,
            _ => true
        }))
            return Results.BadRequest();

        var keys = request.Keys.ToHashSet();
        var items = query(keys).ToArray();
        return Results.Ok(new LookupResponse<TKey, TItem>(items, keys.Except(items.Select(keyOf)).ToArray()));
    }
}
