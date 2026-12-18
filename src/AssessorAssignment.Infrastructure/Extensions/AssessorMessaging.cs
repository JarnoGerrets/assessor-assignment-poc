using AssessorAssignment.Infrastructure.Messaging;
using Microsoft.Extensions.DependencyInjection;

namespace AssessorAssignment.Infrastructure.Extensions;

public static class AssessorMessaging
{
    public static IServiceCollection AddAssessorMessaging(this IServiceCollection services, string connectionString)
    {
        services.AddSourceMessaging(connectionString);
        services.AddScoped<AssessorMessageHandler>();
        services.AddHostedService<AssessorListener>();
        return services;
    }
}
