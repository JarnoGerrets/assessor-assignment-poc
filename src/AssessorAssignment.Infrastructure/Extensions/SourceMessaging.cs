using Azure.Messaging.ServiceBus;
using AssessorAssignment.Infrastructure.Messaging;
using AssessorAssignment.Infrastructure.Persistence;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;

namespace AssessorAssignment.Infrastructure.Extensions;

internal static class SourceMessaging
{
    internal static IServiceCollection AddSourceMessaging(this IServiceCollection services, string connectionString)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(connectionString);
        services.TryAddSingleton(_ => new ServiceBusClient(connectionString));
        services.TryAddSingleton<SourceEventProcessingGate>();
        services.TryAddScoped<SourceEventStore>();
        services.TryAddScoped<StudentProjection>();
        services.TryAddScoped<AssessorProjection>();
        services.TryAddScoped<SourceEventDispatcher>();
        services.TryAddScoped<SourceEventProcessor>();
        return services;
    }
}
