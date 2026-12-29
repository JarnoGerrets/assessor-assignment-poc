using AssessorAssignment.Infrastructure.Assignments;
using AssessorAssignment.ServiceBus;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;

namespace AssessorAssignment.Infrastructure.Extensions;

internal static class SourceMessaging
{
    internal static IServiceCollection AddSourceMessaging(this IServiceCollection services, ServiceBusConnection connection)
    {
        services.TryAddSingleton(_ => connection.CreateClient());
        services.TryAddScoped<AssignmentRevalidation>();
        return services;
    }
}
