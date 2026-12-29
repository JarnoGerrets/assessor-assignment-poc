using AssessorAssignment.Infrastructure.Messaging;
using AssessorAssignment.ServiceBus;
using Microsoft.Extensions.DependencyInjection;

namespace AssessorAssignment.Infrastructure.Extensions;

public static class StudentMessaging
{
    public static IServiceCollection AddStudentMessaging(this IServiceCollection services, string connectionString) =>
        services.AddStudentMessaging(ServiceBusConnection.FromConnectionString(connectionString));

    public static IServiceCollection AddStudentMessaging(this IServiceCollection services, ServiceBusConnection connection)
    {
        services.AddSourceMessaging(connection);
        services.AddScoped<StudentMessageHandler>();
        services.AddHostedService<StudentListener>();
        return services;
    }
}
