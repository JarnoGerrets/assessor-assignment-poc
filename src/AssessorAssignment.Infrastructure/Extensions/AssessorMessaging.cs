using AssessorAssignment.Infrastructure.Messaging;
using AssessorAssignment.ServiceBus;
using Microsoft.Extensions.DependencyInjection;

namespace AssessorAssignment.Infrastructure.Extensions;

public static class AssessorMessaging
{
    public static IServiceCollection AddAssessorMessaging(this IServiceCollection services, string connectionString) =>
        services.AddAssessorMessaging(ServiceBusConnection.FromConnectionString(connectionString));

    public static IServiceCollection AddAssessorMessaging(this IServiceCollection services, ServiceBusConnection connection)
    {
        services.AddSourceMessaging(connection);
        services.AddScoped<AssessorMessageHandler>();
        services.AddHostedService<AssessorListener>();
        return services;
    }
}
