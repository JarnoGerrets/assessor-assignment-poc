using Azure.Messaging.ServiceBus;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;

namespace AssessorAssignment.Infrastructure.Messaging;

public sealed class StudentListener(ServiceBusClient client, IServiceScopeFactory scopes, ILogger<StudentListener> logger)
    : SourceListener<StudentMessageHandler>("student-events", client, scopes, logger);
