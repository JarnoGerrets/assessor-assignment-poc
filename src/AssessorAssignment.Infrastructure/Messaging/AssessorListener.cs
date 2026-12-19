using Azure.Messaging.ServiceBus;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;

namespace AssessorAssignment.Infrastructure.Messaging;

public sealed class AssessorListener(ServiceBusClient client, IServiceScopeFactory scopes, ILogger<AssessorListener> logger)
    : SourceListener<AssessorMessageHandler>("assessor-events", client, scopes, logger);
