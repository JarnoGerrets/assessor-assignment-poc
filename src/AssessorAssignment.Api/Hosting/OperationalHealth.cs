using AssessorAssignment.Infrastructure.Persistence;
using Azure.Messaging.ServiceBus;
using Microsoft.AspNetCore.Diagnostics.HealthChecks;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Diagnostics.HealthChecks;

namespace AssessorAssignment.Api.Hosting;

internal static class OperationalHealth
{
    private static readonly string[] Dependencies = ["database", "student-source", "assessor-source", "broker"];
    private static readonly TimeSpan ProbeTimeout = TimeSpan.FromSeconds(4);

    public static void Register(IServiceCollection services, bool usesBroker)
    {
        var checks = services.AddHealthChecks()
            .AddCheck<DatabaseProbe>("database", timeout: ProbeTimeout)
            .AddTypeActivatedCheck<SourceProbe>("student-source", failureStatus: HealthStatus.Unhealthy,
                tags: [], timeout: ProbeTimeout, args: ["StudentHealth"])
            .AddTypeActivatedCheck<SourceProbe>("assessor-source", failureStatus: HealthStatus.Unhealthy,
                tags: [], timeout: ProbeTimeout, args: ["AssessorHealth"]);
        if (usesBroker)
        {
            services.AddSingleton<BrokerProbe>();
            checks.AddCheck<BrokerProbe>("broker", timeout: ProbeTimeout);
        }
    }

    public static void MapEndpoints(WebApplication app)
    {
        app.MapHealthChecks("/health", LiveOptions());
        app.MapHealthChecks("/health/live", LiveOptions());
        app.MapHealthChecks("/health/ready", new HealthCheckOptions());
        app.MapHealthChecks("/health/dependencies", new HealthCheckOptions
        {
            ResponseWriter = (context, report) =>
            {
                var statuses = Dependencies.ToDictionary(name => name, name => report.Entries.TryGetValue(name, out var result)
                    ? result.Status.ToString()
                    : "Disabled");
                return context.Response.WriteAsJsonAsync(new { status = report.Status.ToString(), dependencies = statuses });
            }
        });
    }

    private static HealthCheckOptions LiveOptions() => new() { Predicate = _ => false };

    private sealed class DatabaseProbe(AssignmentDbContext database) : IHealthCheck
    {
        public async Task<HealthCheckResult> CheckHealthAsync(HealthCheckContext context, CancellationToken cancellationToken)
        {
            try
            {
                var expected = database.Database.GetMigrations();
                var actual = await database.Database.GetAppliedMigrationsAsync(cancellationToken);
                return expected.SequenceEqual(actual) ? HealthCheckResult.Healthy() : HealthCheckResult.Unhealthy();
            }
            catch (Exception)
            {
                return HealthCheckResult.Unhealthy();
            }
        }
    }

    private sealed class SourceProbe(IHttpClientFactory factory, string clientName) : IHealthCheck
    {
        public async Task<HealthCheckResult> CheckHealthAsync(HealthCheckContext context, CancellationToken cancellationToken)
        {
            using var client = factory.CreateClient(clientName);
            try
            {
                using var response = await client.GetAsync("health", HttpCompletionOption.ResponseHeadersRead, cancellationToken);
                return response.IsSuccessStatusCode ? HealthCheckResult.Healthy() : HealthCheckResult.Unhealthy();
            }
            catch (Exception)
            {
                return HealthCheckResult.Unhealthy();
            }
        }
    }

    private sealed class BrokerProbe(ServiceBusClient client) : IHealthCheck, IAsyncDisposable
    {
        private readonly ServiceBusReceiver receiver = client.CreateReceiver("assignment-feedback", "assignment-service");

        public async Task<HealthCheckResult> CheckHealthAsync(HealthCheckContext context, CancellationToken cancellationToken)
        {
            try
            {
                await receiver.PeekMessageAsync(cancellationToken: cancellationToken);
                return HealthCheckResult.Healthy();
            }
            catch (Exception)
            {
                return HealthCheckResult.Unhealthy();
            }
        }

        public ValueTask DisposeAsync() => receiver.DisposeAsync();
    }
}
