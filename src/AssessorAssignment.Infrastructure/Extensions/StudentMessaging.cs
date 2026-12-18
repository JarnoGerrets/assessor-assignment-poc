using AssessorAssignment.Infrastructure.Messaging;
using Microsoft.Extensions.DependencyInjection;

namespace AssessorAssignment.Infrastructure.Extensions;

public static class StudentMessaging
{
    public static IServiceCollection AddStudentMessaging(this IServiceCollection services, string connectionString)
    {
        services.AddSourceMessaging(connectionString);
        services.AddScoped<StudentMessageHandler>();
        services.AddHostedService<StudentListener>();
        return services;
    }
}
