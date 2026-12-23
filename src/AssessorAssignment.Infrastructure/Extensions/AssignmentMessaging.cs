using AssessorAssignment.Infrastructure.Assignments;
using AssessorAssignment.Infrastructure.Messaging;
using Azure.Messaging.ServiceBus;
using Microsoft.Extensions.DependencyInjection;

namespace AssessorAssignment.Infrastructure.Extensions;

public static class AssignmentMessaging
{
    public static IServiceCollection AddAssignmentPublisher(this IServiceCollection services)
    {
        services.AddSingleton(sp => sp.GetRequiredService<ServiceBusClient>().CreateSender("assignment-events"));
        services.AddSingleton<OutboxSignal>();
        services.AddScoped<AssignmentPublicationBatch>();
        return services.AddHostedService<AssignmentPublisher>();
    }
}
