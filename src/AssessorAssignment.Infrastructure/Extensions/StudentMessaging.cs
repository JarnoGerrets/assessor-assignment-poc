using Azure.Messaging.ServiceBus;
using AssessorAssignment.Infrastructure.Messaging;
using AssessorAssignment.Infrastructure.Persistence;
using Microsoft.Extensions.DependencyInjection;

namespace AssessorAssignment.Infrastructure.Extensions;

public static class StudentMessaging
{
    public static IServiceCollection AddStudentMessaging(this IServiceCollection services, string connectionString)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(connectionString);
        services.AddSingleton(_ => new ServiceBusClient(connectionString));
        services.AddScoped<SourceEventStore>();
        services.AddScoped<StudentProjection>();
        services.AddScoped<StudentMessageHandler>();
        services.AddHostedService<StudentListener>();
        return services;
    }
}
