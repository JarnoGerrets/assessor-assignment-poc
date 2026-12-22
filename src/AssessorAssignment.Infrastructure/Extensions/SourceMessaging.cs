using Azure.Messaging.ServiceBus;
using AssessorAssignment.Infrastructure.Assignments;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;

namespace AssessorAssignment.Infrastructure.Extensions;

internal static class SourceMessaging
{
    internal static IServiceCollection AddSourceMessaging(this IServiceCollection services, string connectionString)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(connectionString);
        services.TryAddSingleton(_ => new ServiceBusClient(connectionString));
        services.TryAddScoped<AssignmentRevalidation>();
        return services;
    }
}
